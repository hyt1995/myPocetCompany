// 코인 규칙표 과거 시험 (순수 로직, 외부 연결 없음). 실행은 worker/src/backtest-cli.js (노트북 mpc-coin, 업비트 공개 캔들).
//
// 규칙표 형식은 rules.mjs, 조건 확인은 indicators.mjs checkCondition (완성된 봉 기준, 미래 안 봄).
//
// 시험 방법 (DIRECTIVE §7):
//  - 봉 t 가 끝나면 조건 확인 → 맞으면 다음 봉(t+1) 시가에 산다 (확인은 봉이 끝난 직후라고 본다).
//  - 들고 있는 봉마다: 저가가 손절가 이하면 손절가(시가가 이미 아래면 시가)에 판다 → 아니면 고가가 익절가 이상이면 익절가에.
//    같은 봉에서 둘 다 닿으면 손절로 본다 (보수적). 그다음 최대 보유시간·청산 조건은 봉 종가 확인 → 다음 봉 시가에 판다.
//  - 종목마다 따로 (한 종목에 한 번에 1개, 물타기 없음). 동시 보유 한도는 보지 않는다 (종목별 신호의 질만 잰다).
//  - 비용: 수수료(한쪽) + 체결 손해(한쪽)를 살 때·팔 때 둘 다. 업비트 원화 마켓 수수료 0.05% (2026-11 기준), 체결 손해 0.05% 가정.
//  - 대조군: 같은 손절·익절 + 이 규칙표의 평균 보유시간으로 '아무 때나' 산 결과(baselineRules). 코인은 크게 오른 구간이 섞이면
//    조건 없이 사도 평균이 플러스라, 대조군보다 나아야 '사는 조건'이 값을 한 것이다. 과거 시험 판정은 바꾸지 않고 옆에 적는다.
//  - '그냥 들고 있었으면'(holdCompare): 코인마다 같은 돈을 나눠 처음부터 끝까지 들고 있던 것과 규칙대로 사고판 것의 마지막 돈 (이익은 다시 투자, 비용 포함).
//  - 시장 구간별(regimesOf): 2021 까지 강세장 · 2022 하락장 · 2023 부터. 산 시각 기준.
//  - 운 보정(luckOf): 규칙을 여러 개 시험하면 우연히 좋아 보이는 것이 나온다. 같은 주에 산 거래는 한 덩어리로 세고, 시험한 개수만큼 기준을 높인다. 참고 표시 (탈락 기준 아님).
//  - 생존 편향: 지금 업비트에 있는 코인으로만 시험한다. 그동안 상장 폐지된 코인이 빠져서 실제보다 좋게 나온다 (결과 파일 survivor_bias).
//  - 판정 (2026-12-28 사장님 기준): 거래 100번 이상 + 비용 뺀 거래당 평균·앞 절반·뒤 절반 모두 플러스 + '아무 때나'와 '그냥 보유'를 둘 다 이겨야 통과.

import { trimToFeatures } from './features.mjs';
import { checkCondition } from './indicators.mjs';
import { blockedAt } from './notices.mjs';
import { TIMEFRAME_MS } from './rules.mjs';

export const DEFAULT_COST = { feePct: 0.05, slipPct: 0.05 };
// 급증 코인: 작은 코인은 호가 한 칸·살 때 밀리는 폭이 커서 체결 손해를 한쪽 0.15% 로 본다 (왕복 약 0.4%)
export const SURGE_COST = { feePct: 0.05, slipPct: 0.15 };
export const MIN_TRADES = 100;
export const RECENT_MIN_TRADES = 12; // 최근 1년 거래 수 (한 달 1번은 사야 월 수익에 보탬)

// 살 때·팔 때 비용을 넣은 거래 1번 순수익(%)
export function netPct(entry, exit, { feePct, slipPct } = DEFAULT_COST) {
  const f = feePct / 100;
  const s = slipPct / 100;
  const cost = entry * (1 + s) * (1 + f);
  const got = exit * (1 - s) * (1 - f);
  return (got / cost - 1) * 100;
}

export function roundTripCostPct(cost = DEFAULT_COST) {
  return -netPct(100, 100, cost);
}

function conditionsAt(candles, conditions, logic, cache, t) {
  if (!Array.isArray(conditions) || conditions.length === 0) return false;
  const ok = (c) => checkCondition(candles, c, cache, t);
  return logic === 'any' ? conditions.some(ok) : conditions.every(ok);
}

