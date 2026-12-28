// 급증 전략 과거 시험 (노트북): node src/surge-backtest-cli.js [--fetch | --calc] — 보통은 mpc-coin 이 매일 05:50 + 켤 때 + 급증 전략이 바뀌면 띄운다.
//   --fetch  업비트 원화 코인 전체의 5분봉(거래대금 포함)을 받아 data/surgebt/candles/ 에 둔다. 처음 한 번은 약 1만 번 요청(30분쯤), 그 뒤엔 새 봉만.
//            시간이 모자라면 받은 데까지 두고 다음에 이어 받는다. 계산 줄(모의·과거 시험)과 따로 돈다.
//   --calc   받아 둔 봉으로 급증을 다시 찾고 급증 전략을 시험 → data/backtest/coin_summary.json 의 그 직원 줄 + surge 칸 (디지스트 0-3, /coins).
// 공개 자료만, 키·주문·Firestore·AI 없음.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SURGE_COST, avgHoldHours, roundTripCostPct } from '../../backtest.mjs';
import { TICKER_URL } from '../../movers.mjs';
import { SURGE_BT_DAYS, usesSurge } from '../../rules.mjs';
import { SKIP } from '../../surge.mjs';
import { baselineNets, mergeSurgeSummary, notTestableRow, reactionSummary, runSurgeCoin, surgeBacktestable, surgeRow } from '../../surgebt.mjs';
import { kst } from './backtest-cli.js';
import { dropOpenCandle, fetchUpbitCandles, getJson } from './candles.js';
import { readJson, writeJson } from './data.js';
import { loadMembers } from './members.js';
import { DATA_DIR, files } from './paths.js';

const MIN = 60e3; const DAY = 86400e3;
export const surgeBtPaths = (dataDir = DATA_DIR) => ({ meta: resolve(dataDir, 'surgebt', 'fetch.json'), candle: (coin) => resolve(dataDir, 'surgebt', 'candles', `KRW-${coin}.json`) });

// 저장은 짧게: [시각, 시가, 고가, 저가, 종가, 거래대금(원)]
const pack = (cs) => cs.map((c) => [c.time, c.open, c.high, c.low, c.close, Math.round(c.value || 0)]);
const unpack = (rows) => (Array.isArray(rows) ? rows : []).map(([time, open, high, low, close, value]) => ({ time, open, high, low, close, volume: 0, value }));
export const loadSurgeCandles = (dataDir, coin) => {
  const p = surgeBtPaths(dataDir).candle(coin);
  try { return existsSync(p) ? unpack(JSON.parse(readFileSync(p, 'utf8'))) : []; } catch { return []; }
};

export async function fetchSurgeCandles({ now = Date.now(), dataDir = DATA_DIR, getUpbitJson = getJson, sleepMs = 120, budgetMs = 100 * MIN, clock = Date.now } = {}) {
  const P = surgeBtPaths(dataDir);
  const tickers = await getUpbitJson(TICKER_URL);
  const coins = (Array.isArray(tickers) ? tickers : []).map((t) => String(t?.market || '')).filter((m) => /^KRW-[A-Z0-9]{1,15}$/.test(m)).map((m) => m.slice(4)).filter((c) => !SKIP.includes(c));
  if (!coins.length) throw new Error('업비트 원화 코인 목록을 못 받았어요');
  const old = readJson(P.meta, {});
  const since = now - (SURGE_BT_DAYS + 2) * DAY; // 앞 이틀 = 앞 24시간 거래대금·지표 계산용
  const deadline = clock() + budgetMs;
  const done = []; const fails = [];
  // 지난번에 못 받은 코인부터
  const order = [...coins.filter((c) => !(old.coins || []).includes(c)), ...coins.filter((c) => (old.coins || []).includes(c))];
  let streak = 0;
  for (const coin of order) {
    if (clock() > deadline) break;
    try {
      const have = loadSurgeCandles(dataDir, coin).filter((c) => c.time >= since);
      const all = await fetchUpbitCandles(`KRW-${coin}`, '5m', { since, until: now, getJson: getUpbitJson, have, sleepMs, withValue: true });
      writeJson(P.candle(coin), pack(all.filter((c) => c.time >= since)));
      done.push(coin); streak = 0;
    } catch (e) {
      fails.push(`${coin}: ${e.message}`); streak += 1;
      if (streak >= 15) break; // 업비트가 계속 거절 → 다음에
    }
  }
  const complete = done.length === coins.length;
  // 이번에 못 받은 코인도 예전 파일이 있으면 계산에 쓴다 (봉이 조금 모자랄 뿐)
  const usable = coins.filter((c) => done.includes(c) || (old.coins || []).includes(c));
  writeJson(P.meta, { at: now, total: coins.length, done: done.length, complete, coins: usable, fails: fails.slice(0, 10), fail_n: fails.length, days: SURGE_BT_DAYS });
  if (!done.length && fails.length) throw new Error(`5분봉을 하나도 못 받았어요 (${fails[0]})`);
  const msg = `급증 시험용 5분봉: 코인 ${done.length}/${coins.length}개 받음${complete ? '' : ' (나머지는 다음에 이어 받음)'}${fails.length ? ` · 실패 ${fails.length}개` : ''}`;
  return { done: done.length, total: coins.length, complete, message: msg };
}

