// 시장 데이터 수집 (서버). 키 없이 쓰는 공개 데이터만:
//   환율: Frankfurter (유럽중앙은행 기준환율)   https://api.frankfurter.dev
//   코인 원화: 업비트 공개 시세                  https://api.upbit.com
//   코인 달러: 코인게코 (COINGECKO_API_KEY 가 있으면 데모 키로, 없으면 키 없이)
//   핫 검색어: 구글 트렌드 한국 급상승 검색어 RSS (하루 3번 모아 mpc_mkt_trends 에 쌓는다)
// 실패한 항목은 errors 에 적고 '확인 못 함'으로 둔다. 하나가 실패해도 나머지는 계속한다.

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { requireDb } from '../../../core/server';
import { MKT_COL } from '../../../server/collections';
import {
  FX_PAIRS,
  fxSeries,
  geckoSeries,
  kimchiPremium,
  mergeTrendSnapshot,
  parseTrendsRss,
  periodStats,
  upbitSeries,
  weeklyTopTrends,
} from './market';

const TIMEOUT_MS = 12_000;
const DAY_MS = 86_400_000;
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export const DATA_SOURCES = {
  fx: { ref: 'P1', title: 'Frankfurter — 유럽중앙은행 기준환율', url: 'https://www.frankfurter.dev/' },
  upbit: { ref: 'P2', title: '업비트 공개 시세 (원화)', url: 'https://upbit.com/exchange' },
  gecko: { ref: 'P3', title: 'CoinGecko — 코인 달러 시세', url: 'https://www.coingecko.com/' },
  trends: { ref: 'P4', title: 'Google 트렌드 — 한국 급상승 검색어', url: 'https://trends.google.com/trending?geo=KR' },
};

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fxStats(period) {
  const start = addDays(period.from, -40);
  const json = await getJson(`https://api.frankfurter.dev/v1/${start}..${period.to}?base=USD&symbols=KRW,JPY,CNY,THB`);
  const series = fxSeries(json);
  return FX_PAIRS.map((p) => ({ id: p.id, label: p.label, ...(periodStats(series[p.id], period) || {}) }));
}

async function upbitStats(market, period) {
  const candles = await getJson(`https://api.upbit.com/v1/candles/days?market=${market}&count=60`);
  return periodStats(upbitSeries(candles), period);
}

async function geckoStats(id, period) {
  const key = process.env.COINGECKO_API_KEY;
  const json = await getJson(
    `https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=60&interval=daily`,
    key ? { 'x-cg-demo-api-key': key } : {},
  );
  return periodStats(geckoSeries(json), period);
}

// 브리핑 기간의 시장 숫자 모음. 각 항목 실패는 errors 에.
export async function collectMarketData(period) {
  const errors = [];
  const safe = async (name, fn) => {
    try {
      return await fn();
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
      return null;
    }
  };
  const [fx, btcKrw, ethKrw, btcUsd, ethUsd, trends] = await Promise.all([
    safe('환율(Frankfurter)', () => fxStats(period)),
    safe('비트코인 원화(업비트)', () => upbitStats('KRW-BTC', period)),
    safe('이더리움 원화(업비트)', () => upbitStats('KRW-ETH', period)),
    safe('비트코인 달러(코인게코)', () => geckoStats('bitcoin', period)),
    safe('이더리움 달러(코인게코)', () => geckoStats('ethereum', period)),
    safe('핫 검색어(구글 트렌드 기록)', () => weeklyTrends(period)),
  ]);
  const usdkrw = fx?.find((f) => f.id === 'usdkrw')?.close;
  const crypto = [
    { id: 'btc', label: '비트코인', krw: btcKrw, usd: btcUsd, premium: kimchiPremium(btcKrw?.close, btcUsd?.close, usdkrw) },
    { id: 'eth', label: '이더리움', krw: ethKrw, usd: ethUsd, premium: kimchiPremium(ethKrw?.close, ethUsd?.close, usdkrw) },
  ];
  return { period, fx: fx || [], crypto, trends: trends || { days: 0, top: [] }, errors, at: Date.now() };
}

// ── 핫 검색어: 하루 3번 스냅샷 → 주간 TOP 20 ──────────────────

const kstDate = (ms = Date.now()) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
const MIN_SNAPSHOT_GAP_MS = 2 * 3600_000; // 같은 날 2시간 안에 또 부르면 무시 (중복 호출 방지)

export async function collectTrendsSnapshot() {
  const res = await fetch('https://trends.google.com/trending/rss?geo=KR', { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`구글 트렌드 RSS HTTP ${res.status}`);
  const items = parseTrendsRss(await res.text());
  if (!items.length) throw new Error('구글 트렌드 RSS 에 검색어가 없어요.');
  const date = kstDate();
  const ref = doc(requireDb(), MKT_COL.trends, date);
  const snap = await getDoc(ref);
  const d = snap.exists() ? snap.data() : {};
  if (d.lastSnapAt && Date.now() - d.lastSnapAt < MIN_SNAPSHOT_GAP_MS) return { date, skipped: true };
  await setDoc(ref, {
    date,
    items: mergeTrendSnapshot(d.items || {}, items, Date.now()),
    snaps: (d.snaps || 0) + 1,
    lastSnapAt: Date.now(),
  });
  return { date, added: items.length, snaps: (d.snaps || 0) + 1 };
}

export async function weeklyTrends(period) {
  const dates = [];
  for (let day = period.from; day <= period.to; day = addDays(day, 1)) dates.push(day);
  const snaps = await Promise.all(dates.map((day) => getDoc(doc(requireDb(), MKT_COL.trends, day))));
  const dayDocs = snaps.filter((s) => s.exists()).map((s) => s.data());
  return { days: dayDocs.length, snapshots: dayDocs.reduce((a, d) => a + (d.snaps || 0), 0), top: weeklyTopTrends(dayDocs, 20) };
}
