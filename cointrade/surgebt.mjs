// 급증 전략 과거 시험 (순수 로직, 외부 연결 없음). 실행은 worker/src/surge-backtest-cli.js (노트북 mpc-coin, 업비트 공개 5분봉).
//
// 왜: 급증 전략(코인 ['@SURGE'])은 노트북이 5분마다 찾은 '지금' 급증만 써서 과거 시험이 없었다 → 거래 20번(판정)까지 기다려야 했다.
//   업비트 5분봉에는 봉마다 거래대금(원)이 있어, 노트북 찾기(surge.mjs scanSurge)와 같은 기준으로 지난 급증을 다시 찾을 수 있다.
//
// 다시 찾는 방법 (봉 t 가 끝난 시각 E 마다, 코인마다 따로 — 미래를 안 본다):
//   10분 거래대금 = [E-10분, E) 봉들의 합 ≥ 2억 원 · 값 = 봉 t 종가가 10분 전에 알던 마지막 종가보다 1% 넘게 오름 ·
//   1분 평균 = (앞 24시간 합 − 10분 합) / 1430 의 5배 이상 · 6시간 동안 조건이 한 번도 안 맞았을 때만 새 신호 (scanSurge 와 같음).
//   노트북은 봉이 끝나고 5초 뒤 전체 시세를 받으므로 E + 10초에 알았다고 본다 → 모의와 똑같이 그 뒤 처음 끝나는 봉 → 다음 봉 시가에 산다.
//   다른 점: 노트북은 앞 시세를 4~17분 전 것 중 10분에 가장 가까운 것으로 잰다 · 09:00 누적 초기화 처리 없음 · 앞 24시간 자료가 없는 첫날(새 상장)은 안 찾음 ·
//   지금 상장된 코인만 (상장폐지된 코인의 급등·폭락은 빠짐 = 결과가 좋게 나오는 쪽) · 거래소 경고(유의종목) 기록이 없어 그 판단은 빠짐.
// 사고팔기·비용은 과거 시험·모의와 같은 함수(backtest.mjs simulate, 비용 SURGE_COST 왕복 약 0.4%).

import { MIN_TRADES, SURGE_COST, avgHoldHours, baselineRules, netPct, roundTripCostPct, simulate, summarizeTrades, verdictOf } from './backtest.mjs';
import { addFeatures } from './features.mjs';
import { btOf } from './paper.mjs';
import { SURGE_BT_DAYS, rulesKeyOf, surgeBacktestable, usesSurge } from './rules.mjs';
import { COOL_MS, SKIP, SURGE_UP_PCT, SURGE_VALUE_KRW, SURGE_X } from './surge.mjs';

const MIN = 60e3; const H = 3600e3; const DAY = 24 * H;
const BAR = 5 * MIN;
const WINDOW = 10 * MIN;
export const SCAN_LAG_MS = 10e3; // 봉 끝 → 노트북이 알게 된 시각
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

// candles: 시간순 5분봉 { time, open, high, low, close, value(원) }. 거래가 없던 5분은 봉이 없다 (업비트) → 시각으로 센다.
export function surgeSignalsFromCandles(coin, candles) {
  if (SKIP.includes(coin) || !candles?.length) return [];
  const out = [];
  let lastTrue = -Infinity;
  let j24 = 0; let sum24 = 0; // [E-24시간, E)
  let jw = 0; let sumW = 0; // [E-10분, E)
  let jp = -1; // 10분 전에 알던 마지막 봉 (끝 ≤ E-10분)
  let dayD = null; let dayOpen = null;
  const first = candles[0].time;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const E = c.time + BAR;
    const v = c.value || 0;
    sum24 += v; sumW += v;
    while (candles[j24].time < E - DAY) { sum24 -= candles[j24].value || 0; j24 += 1; }
    while (candles[jw].time < E - WINDOW) { sumW -= candles[jw].value || 0; jw += 1; }
    while (jp + 1 < i && candles[jp + 1].time + BAR <= E - WINDOW) jp += 1;
    const d = Math.floor(c.time / DAY); // 하루 = 한국 09:00 (features.mjs day_pct 와 같음)
    if (d !== dayD) { dayD = d; dayOpen = c.open; }
    if (E - first < DAY + WINDOW || jp < 0) continue;
    const up = (c.close / candles[jp].close - 1) * 100;
    const usual = Math.max(sum24 - sumW, 0) / (1440 - WINDOW / MIN);
    const x = usual > 0 ? sumW / (WINDOW / MIN) / usual : 999;
    if (sumW < SURGE_VALUE_KRW || up < SURGE_UP_PCT || x < SURGE_X) continue;
    if (E - lastTrue >= COOL_MS) out.push({ at: E + SCAN_LAG_MS, coin, x: r1(Math.min(x, 999)), up: r1(up), won: Math.round(sumW), day: r1((c.close / dayOpen - 1) * 100), price: c.close });
    lastTrue = E;
  }
  return out;
}

