// 보유 중 손절·익절 1분 확인 (코인 모의 직원) — 순수 로직. 실행은 노트북 worker/src/watch.js (mpc-coin 안에서 1분마다).
//
// 왜: 모의 계산(15분마다)은 '끝난 봉'만 본다. 일봉 직원은 손절가를 아침에 깨도 다음 날 09:00 봉이 끝나야 알았고,
//     기록은 손절가 그대로 팔린 것으로 남았다 (실제로는 더 빠진 값에 팔린다 — 주식 12/16: 손절 −2.5% 가 −4.2% 로 체결).
// 어떻게: 모의 계산이 들고 있는 것·지금 봉 시가에 산 것을 data/coinpaper/watch.json 에 남기면, 1분마다 업비트의 '지금 도는 봉'
//     (시가·고가·저가·지금 값) 하나씩을 받아 손절가·익절가에 닿았는지 본다. 닿았으면 그 순간의 지금 값에 판 것으로 기록
//     (data/coinpaper/exits.json) → 모의 계산(backtest.mjs simulate exits)이 그 보유분을 봉 저가·고가 대신 이 값으로 판다.
//   - 손절가: 산 값 × (1 − 손절%) 와 '앞 봉까지' 최고가 × (1 − 따라가는 손절%) 중 높은 것 (과거 시험과 같은 규칙. 지금 봉의 고가는 저가와 순서를 몰라 안 씀)
//   - 같은 확인에서 손절·익절 둘 다 닿았으면 손절 (보수적, 과거 시험과 같음)
//   - 노트북이 잠들었던 동안은 기록이 없다 → 그 봉은 예전처럼 저가·고가로 (과거 시험과 같은 계산)
//   - 실제 주문은 내지 않는다. 사장님 버튼 주문과 상관없음.

export const WATCH_EVERY_MS = 60e3;
export const WATCH_KEEP_DAYS = 120; // 이보다 오래된 기록은 지운다 (모의 판정은 2주)
export const WATCH_REASONS = { stop: '손절 (1분 확인)', trail: '따라가는 손절 (1분 확인)', take: '익절 (1분 확인)' };
export const isWatchReason = (r) => Object.values(WATCH_REASONS).includes(r);

const r6 = (x) => Math.round(x * 1e6) / 1e6;
export const exitKey = (e) => `${e.id}|${e.runKey}|${e.symbol}|${e.entryAt}`;

// 손절가·익절가. high = 앞 봉까지 최고가 (없으면 산 값)
export function levelsOf(exit = {}, entry, high = entry) {
  const fixed = exit.stopLossPct ? entry * (1 - exit.stopLossPct / 100) : null;
  const trail = exit.trailingStopPct ? Math.max(high, entry) * (1 - exit.trailingStopPct / 100) : null;
  const stop = fixed == null ? trail : trail == null ? fixed : Math.max(fixed, trail);
  const take = exit.takeProfitPct ? entry * (1 + exit.takeProfitPct / 100) : null;
  return { stop, take, trailing: stop != null && stop !== fixed };
}

// 모의 결과 1명 → 1분 확인할 것. open = paperMember 결과의 open·pending (손절·익절이 없는 규칙은 뺀다)
export function watchItems({ id, runKey, rules, open = [], pending = [] }) {
  const exit = rules.exit || {};
  if (!exit.stopLossPct && !exit.trailingStopPct && !exit.takeProfitPct) return [];
  const base = { id, runKey, timeframe: rules.timeframe, stopLossPct: exit.stopLossPct || null, trailingStopPct: exit.trailingStopPct || null, takeProfitPct: exit.takeProfitPct || null };
  return [
    ...open.map((o) => ({ ...base, symbol: o.symbol, entryAt: o.entryAt, entry: o.entry, high: o.high ?? o.entry, lastAt: o.lastAt })),
    ...pending.map((p) => ({ ...base, symbol: p.symbol, entryAt: p.entryAt, entry: null, high: null, lastAt: null })),
  ];
}

// 1번 확인. bars: { 'BTC|1d': 지금 도는 봉 { time, open, high, low, close } } (close = 지금 값), tfMs: 봉 길이
//   done: 이미 기록한 exitKey 집합. 돌려주는 것: 새 기록 [{ id, runKey, symbol, entryAt, entry, at, price, level, reason }]
export function checkWatch(items, bars, { now, tfMs, done = new Set() }) {
  const out = [];
  for (const it of items) {
    const k = exitKey(it);
    if (done.has(k)) continue;
    const bar = bars[`${it.symbol}|${it.timeframe}`];
    const len = tfMs[it.timeframe];
    if (!bar || !len || bar.time + len <= now) continue; // 지금 도는 봉이 아니면 (거래가 없었거나 끝남) 모의 계산이 봉으로 본다
    let entry = it.entry; let high = it.high;
    if (entry == null) { // 지금 봉 시가에 산 것: 봉이 그 시각에 시작했어야 한다
      if (bar.time !== it.entryAt) continue;
      entry = bar.open; high = bar.open;
    } else if (bar.time < it.entryAt) continue;
    const { stop, take, trailing } = levelsOf(it, entry, high);
    let reason = null; let level = null;
    if (stop != null && bar.low <= stop) { reason = trailing ? WATCH_REASONS.trail : WATCH_REASONS.stop; level = stop; }
    else if (take != null && bar.high >= take) { reason = WATCH_REASONS.take; level = take; }
    if (!reason) continue;
    out.push({ id: it.id, runKey: it.runKey, symbol: it.symbol, entryAt: it.entryAt, entry: r6(entry), at: now, price: bar.close, level: r6(level), reason });
    done.add(k);
  }
  return out;
}

// 오래된 기록 지우기 + 같은 보유분 중복 없애기 (먼저 것)
export function pruneExits(events, now) {
  const seen = new Set();
  return (events || []).filter((e) => e.at > now - WATCH_KEEP_DAYS * 86400e3).sort((a, b) => a.at - b.at)
    .filter((e) => { const k = exitKey(e); if (seen.has(k)) return false; seen.add(k); return true; });
}

// 1분 확인으로 판 거래의 성적: 몇 번, 계획한 값(손절가·익절가)보다 평균 몇 % 다르게 팔렸나 (− = 더 싸게)
export function watchStats(trades, events) {
  const byKey = new Map(events.map((e) => [`${e.symbol}|${e.entryAt}`, e]));
  const gaps = trades.filter((t) => isWatchReason(t.reason)).map((t) => byKey.get(`${t.symbol}|${t.entryAt}`)).filter((e) => e?.level > 0).map((e) => (e.price / e.level - 1) * 100);
  return { n: gaps.length, gap_pct: gaps.length ? Math.round((gaps.reduce((a, x) => a + x, 0) / gaps.length) * 100) / 100 : null };
}
