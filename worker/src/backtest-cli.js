// 코인 규칙표 과거 시험 실행 (노트북): cd worker && npm run backtest
//   - 업비트 공개 캔들 (키 필요 없음, 주문·계좌 없음). 받은 캔들은 worker/data/candles/ 에 저장해 두고 다음엔 모자란 앞쪽만 더 받는다.
//   - 결과 요약: worker/data/backtest/coin_summary.json → 노트북 mpc-improve 가 디지스트 "0-3" 에 표로 (읽기만).
//   - 옵션: --days 365 (모든 봉을 이 기간으로. 없으면 봉마다 BACKTEST_DAYS: 1시간봉 1년·4시간봉 3년·일봉 5년), --fee 0.05 --slip 0.05 (한쪽 %, 업비트 원화 마켓 수수료 0.05%·체결 손해 가정)
// Firebase·Firestore 를 쓰지 않는다 (DB 한도 영향 없음). AI 를 쓰지 않는다.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backtestStrategy, roundTripCostPct } from './backtest.js';
import { loadSeries, needsList } from './coinData.js';
import { needsOf } from './coinFeatures.js';
import { COIN_PRESETS, daysOf, upbitMarketOf } from './coinPresets.js';
import { TIMEFRAME_MS } from './strategy.js';

const WORKER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = resolve(WORKER_DIR, 'data');
export const SUMMARY_PATH = resolve(DATA_DIR, 'backtest', 'coin_summary.json');

// 업비트 캔들 주소 (봉 → 경로)
const UPBIT_PATH = { '1m': 'minutes/1', '5m': 'minutes/5', '15m': 'minutes/15', '1h': 'minutes/60', '4h': 'minutes/240', '1d': 'days' };

// 업비트 응답(최신이 앞) → 시간순 봉
export function upbitRowsToCandles(rows) {
  return (rows || [])
    .map((r) => ({
      time: Date.parse(`${r.candle_date_time_utc}Z`),
      open: Number(r.opening_price), high: Number(r.high_price), low: Number(r.low_price), close: Number(r.trade_price),
      volume: Number(r.candle_acc_trade_volume),
    }))
    .filter((c) => Number.isFinite(c.time) && c.open > 0 && c.close > 0)
    .sort((a, b) => a.time - b.time);
}

// 기간만큼 거꾸로 200개씩 받는다. getJson(url) 은 주입 (테스트는 가짜).
export async function fetchUpbitCandles(market, timeframe, { since, until = Date.now(), getJson, have = [], sleepMs = 120 }) {
  const path = UPBIT_PATH[timeframe];
  if (!path) throw new Error(`업비트에 없는 봉: ${timeframe}`);
  const byTime = new Map(have.map((c) => [c.time, c]));
  // 이미 있는 것의 가장 최근 뒤부터 지금까지 + 가장 오래된 앞부터 since 까지
  const ranges = [];
  if (!have.length) ranges.push([since, until]);
  else {
    const first = have[0].time; const last = have.at(-1).time;
    if (last + TIMEFRAME_MS[timeframe] < until) ranges.push([last, until]);
    if (first > since) ranges.push([since, first]);
  }
  for (const [from, to] of ranges) {
    let cursor = to;
    for (let guard = 0; guard < 2000; guard += 1) {
      const url = `https://api.upbit.com/v1/candles/${path}?market=${encodeURIComponent(market)}&count=200&to=${encodeURIComponent(new Date(cursor).toISOString().slice(0, 19) + 'Z')}`;
      const part = upbitRowsToCandles(await getJson(url));
      if (!part.length) break;
      for (const c of part) byTime.set(c.time, c);
      const oldest = part[0].time;
      if (oldest <= from || oldest >= cursor) break;
      cursor = oldest;
      if (sleepMs) await new Promise((r) => setTimeout(r, sleepMs)); // 업비트 캔들 요청 한도(초당 10번) 아래로
    }
  }
  return [...byTime.values()].filter((c) => c.time >= since).sort((a, b) => a.time - b.time);
}

// 아직 안 끝난 마지막 봉은 뺀다 (지표는 완성된 봉만)
export function dropOpenCandle(candles, timeframe, now = Date.now()) {
  const last = candles.at(-1);
  return last && last.time + TIMEFRAME_MS[timeframe] > now ? candles.slice(0, -1) : candles;
}