// 한 종목 시험. candles: 시간순 완성 봉 [{ time, open, high, low, close, volume }]
export function runBacktest(rules, candles, opts = {}) {
  return simulate(rules, candles, opts).trades; // 시험 끝까지 들고 있던 것은 거래로 치지 않는다
}

// runBacktest 와 같은 계산 + 끝에 들고 있는 것(open). 코인 모의 직원(paper.mjs, 앞으로 시험)도 이 함수 하나를 쓴다.
//   startAt: 이 시각 이후에 시작하는 봉(산 봉의 시가 시각 ≥ startAt)에서만 산다 — 앞쪽 봉은 지표 계산에만 쓴다. 기본은 처음부터.
//   blocks: 거래소 경고(notices.mjs). 경고 중이면 안 사고, 들고 있으면 다음 봉에 판다. 과거 시험에는 자료가 없어 안 씀.
//   noBuy: [{ from, to }] 이 동안은 새로 안 산다 (과거 시험을 통과 못 한 전략. 들고 있던 것은 규칙대로 판다).
//   exits: [{ entryAt, at, price, entry, reason }] 노트북이 1분마다 본 손절·익절 (모의 직원만, watch.mjs). 그 보유분은 봉 저가·고가 대신 이 값으로 판다.
//     산 시각(entryAt)이 같은 보유분에만 쓴다. 노트북이 잠들어 기록이 없으면 봉 저가·고가 (과거 시험과 같은 계산).
//   open: { symbol, entryAt, entry, bars, last, lastAt, high(앞 봉까지 최고가), net(지금 종가에 팔면, 비용 뺀 %) } | null
//   pending: { symbol, entryAt } 마지막 봉에서 사는 조건이 맞아 지금 봉 시가에 산 것 (봉이 끝나야 거래로 잡힘 → 그 사이 1분 확인용)
export function simulate(rules, candles, { cost = DEFAULT_COST, symbol = '', startAt = -Infinity, blocks = [], noBuy = [], exits = [] } = {}) {
  const trades = [];
  const exit = rules.exit || {};
  const entry = rules.entry || {};
  const tfMs = TIMEFRAME_MS[rules.timeframe] || 0;
  const cache = new Map(); // 지표는 한 번만 계산 (앞쪽 봉만 쓰므로 봉 t 의 값은 t 까지로 계산한 것과 같다)
  let pos = null;
  let pendingExit = null; // 봉 종가에서 팔기로 정함 → 다음 봉 시가

  const close = (i, price, reason, at = candles[i].time) => {
    trades.push({
      symbol, entryAt: pos.at, exitAt: at, entry: pos.price, exit: price,
      bars: i - pos.i, reason, net: netPct(pos.price, price, cost),
    });
    pos = null;
  };

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (pos && pendingExit) { close(i, c.open, pendingExit); pendingExit = null; }
    if (pos && pos.i <= i) {
      // 산 봉(시가에 삼)부터 손절·익절을 본다. 시가가 이미 손절가 아래(갭)면 시가에.
      // 따라가는 손절(trailingStopPct): 산 뒤 '앞 봉까지'의 고가에서 N% 아래. 같은 봉의 고가는 순서를 모르므로 쓰지 않는다.
      const fixed = exit.stopLossPct ? pos.price * (1 - exit.stopLossPct / 100) : null;
      const trail = exit.trailingStopPct ? pos.high * (1 - exit.trailingStopPct / 100) : null;
      const stop = fixed == null ? trail : trail == null ? fixed : Math.max(fixed, trail);
      const take = exit.takeProfitPct ? pos.price * (1 + exit.takeProfitPct / 100) : null;
      const seen = exits.length ? exits.find((e) => e.entryAt === pos.at && e.at < c.time + tfMs) : null;
      if (seen) close(i, seen.price, seen.reason, seen.at);
      else if (stop != null && c.low <= stop) close(i, Math.min(stop, c.open), stop === fixed ? '손절' : '따라가는 손절');
      else if (take != null && c.high >= take) close(i, Math.max(take, c.open), '익절');
      if (pos) pos.high = Math.max(pos.high, c.high);
    }
    if (i === candles.length - 1) break; // 마지막 봉 뒤에는 살 봉이 없다
    if (pos) {
      const held = c.time + tfMs - pos.at;
      if (blockedAt(blocks, symbol, c.time + tfMs)) pendingExit = '거래소 경고';
      else if (exit.maxHoldHours && held >= exit.maxHoldHours * 3600e3) pendingExit = '최대 보유시간';
      else if (conditionsAt(candles, exit.conditions, exit.logic || 'any', cache, i)) pendingExit = (exit.conditions || []).some((x) => x.indicator === 'news_bad_min' && checkCondition(candles, x, cache, i)) ? '악재 기사' : '청산 조건';
    } else if (candles[i + 1].time >= startAt && !noBuy.some((p) => c.time + tfMs >= p.from && (p.to == null || c.time + tfMs < p.to)) && !blockedAt(blocks, symbol, c.time + tfMs) && conditionsAt(candles, entry.conditions, entry.logic, cache, i)) {
      const n = candles[i + 1];
      pos = { i: i + 1, at: n.time, price: n.open, high: n.open };
    }
  }
  const last = candles.at(-1);
  let pending = null;
  if (last) {
    const i = candles.length - 1;
    const nextAt = last.time + tfMs; // 지금 도는(안 끝난) 봉
    const seen = (at) => exits.find((e) => e.entryAt === at && e.at >= nextAt);
    if (pos) { const e = seen(pos.at); if (e) close(i + 1, e.price, e.reason, e.at); } // 봉 수는 지금 봉까지 (봉이 끝난 뒤 계산과 같게)
    else if (nextAt >= startAt && !noBuy.some((p) => nextAt >= p.from && (p.to == null || nextAt < p.to)) && !blockedAt(blocks, symbol, nextAt) && conditionsAt(candles, entry.conditions, entry.logic, cache, i)) {
      pending = { symbol, entryAt: nextAt };
      const e = exits.length ? seen(nextAt) : null;
      if (e?.entry > 0) trades.push({ symbol, entryAt: nextAt, exitAt: e.at, entry: e.entry, exit: e.price, bars: 0, reason: e.reason, net: netPct(e.entry, e.price, cost) });
    }
  }
  const open = pos && last
    ? { symbol, entryAt: pos.at, entry: pos.price, bars: candles.length - 1 - pos.i, last: last.close, lastAt: last.time, high: pos.high, net: netPct(pos.price, last.close, cost) }
    : null;
  return { trades, open, pending };
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