export async function calcSurge({ now = Date.now(), dataDir = DATA_DIR, cost = SURGE_COST, log = console.log } = {}) {
  const F = files(dataDir);
  const meta = readJson(surgeBtPaths(dataDir).meta, null);
  if (!meta?.coins?.length) throw new Error('아직 5분봉을 안 받았어요 (--fetch 먼저)');
  const members = loadMembers(dataDir).filter((m) => usesSurge(m.rules));
  if (!members.length) return { n: 0, message: '급증 전략이 없어요' };
  const ok = members.filter((m) => surgeBacktestable(m.rules));
  const to = meta.at; const from = to - SURGE_BT_DAYS * DAY;
  const trades = Object.fromEntries(ok.map((m) => [m.id, []]));
  const reactions = []; const hot = [];
  let withData = 0;
  for (const coin of meta.coins) { // 코인 하나씩 (메모리를 적게)
    const candles = dropOpenCandle(loadSurgeCandles(dataDir, coin), '5m', to);
    if (candles.length < 300) continue;
    withData += 1;
    const r = runSurgeCoin(ok, coin, candles, { from, cost });
    for (const m of ok) trades[m.id].push(...(r.trades[m.id] || []));
    reactions.push(...r.reactions);
    if (r.signals.some((s) => s.at >= from)) hot.push(coin);
  }
  const holds = Object.fromEntries(ok.map((m) => [m.id, avgHoldHours(trades[m.id], m.rules.timeframe)]));
  const base = Object.fromEntries(ok.map((m) => [m.id, []]));
  for (const coin of hot) { // 대조군: 급증이 있었던 코인에서 아무 때나
    const candles = dropOpenCandle(loadSurgeCandles(dataDir, coin), '5m', to);
    for (const m of ok) if (holds[m.id]) base[m.id].push(...baselineNets(m.rules, holds[m.id], candles, { from, cost, symbol: coin }));
  }
  const rows = Object.fromEntries(members.map((m) => [m.id, ok.includes(m) ? surgeRow(m, trades[m.id], { from, to, baseNets: base[m.id] }) : notTestableRow(m)]));
  const recent = [...reactions].sort((a, b) => b.at - a.at).slice(0, 12).map((r) => ({ coin: r.coin, at: r.at, x: r.x, up: r.up, day: r.day, r60: r.r60, r360: r.r360, hit3: r.hit3 }));
  const surge = {
    made_at: kst(now), fetch_at: meta.at, from, to, days: SURGE_BT_DAYS, coins_total: meta.total, coins_used: withData, complete: Boolean(meta.complete),
    signals: reactions.length, per_day: Math.round((reactions.length / SURGE_BT_DAYS) * 10) / 10, cost: Math.round(roundTripCostPct(cost) * 1000) / 1000,
    reaction: reactionSummary(reactions, { from, to }), recent,
  };
  writeJson(F.backtest, mergeSurgeSummary(readJson(F.backtest, null), { rows, surge, members, madeAt: kst(now) }));
  for (const m of members) { const r = rows[m.id]; log(`- ${m.name}: 거래 ${r.n} · 비용 뺀 평균 ${r.net_mean ?? '-'}% · 아무 때나 ${r.base_mean ?? '-'}% → ${r.verdict.verdict}`); }
  const r60 = surge.reaction.r60;
  return { n: members.length, message: `급증 과거 시험: ${SURGE_BT_DAYS}일 코인 ${withData}개 · 신호 ${reactions.length}번 (하루 ${surge.per_day}번) · 1시간 뒤 비용 뺀 평균 ${r60?.mean ?? '-'}% · 전략 ${ok.length}개 시험` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv;
  const job = async () => {
    const f = a.includes('--calc') ? null : await fetchSurgeCandles();
    return a.includes('--fetch') ? f : calcSurge();
  };
  job().then((r) => console.log(r.message)).catch((e) => { console.error('급증 과거 시험 실패:', e.message); process.exit(1); });
}