// 시험 결과 → 디지스트용 요약 (stocklab strategies_summary.json 과 같은 칸 + 코인 칸)
export function coinSummary(results, { madeAt, days, cost, coins }) {
  return {
    kind: 'coin',
    made_at: madeAt,
    source: '업비트 원화 마켓 공개 캔들',
    period_days: days,
    coins,
    fee_pct: cost.feePct, slip_pct: cost.slipPct, cost: Math.round(roundTripCostPct(cost) * 1000) / 1000,
    strategies: Object.fromEntries(results.map(({ preset, r }) => [preset.id, {
      name: preset.name, group: preset.group || '추세', control: Boolean(preset.control), timeframe: preset.rules.timeframe, days: r.days, n: r.n, win_pct: r.win_pct, net_mean: r.net_mean,
      first_half: r.first_half, second_half: r.second_half, first_n: r.first_n, second_n: r.second_n, max_dd: r.max_dd, sum: r.sum,
      hold_h: r.hold_h, base_mean: r.base_mean, base_n: r.base_n, recent_mean: r.recent_mean, recent_n: r.recent_n,
      reasons: r.reasons, verdict: r.verdict,
      per_coin: Object.fromEntries(Object.entries(r.perSymbol).map(([s, x]) => [upbitMarketOf(s), x.missing ? { n: 0, missing: true } : { n: x.n, net_mean: x.net_mean, win_pct: x.win_pct }])),
    }])),
  };
}

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] != null ? Number(process.argv[i + 1]) : dflt;
}

export async function getJson(url) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error(`업비트 HTTP ${res.status}`);
    return res.json();
  }
  throw new Error('업비트 요청이 너무 많다고 해요 (429) — 잠시 뒤 다시');
}

// 업비트 봉 (저장 파일 + 모자란 것만). 끝난 봉만 돌려준다. 같은 실행 안에서는 한 번만 받는다. 저장 파일은 줄이지 않는다.
export function upbitSource({ now, dataDir = DATA_DIR, getJsonFn = getJson, sleepMs = 120 }) {
  const memo = new Map();
  return async (symbol, timeframe, since) => {
    const key = `${symbol}|${timeframe}`;
    const old = memo.get(key);
    if (old && old.since <= since) return old.all.filter((c) => c.time >= since);
    const file = resolve(dataDir, 'candles', `${upbitMarketOf(symbol)}_${timeframe}.json`);
    const cached = loadCache(file);
    const have = cached.filter((c) => c.time >= since);
    const fresh = await fetchUpbitCandles(upbitMarketOf(symbol), timeframe, { since, until: now, getJson: getJsonFn, have, sleepMs });
    const m = new Map([...cached, ...fresh].map((c) => [c.time, c]));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify([...m.values()].sort((x, y) => x.time - y.time)));
    const all = dropOpenCandle(fresh, timeframe, now);
    memo.set(key, { since, all });
    return all;
  };
}

function loadCache(path) {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []; } catch { return []; }
}

async function main() {
  const onlyDays = arg('days', null);
  const cost = { feePct: arg('fee', 0.05), slipPct: arg('slip', 0.05) };
  const now = Date.now();
  mkdirSync(dirname(SUMMARY_PATH), { recursive: true });

  const presets = COIN_PRESETS.filter((p) => !p.noBacktest);
  const days_ = (p) => onlyDays ?? daysOf(p);
  const needs = needsList(presets, (p) => now - days_(p) * 86400e3, needsOf);
  const getUpbit = upbitSource({ now });
  const { series: data, problems } = await loadSeries(needs, { dataDir: DATA_DIR, now, getUpbit });
  for (const [tf, m] of Object.entries(data)) console.log(`캔들 ${tf}: 코인 ${Object.keys(m).length}개`);
  if (!Object.keys(data).length) throw new Error('업비트 캔들을 하나도 못 받았어요 (인터넷·업비트 상태 확인). 예전 결과 파일은 그대로 둡니다.');

  const results = presets.map((preset) => {
    const from = now - days_(preset) * 86400e3;
    const mine = Object.fromEntries(Object.entries(data[preset.rules.timeframe] || {}).map(([s, c]) => [s, c.filter((k) => k.time >= from)]));
    return { preset, r: backtestStrategy(preset.rules, mine, { cost }) };
  });
  const coins = [...new Set(COIN_PRESETS.flatMap((p) => p.rules.symbols))].map(upbitMarketOf);
  const kst = new Date(now + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const days = Math.max(...presets.map(days_));
  const summary = { ...coinSummary(results, { madeAt: kst, days, cost, coins }), problems };
  writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2));

  console.log(`\n코인 규칙표 과거 시험 — 최대 ${days}일 · 왕복 비용 ${summary.cost}% · 판정: 거래 100번 이상 + 평균·앞·뒤 절반 모두 플러스`);
  for (const { preset, r } of results) {
    console.log(`- ${preset.name}: 거래 ${r.n} · 승률 ${r.win_pct ?? '-'}% · 비용 뺀 평균 ${r.net_mean ?? '-'}% · 앞 ${r.first_half ?? '-'}% · 뒤 ${r.second_half ?? '-'}% · 최근 1년 ${r.recent_mean ?? '-'}% · 아무 때나 샀다면 ${r.base_mean ?? '-'}% · 최대 낙폭 ${r.max_dd}%p → ${r.verdict.verdict} (${r.verdict.why})`);
  }
  console.log(`\n저장: ${SUMMARY_PATH} (다음 디지스트 "0-3" 에 나옴)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('과거 시험 실패:', e.message); process.exit(1); });
}