// 거래 목록 → 숫자 요약. 앞·뒤 절반은 시험 기간(from~to)의 가운데 시각으로 나눈다 (산 시각 기준).
export function summarizeTrades(trades, { from, to } = {}) {
  const list = [...trades].sort((a, b) => a.entryAt - b.entryAt);
  const start = from ?? list[0]?.entryAt ?? 0;
  const end = to ?? list.at(-1)?.entryAt ?? 0;
  const mid = start + (end - start) / 2;
  const first = list.filter((t) => t.entryAt < mid).map((t) => t.net);
  const second = list.filter((t) => t.entryAt >= mid).map((t) => t.net);
  let eq = 0; let peak = 0; let dd = 0; // 같은 금액으로 계속 샀을 때 누적 %의 최대 낙폭
  for (const t of list) { eq += t.net; peak = Math.max(peak, eq); dd = Math.min(dd, eq - peak); }
  const n = list.length;
  return {
    n,
    win_pct: n ? r2((list.filter((t) => t.net > 0).length / n) * 100) : null,
    net_mean: r2(mean(list.map((t) => t.net))),
    first_half: r2(mean(first)), second_half: r2(mean(second)),
    first_n: first.length, second_n: second.length,
    max_dd: r2(dd), sum: r2(eq),
  };
}

const DAY = 86400e3;
export const REGIMES = [['bull21', '2021까지 강세장', -Infinity, Date.UTC(2022, 0, 1)], ['bear22', '2022 하락장', Date.UTC(2022, 0, 1), Date.UTC(2023, 0, 1)], ['after23', '2023부터', Date.UTC(2023, 0, 1), Infinity]];
export function regimesOf(trades) {
  return Object.fromEntries(REGIMES.map(([k, , a, b]) => { const xs = trades.filter((t) => t.entryAt >= a && t.entryAt < b).map((t) => t.net); return [k, { n: xs.length, mean: r2(mean(xs)) }]; }));
}