// 처음으로 time + BAR ≥ t 인 봉 (= t 뒤 처음 끝나는 봉)
function firstEndingAfter(candles, t) {
  let lo = 0; let hi = candles.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (candles[m].time + BAR >= t) hi = m; else lo = m + 1; }
  return lo;
}

// 신호 1개 뒤 값이 어떻게 됐나. 모의와 같은 때(신호 뒤 처음 끝나는 봉 → 다음 봉 시가) 샀다고 보고, 30분·1시간·3시간·6시간 뒤 종가에 팔았다면 (비용 뺀 %).
//   hi60·lo60 = 산 뒤 1시간 안의 최고·최저 (비용 전) · hit3 = 6시간 안에 +3% 와 −3% 중 먼저 닿은 쪽 (같은 봉이면 −3% 로) · slip = 산 값이 신호 때 값보다 몇 %
export function reactionOf(candles, s, cost = SURGE_COST) {
  const i = firstEndingAfter(candles, s.at);
  const k = i + 1;
  if (k >= candles.length) return null;
  const entry = candles[k].open; const t0 = candles[k].time;
  const lastEnd = candles.at(-1).time + BAR;
  const closeAt = (min) => {
    const t = t0 + min * MIN;
    if (lastEnd < t) return null; // 자료가 아직 거기까지 없음
    let j = firstEndingAfter(candles, t + 1) - 1; // 끝 ≤ t 인 마지막 봉
    if (j < k) j = k;
    return candles[j].close;
  };
  const ret = (min) => { const p = closeAt(min); return p == null ? null : r2(netPct(entry, p, cost)); };
  let hi = -Infinity; let lo = Infinity; let hit3 = null;
  for (let j = k; j < candles.length && candles[j].time < t0 + 6 * H; j += 1) {
    const c = candles[j];
    if (c.time < t0 + H) { hi = Math.max(hi, c.high); lo = Math.min(lo, c.low); }
    if (hit3 == null) { if (c.low <= entry * 0.97) hit3 = 'down'; else if (c.high >= entry * 1.03) hit3 = 'up'; }
  }
  return {
    entryAt: t0, entry, slip: s.price ? r2((entry / s.price - 1) * 100) : null,
    r30: ret(30), r60: ret(60), r180: ret(180), r360: ret(360),
    hi60: Number.isFinite(hi) ? r2((hi / entry - 1) * 100) : null, lo60: Number.isFinite(lo) ? r2((lo / entry - 1) * 100) : null, hit3,
  };
}

const stat = (xs) => {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return { n: v.length, mean: r2(v.reduce((a, b) => a + b, 0) / v.length), median: r2(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2), up_pct: r1((v.filter((x) => x > 0).length / v.length) * 100) };
};
export const DAY_BUCKETS = [['그때 오늘 10% 미만', (d) => d < 10], ['10~25%', (d) => d >= 10 && d < 25], ['25% 이상', (d) => d >= 25]];

// 신호 반응 모음 → 숫자. from~to 가운데로 앞·뒤 절반 (1시간 뒤 기준)
export function reactionSummary(rows, { from, to }) {
  const list = rows.filter(Boolean);
  const mid = from + (to - from) / 2;
  const hits = list.filter((r) => r.hit3);
  return {
    n: list.length, coins: new Set(list.map((r) => r.coin)).size,
    r30: stat(list.map((r) => r.r30)), r60: stat(list.map((r) => r.r60)), r180: stat(list.map((r) => r.r180)), r360: stat(list.map((r) => r.r360)),
    hi60: stat(list.map((r) => r.hi60)), lo60: stat(list.map((r) => r.lo60)), slip: stat(list.map((r) => r.slip)),
    hit3_n: hits.length, hit3_up_pct: hits.length ? r1((hits.filter((r) => r.hit3 === 'up').length / hits.length) * 100) : null,
    first_r60: stat(list.filter((r) => r.at < mid).map((r) => r.r60)), second_r60: stat(list.filter((r) => r.at >= mid).map((r) => r.r60)),
    by_day: DAY_BUCKETS.map(([label, f]) => { const g = list.filter((r) => r.day != null && f(r.day)); return { label, n: g.length, r60: stat(g.map((r) => r.r60)), r360: stat(g.map((r) => r.r360)) }; }),
  };
}