// 코인별 [{ candles, trades, open }] → 같은 돈을 나눠 넣었을 때 규칙 vs 그냥 보유. *_x = 처음 돈의 몇 배, *_dd = 하루 끝 기준 최대 낙폭(%)
export function holdCompare(list, cost = DEFAULT_COST) {
  const days = new Map(); // 날 → 코인마다 [규칙, 보유]
  let sx = 0; let hx = 0; let beat = 0;
  list.forEach(({ candles, trades, open }, k) => {
    const all = open ? [...trades, { ...open, exitAt: Infinity }] : trades;
    let cash = 1; let j = 0;
    const first = candles[0].open;
    for (const c of candles) {
      while (all[j] && all[j].exitAt <= c.time) { cash *= 1 + all[j].net / 100; j += 1; }
      const t = all[j];
      const v = t && t.entryAt <= c.time ? cash * (1 + netPct(t.entry, c.close, cost) / 100) : cash;
      const d = Math.floor(c.time / DAY);
      if (!days.has(d)) days.set(d, []);
      days.get(d)[k] = [v, 1 + netPct(first, c.close, cost) / 100];
    }
    // 마지막 봉 안에서 끝난 거래까지
    while (all[j] && all[j].exitAt !== Infinity) { cash *= 1 + all[j].net / 100; j += 1; }
    const s = all[j] ? cash * (1 + all[j].net / 100) : cash;
    const h = 1 + netPct(first, candles.at(-1).close, cost) / 100;
    sx += s; hx += h; if (s > h) beat += 1;
  });
  if (!list.length) return null;
  const last = list.map(() => [1, 1]); // 아직 상장 전인 코인 몫은 현금
  const peak = [0, 0]; const dd = [0, 0];
  for (const d of [...days.keys()].sort((a, b) => a - b)) {
    days.get(d).forEach((v, k) => { last[k] = v; });
    for (const i of [0, 1]) { const e = last.reduce((a, v) => a + v[i], 0); peak[i] = Math.max(peak[i], e); dd[i] = Math.min(dd[i], (e / peak[i] - 1) * 100); }
  }
  return { rule_x: r2(sx / list.length), hold_x: r2(hx / list.length), rule_dd: r2(dd[0]), hold_dd: r2(dd[1]), beat_n: beat, coins: list.length };
}

// 표준정규 위쪽 확률 p 의 경계값 (이분법, 외부 라이브러리 없음)
function zOf(p) {
  const upper = (z) => { const t = 1 / (1 + 0.2316419 * z); return Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); };
  let a = 0; let b = 10;
  for (let i = 0; i < 60; i += 1) { const m = (a + b) / 2; if (upper(m) > p) a = m; else b = m; }
  return (a + b) / 2;
}
// 거래당 평균의 t 값. 같은 주에 산 거래는 같이 움직이므로 한 덩어리로 센다 (주 단위 묶음 오차) vs 시험 개수를 넣은 기준 (본페로니, 한쪽 5%)
export function luckOf(trades, tested = 1) {
  const need = r2(zOf(0.05 / Math.max(1, tested)));
  const m = mean(trades.map((t) => t.net));
  const w = new Map();
  for (const t of trades) { const k = Math.floor(t.entryAt / (7 * DAY)); w.set(k, (w.get(k) || 0) + t.net - m); }
  const weeks = w.size;
  if (weeks < 10) return { t: null, need, weeks, ok: false };
  const se = Math.sqrt(([...w.values()].reduce((a, x) => a + x * x, 0) * weeks) / (weeks - 1)) / trades.length;
  const t = se > 0 ? r2(m / se) : null;
  return { t, need, weeks, ok: t != null && t >= need };
}

export function verdictOf(s, minN = MIN_TRADES) {
  const tag = s.net_mean == null ? '거래 없음' : `평균 ${s.net_mean >= 0 ? '+' : ''}${s.net_mean}%`;
  if (s.n < minN) return { verdict: '보류', why: `거래 ${s.n}번 (${minN}번 필요) — 지금까지는 ${tag}` };
  const p = (x) => `${x >= 0 ? '+' : ''}${x ?? 0}%`;
  const nums = `평균 ${p(s.net_mean)}, 앞 ${p(s.first_half)} · 뒤 ${p(s.second_half)}`;
  const lost = [
    ...(s.net_mean > 0 && s.first_half > 0 && s.second_half > 0 ? [] : ['평균이나 앞·뒤 절반이 0 이하']),
    ...(s.base_mean != null && s.net_mean <= s.base_mean ? [`아무 때나 산 것(${p(s.base_mean)})보다 못함`] : []),
    ...(s.hold && s.hold.rule_x <= s.hold.hold_x ? [`그냥 보유(${s.hold.hold_x}배)를 못 이김 (규칙 ${s.hold.rule_x}배)`] : []),
    // 12/31 사장님: 목표는 '돈'(월 15만 원부터). 6년 평균이 좋아도 최근 1년에 못 번 규칙은 지금 장에서 돈을 못 가져온다 (2021·2024 강세장 덕을 본 것)
    ...(s.recent_n != null && (s.recent_n < RECENT_MIN_TRADES || !(s.recent_mean > 0)) ? [`최근 1년 돈을 못 벎 (${s.recent_n}번, 평균 ${p(s.recent_mean)} — ${RECENT_MIN_TRADES}번 이상·플러스여야)`] : []),
  ];
  return { verdict: lost.length ? '탈락' : '통과', why: lost.length ? `${nums} — ${lost.join(', ')}` : nums };
}

// 대조군 규칙표: 언제나 참인 조건으로 사고, 손절·익절은 그대로, 청산 조건 대신 평균 보유시간(holdHours)에 판다.
export function baselineRules(rules, holdHours) {
  if (!(holdHours > 0)) return null;
  const { stopLossPct, takeProfitPct, trailingStopPct } = rules.exit || {};
  return {
    ...rules,
    entry: { logic: 'all', conditions: [{ indicator: 'price', params: {}, op: '>', value: 0 }] },
    exit: { stopLossPct, ...(takeProfitPct ? { takeProfitPct } : {}), ...(trailingStopPct ? { trailingStopPct } : {}), maxHoldHours: holdHours },
  };
}

// 거래들의 평균 보유시간 (봉 단위로 올림, 최소 1봉)
export function avgHoldHours(trades, timeframe) {
  if (!trades.length) return null;
  const barH = TIMEFRAME_MS[timeframe] / 3600e3;
  return Math.max(1, Math.round(mean(trades.map((t) => (t.exitAt - t.entryAt) / 3600e3)) / barH)) * barH;
}

// 규칙표 1개를 여러 종목에. series: { BTC: candles, ... }
export function backtestStrategy(rules, allSeries, { cost = DEFAULT_COST, minN = MIN_TRADES, tested = 1 } = {}) {
  const trades = [];
  const held = [];
  const perSymbol = {};
  const seriesBySymbol = Object.fromEntries(Object.entries(allSeries).map(([s, c]) => [s, trimToFeatures(c, rules)]));
  let from = Infinity; let to = -Infinity;
  for (const sym of rules.coins) {
    const candles = seriesBySymbol[sym];
    if (!candles?.length) { perSymbol[sym] = { n: 0, missing: true }; continue; }
    from = Math.min(from, candles[0].time);
    to = Math.max(to, candles.at(-1).time);
    const { trades: t, open } = simulate(rules, candles, { cost, symbol: sym });
    held.push({ candles, trades: t, open });
    trades.push(...t);
    perSymbol[sym] = summarizeTrades(t, { from: candles[0].time, to: candles.at(-1).time });
  }
  const span = Number.isFinite(from) ? { from, to } : {};
  const s = summarizeTrades(trades, span);
  const reasons = {};
  for (const t of trades) reasons[t.reason] = (reasons[t.reason] || 0) + 1;
  const holdH = avgHoldHours(trades, rules.timeframe);
  const base = baselineRules(rules, holdH);
  const baseNets = base ? rules.coins.flatMap((sym) => (seriesBySymbol[sym]?.length ? runBacktest(base, seriesBySymbol[sym], { cost, symbol: sym }) : [])).map((t) => t.net) : [];
  const recent = trades.filter((t) => t.entryAt >= to - 365 * 86400e3).map((t) => t.net);
  const extra = { hold_h: holdH, base_mean: r2(mean(baseNets)), base_n: baseNets.length, recent_mean: r2(mean(recent)), recent_n: recent.length, regimes: regimesOf(trades), hold: holdCompare(held, cost), luck: luckOf(trades, tested) };
  return { ...s, ...extra, days: span.from != null ? Math.round((span.to - span.from) / 86400e3) : 0, reasons, perSymbol, verdict: verdictOf({ ...s, ...extra }, minN), trades };
}