// 코인 1개: 신호 찾기 → 직원마다 모의와 같은 계산 (from 뒤에 산 것만) + 신호 반응
export function runSurgeCoin(members, coin, candles, { from, cost = SURGE_COST }) {
  const signals = surgeSignalsFromCandles(coin, candles);
  const trades = {};
  if (!signals.length) return { signals, reactions: [], trades };
  const featured = addFeatures(candles, '5m', { surge: signals });
  for (const m of members) trades[m.id] = simulate(m.rules, featured, { cost, symbol: coin, startAt: from }).trades;
  const reactions = signals.filter((s) => s.at >= from).map((s) => { const r = reactionOf(candles, s, cost); return r && { ...s, ...r }; }).filter(Boolean);
  return { signals, reactions, trades };
}

// 대조군: 같은 손절·익절 + 이 직원의 평균 보유시간으로 '아무 때나' (신호가 있었던 코인들에서, from 뒤)
export function baselineNets(rules, holdHours, candles, { from, cost = SURGE_COST, symbol = '' }) {
  const b = baselineRules(rules, holdHours);
  return b ? simulate(b, candles, { cost, symbol, startAt: from }).trades.map((t) => t.net) : [];
}

// 직원 1명 결과 줄 (backtest-cli rowOf 와 같은 칸 + kind: 'surge')
export function surgeRow(m, trades, { from, to, baseNets = [] }) {
  const s = summarizeTrades(trades, { from, to });
  const reasons = {};
  for (const t of trades) reasons[t.reason] = (reasons[t.reason] || 0) + 1;
  const per = {};
  for (const t of trades) (per[t.symbol] ||= []).push(t.net);
  const perCoin = Object.entries(per).sort((a, b) => b[1].length - a[1].length).slice(0, 20)
    .map(([c, xs]) => [`KRW-${c}`, { n: xs.length, net_mean: r2(xs.reduce((a, b) => a + b, 0) / xs.length), win_pct: r2((xs.filter((x) => x > 0).length / xs.length) * 100) }]);
  return {
    kind: 'surge', name: m.name, group: m.group || '', control: Boolean(m.control), timeframe: m.rules.timeframe, version: m.rulesVersion || 1, rules_key: rulesKeyOf(m.rules),
    days: Math.round((to - from) / DAY), ...s, hold_h: avgHoldHours(trades, m.rules.timeframe),
    base_mean: baseNets.length ? r2(baseNets.reduce((a, b) => a + b, 0) / baseNets.length) : null, base_n: baseNets.length,
    recent_mean: s.net_mean, recent_n: s.n, // 기간이 1년보다 짧아 전체가 '최근'
    reasons, verdict: verdictOf(s, MIN_TRADES), per_coin: Object.fromEntries(perCoin),
  };
}

// 다시 시험할 게 있나: 새로 받은 봉(meta.at)으로 아직 안 했거나, 지금 규칙표로 한 결과가 없는 급증 직원이 있으면
export function surgeCalcDue(summary, meta, members) {
  if (!meta?.at || !meta.coins?.length) return false;
  if (summary?.surge?.fetch_at !== meta.at) return true;
  return members.some((m) => usesSurge(m.rules) && !btOf(summary, m));
}

// 기존 과거 시험 문서에 급증 결과를 넣는다 (일반 과거 시험 결과는 그대로)
export function mergeSurgeSummary(old, { rows, surge, members, madeAt }) {
  const base = old?.kind === 'coin' ? old : {
    kind: 'coin', made_at: madeAt, full_at: 0, source: '업비트 원화 마켓 공개 캔들', period_days: SURGE_BT_DAYS, coins: [],
    fee_pct: SURGE_COST.feePct, slip_pct: SURGE_COST.slipPct, cost: Math.round(roundTripCostPct(SURGE_COST) * 1000) / 1000, problems: [], strategies: {},
  };
  const ids = new Set(members.map((m) => m.id));
  const strategies = Object.fromEntries(Object.entries(base.strategies || {}).filter(([id, s]) => s?.kind !== 'surge' || ids.has(id))); // 없어진 급증 직원 결과는 지움
  return { ...base, strategies: { ...strategies, ...rows }, surge };
}

// 이 직원은 급증 과거 시험을 못 할 때 (뉴스로 사거나 바이낸스 자료를 씀)
export const notTestableRow = (m) => ({
  kind: 'surge', name: m.name, group: m.group || '', control: Boolean(m.control), timeframe: m.rules.timeframe, version: m.rulesVersion || 1, rules_key: rulesKeyOf(m.rules),
  days: 0, n: 0, verdict: { verdict: '보류', why: '뉴스·바이낸스 자료로 사는 조건이라 과거 기록이 없어 시험 못 함 (모의만)' },
});
export { surgeBacktestable };
