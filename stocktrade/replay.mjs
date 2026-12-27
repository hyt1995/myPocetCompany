// 장중 하루 기록과 다시 돌려 보기 (순수 함수, 외부 의존 없음 → stocktrade/test 에서 테스트).
//
// 노트북(mpc-stock)이 5분마다 판단할 때 그 순간의 재료를 하루 문서 하나(mpc_stk_days/{날짜})에 덧붙인다:
//   시장 현황판 분위기·자료 나이·후보 순서·AI 지켜볼/피할 종목, 살펴본 종목들의 5분 가격, 직원별 실제 매수·매도·안 산 이유.
// 이 기록이 있으면 규칙표를 바꿔서 "그 규칙이었다면" 을 같은 엔진(decideTick·applyBuy·applySell)으로 다시 돌려 볼 수 있다.
//   → 개선 루프(improve/)가 사기 조건뿐 아니라 팔 조건(목표·손절·트레일링)도 숫자로 비교하고, 안 산 후보가 오른 '놓친 기회'를 센다.
//
// 한계 (카드·화면에 그대로 적는다): 5분 간격 가격이라 그 사이 움직임은 모른다. 모의 현금 한도는 무시한다.
// 기록이 빠진 판단(노트북 꺼짐)은 건너뛴다. 산 날 이후 기록이 없으면 마지막 가격으로 계산한다.
// 사는 순간(entry.setup = orb) 직원: 그날 노트북이 1분봉으로 본 시가 범위 고가·저가·첫 돌파 시각을 setups[신호 이름][종목] = { l, lo, t } 로 남기고,
// 다시 돌려 볼 때 그 기록을 신호로 쓴다. 그날 계산 안 한 신호(다른 범위 길이·다른 종목)는 '분봉 자료 없음'으로 안 산다.
// 범위가 없는 신호(entry.setup = vwap·vol, 2026-12-28~)는 그 판단 때 신호가 맞았는지만 setups[신호 이름][종목] = { ok: [판단 번호] } 로 남긴다 (그 전 날짜는 '분봉 자료 없음').
// 저가 lo 는 청산 계획(exits.mjs, 2026-12-21)부터 남긴다 → 그 전 날짜는 범위 손절(exit.stopRule or_mid·or_low) 규칙표를 다시 돌리면 '자료 없음'으로 안 산다.
// 위험 점검(risk.mjs, 2026-12-20~): 그날 노트북이 토스에서 상태를 받아 막힌 종목만 risk[종목][판단 번호] = { a: 항상 막는 이유, w: 유의사항 } 로 남기고
// (rv = 1 은 그날 위험 점검이 돌았다는 표시), 다시 돌려 볼 때 같은 판단 번호에서 막는다. 그날 상태를 안 받은 종목은 막히지 않은 것으로 본다.

import { applyBuy, applySell, briefForToday, decideTick, reasonKey } from './engine.mjs';
import { TICK_MINUTES, kst, minutesOf } from './protocol.mjs';

export const DAY_T0 = 9 * 60 + 5; // 첫 판단 09:05
export const DAY_T1 = 15 * 60 + 15; // 마지막 판단 15:15
export const DAY_TICKS = Math.round((DAY_T1 - DAY_T0) / TICK_MINUTES) + 1; // 75
export const MAX_DAY_SYMBOLS = 60; // 하루에 가격을 기록하는 종목 수 한도 (문서 크기 ~40KB)
export const MAX_CAND = 10; // 후보 순서는 위에서 10개까지 (universe.max 최대값)
export const MIN_REPLAY_DAYS = 5; // 다시 돌려 보기로 전략 제안을 하려면 기록이 있는 장 운영일이 이만큼

const KST_MS = 9 * 3600_000;
const round2 = (x) => Math.round(x * 100) / 100;

export const tickIndex = (minutes) => Math.round((minutes - DAY_T0) / TICK_MINUTES);
export const dayStartMs = (day) => Date.parse(`${day}T00:00:00Z`) - KST_MS;
export const tickMs = (day, i) => dayStartMs(day) + (DAY_T0 + i * TICK_MINUTES) * 60_000;

export function newDayRecord(day) {
  return { day, t0: DAY_T0, step: TICK_MINUTES, n: DAY_TICKS, tk: [], mood: [], age: [], brief: [], cand: [], watch: [], avoid: [], syms: {}, members: {}, setups: {}, risk: {} };
}

const put = (arr, i, v) => {
  while (arr.length < i) arr.push(null);
  arr[i] = v;
};
const symsOf = (list) => (list || []).map((x) => x?.symbol).filter(Boolean);

// 노트북이 판단 1번마다 부른다. 다음에 가격을 받아 둘 종목(하루 동안 계속 기록) 목록에 쓰라고 trackedSymbols() 를 같이 둔다.
// members: [{ id, v(규칙표 버전), rules, universe(resolveUniverse 결과), decision(decideTick 결과) }] — 켜진 직원만
// signals: Map(신호 이름 → Map(종목 → orbSignal 결과)) — 범위 고가가 정해진 것만 남긴다 (첫 돌파 시각은 한 번 정해지면 그대로)
// risk: Map(종목 → { always, warn }) 이번 판단의 위험 점검 결과 — 막는 이유가 있는 것만 남긴다
export function recordTick(rec, { nowMs, market, quotes, names = new Map(), members = [], signals = null, risk = null }) {
  const t = kst(nowMs);
  if (rec.day !== t.date) return rec;
  const i = tickIndex(t.minutes);
  if (i < 0 || i >= DAY_TICKS) return rec;
  const stock = market?.stock || null;
  const today = briefForToday(market?.brief, nowMs);

  if (!rec.tk.includes(i)) rec.tk = [...rec.tk, i].sort((a, b) => a - b);
  put(rec.mood, i, stock?.mood?.score ?? null);
  put(rec.age, i, stock?.at ? Math.round((nowMs - stock.at) / 60000) : null);
  put(rec.brief, i, today ? 1 : 0);
  const cands = (stock?.candidates || []).slice(0, MAX_CAND);
  put(rec.cand, i, symsOf(cands).join(','));
  put(rec.watch, i, today ? symsOf(today.stock?.watch).join(',') : '');
  put(rec.avoid, i, today ? symsOf(today.stock?.avoid).join(',') : '');
  for (const c of cands) if (c.warnings?.length && rec.syms[c.symbol]) rec.syms[c.symbol].w = 1;

  for (const [sym, q] of quotes) {
    if (!q?.price) continue;
    let s = rec.syms[sym];
    if (!s) {
      if (Object.keys(rec.syms).length >= MAX_DAY_SYMBOLS) continue;
      s = rec.syms[sym] = { n: names.get(sym) || sym, b: q.base || null, px: [] };
      if (cands.some((c) => c.symbol === sym && c.warnings?.length)) s.w = 1;
    }
    if (!s.b && q.base) s.b = q.base;
    put(s.px, i, q.price);
  }

  for (const [key, bySym] of signals || []) {
    for (const [sym, sig] of bySym) {
      if (sig?.level == null) {
        // 2026-12-28: 범위 고가가 없는 신호(vwap·vol = 그 순간 상태)는 신호가 맞았던 판단 번호만 남긴다 → setups[이름][종목] = { ok: [판단 번호] }
        if (!sig || sig.status === 'pre-open') continue;
        const box2 = ((rec.setups ||= {})[key] ||= {});
        if (!box2[sym] && Object.keys(box2).length >= MAX_DAY_SYMBOLS) continue;
        const x = (box2[sym] ||= { ok: [] });
        if (sig.status === 'triggered' && !x.ok.includes(i)) x.ok = [...x.ok, i].sort((a, b) => a - b);
        continue;
      }
      const box = ((rec.setups ||= {})[key] ||= {});
      if (!box[sym] && Object.keys(box).length >= MAX_DAY_SYMBOLS) continue;
      const prevT = box[sym]?.t ?? null;
      box[sym] = { l: sig.level, ...(sig.range?.low ? { lo: sig.range.low } : {}), t: prevT ?? (sig.status === 'triggered' ? sig.trigger.endMin : null) };
    }
  }

  if (risk) {
    rec.rv = 1;
    for (const [sym, r] of risk) {
      if (!r?.always?.length && !r?.warn?.length) continue;
      const box = ((rec.risk ||= {})[sym] ||= {});
      if (Object.keys(rec.risk).length > MAX_DAY_SYMBOLS) {
        delete rec.risk[sym];
        continue;
      }
      box[i] = { a: (r.always || []).slice(0, 2).map((x) => String(x).slice(0, 40)), w: (r.warn || []).slice(0, 2).map((x) => String(x).slice(0, 40)) };
    }
  }

  for (const m of members) {
    const mr = (rec.members[m.id] ||= { v: m.v, buys: [], sells: [], skip: {} });
    mr.v = m.v;
    const d = m.decision || { buys: [], sells: [], skipped: [], notes: [] };
    for (const b of d.buys) mr.buys.push(`${i}:${b.symbol}`);
    for (const s of d.sells) mr.sells.push(`${i}:${s.symbol}`);
    // 현황판 숫자로 거꾸로 구한 전일 종가로 판단했으면 그 값도 남긴다 (다시 돌려 볼 때 같은 기준)
    for (const u of m.universe || []) if (u.base && rec.syms[u.symbol] && !rec.syms[u.symbol].b) rec.syms[u.symbol].b = u.base;
    const ws = minutesOf(m.rules.entry.windowStart);
    const we = minutesOf(m.rules.entry.windowEnd);
    if (t.minutes < ws || t.minutes > we) continue; // 사는 시간 밖은 '안 산 이유'로 세지 않는다
    const bought = new Set(d.buys.map((b) => b.symbol));
    const why = new Map(d.skipped.map((s) => [s.symbol, s.why]));
    const block = (d.notes || []).find((x) => !x.includes('팔지 판단'));
    for (const u of m.universe || []) {
      if (bought.has(u.symbol)) continue;
      const r = block || why.get(u.symbol) || '보유 칸·오늘 살 횟수가 다 참';
      let e = mr.skip[u.symbol];
      if (!e) {
        if (Object.keys(mr.skip).length >= 40) continue;
        e = mr.skip[u.symbol] = { i, k: {} };
      }
      const k = reasonKey(r);
      if (k in e.k || Object.keys(e.k).length < 6) e.k[k] = (e.k[k] || 0) + 1;
    }
  }
  return rec;
}

// 그날 계속 가격을 받아 둘 종목: 이미 기록 중인 종목 + 후보 위 10개 + AI 지켜볼 종목 (토스 현재가는 한 번에 200개까지 묻는다)
export function trackedSymbols(rec, market, nowMs) {
  const out = new Set(Object.keys(rec?.syms || {}));
  for (const s of symsOf((market?.stock?.candidates || []).slice(0, MAX_CAND))) out.add(s);
  const today = briefForToday(market?.brief, nowMs);
  for (const s of symsOf(today?.stock?.watch)) out.add(s);
  return [...out].slice(0, MAX_DAY_SYMBOLS);
}

// ---------------------------------------------------------------- 다시 돌려 보기

const split = (s) => String(s || '').split(',').filter(Boolean);

function marketAt(rec, i, nowMs) {
  const name = (s) => rec.syms[s]?.n || s;
  const age = rec.age[i];
  const stock =
    age == null && rec.mood[i] == null
      ? null
      : {
          at: age == null ? null : nowMs - age * 60_000,
          mood: { score: rec.mood[i] ?? null },
          candidates: split(rec.cand[i]).map((s) => ({ symbol: s, name: name(s), warnings: rec.syms[s]?.w ? ['유의사항'] : [] })),
        };
  const brief = rec.brief[i]
    ? { id: `replay-${rec.day}`, at: nowMs, stock: { watch: split(rec.watch[i]).map((s) => ({ symbol: s, name: name(s) })), avoid: split(rec.avoid[i]).map((s) => ({ symbol: s })) } }
    : null;
  return { stock, brief };
}

// 하루 기록의 시가 범위 기록 → 그 판단 시각의 신호 (돌파 시각이 아직 안 왔으면 대기). 미래를 보지 않는다.
function signalsAt(rec, i) {
  const out = new Map();
  const nowMin = DAY_T0 + i * TICK_MINUTES;
  for (const [key, bySym] of Object.entries(rec.setups || {})) {
    const m = new Map();
    for (const [sym, x] of Object.entries(bySym)) {
      if (Array.isArray(x?.ok)) {
        // vwap·vol: 그 판단 번호에 신호가 맞았으면 '방금 끝난 봉'의 신호로, 아니면 대기 (그날 기록한 판단만, 미래를 안 봄)
        if (x.ok.includes(i)) m.set(sym, { status: 'triggered', trigger: { barStartMin: nowMin - 5, endMin: nowMin, price: null, volumeX: null, vwap: null, pctAbove: null } });
        else m.set(sym, { status: 'waiting', reason: '그 판단 때 신호 아님' });
        continue;
      }
      if (x?.l == null) continue;
      const range = x.lo ? { high: x.l, low: x.lo } : null;
      if (x.t != null && x.t <= nowMin) m.set(sym, { status: 'triggered', level: x.l, range, trigger: { barStartMin: x.t - 5, endMin: x.t, price: null, pctOver: null, volumeX: null } });
      else m.set(sym, { status: 'waiting', level: x.l, reason: '시가 범위 고가 아직 안 넘음' });
    }
    out.set(key, m);
  }
  return out;
}

// 그 판단 시각의 위험 점검 (그날 점검이 돈 기록만). 막힌 기록이 없는 종목은 통과로 본다.
function riskAt(rec, i, quotes) {
  if (!rec.rv) return null;
  const out = new Map();
  for (const sym of quotes.keys()) {
    const x = rec.risk?.[sym]?.[i];
    out.set(sym, x ? { always: x.a || [], warn: x.w || [] } : { always: [], warn: [] });
  }
  return out;
}

function quotesAt(rec, i) {
  const q = new Map();
  for (const [sym, s] of Object.entries(rec.syms)) {
    const p = s.px?.[i];
    if (p) q.set(sym, { price: p, base: s.b || null });
  }
  return q;
}

// rules 로 기록된 날들(records, 날짜 순서 상관없음)을 다시 돌린다.
// 반환: { trips: [{ day, symbol, name, buyAt, sellAt, pnl, pnlPct, reason }], buys: [{day, symbol}], days: [날짜], dayPnl: {날짜: 손익}, trades, pnl, winRate }
export function replayRules(rules, records) {
  const days = [...records].filter((r) => r?.day && r.tk?.length).sort((a, b) => (a.day < b.day ? -1 : 1));
  let ledger = { initialCash: 1e12, cash: 1e12, day: null, newToday: 0 };
  let positions = [];
  const trips = [];
  const buys = [];
  const dayPnl = {};
  const lastPx = new Map();
  const sellOne = (pos, price, nowMs, reason, day) => {
    const r = applySell(ledger, pos, price, nowMs, reason);
    ledger = r.ledger;
    trips.push({ day, entryDay: pos.entryDay, symbol: pos.symbol, name: pos.name, buyAt: pos.entryAt, sellAt: nowMs, pnl: Math.round(r.trade.pnl), pnlPct: r.trade.pnlPct, reason });
    dayPnl[day] = (dayPnl[day] || 0) + Math.round(r.trade.pnl);
  };
  for (const rec of days) {
    dayPnl[rec.day] ||= 0;
    for (const i of rec.tk) {
      const nowMs = tickMs(rec.day, i);
      const quotes = quotesAt(rec, i);
      for (const [s, q] of quotes) lastPx.set(s, q.price);
      const d = decideTick({ rules, ledger, positions, quotes, market: marketAt(rec, i, nowMs), nowMs, signals: signalsAt(rec, i), risk: riskAt(rec, i, quotes) });
      for (const s of d.sells) {
        const pos = positions.find((p) => p.symbol === s.symbol);
        sellOne(pos, s.price, nowMs, s.reason, rec.day);
        positions = positions.filter((p) => p !== pos);
      }
      for (const b of d.buys) {
        const r = applyBuy(ledger, { ...b, name: rec.syms[b.symbol]?.n || b.name }, nowMs);
        ledger = r.ledger;
        positions.push(r.position);
        buys.push({ day: rec.day, symbol: b.symbol });
      }
      for (const p of positions) {
        const q = quotes.get(p.symbol);
        if (q?.price) p.peak = Math.max(p.peak || p.avgPrice, q.price);
      }
    }
  }
  // 기록이 끝났는데 남은 보유는 마지막 가격으로 계산
  const last = days.at(-1);
  for (const p of positions) {
    const price = lastPx.get(p.symbol) || p.avgPrice;
    sellOne(p, price, last ? tickMs(last.day, DAY_TICKS - 1) : p.entryAt, '기록 끝 (마지막 가격으로 계산)', last?.day || p.entryDay);
  }
  const pnl = trips.reduce((s, t) => s + t.pnl, 0);
  return {
    trips,
    buys,
    days: days.map((r) => r.day),
    dayPnl,
    trades: trips.length,
    pnl: Math.round(pnl),
    winRate: trips.length ? round2((trips.filter((t) => t.pnl > 0).length / trips.length) * 100) : null,
  };
}

// 다시 돌려 보기가 실제 모의매매와 얼마나 맞는지 (규칙표 버전이 같았던 날만): 산 종목이 같은 비율
export function replayFidelity(memberId, version, rules, records) {
  const same = records.filter((r) => r.members?.[memberId]?.v === version && r.tk?.length);
  if (!same.length) return null;
  const real = new Set();
  for (const r of same) for (const b of r.members[memberId].buys || []) real.add(`${r.day}:${String(b).split(':')[1]}`);
  // 날마다 따로 돌린다 (전날 보유 차이가 다음 날로 번지지 않게)
  const sim = new Set();
  for (const r of same) for (const b of replayRules(rules, [r]).buys) sim.add(`${b.day}:${b.symbol}`);
  const both = [...real].filter((x) => sim.has(x)).length;
  const denom = Math.max(real.size, sim.size);
  return { days: same.length, realBuys: real.size, replayBuys: sim.size, matched: both, pct: denom ? Math.round((both / denom) * 100) : 100 };
}

// ---------------------------------------------------------------- 놓친 기회

// 직원이 살펴봤지만 안 산 종목 중, 처음 안 산 때 값에서 목표 이익(takeProfitPct) 이상 오른 적이 있는 것.
// 반환: { looked, missed, byReason: [{ reason, missed, looked }], top: [{ day, symbol, name, firstAt, maxUpPct, closePct, reason }] }
export function missedReport(memberId, rules, records) {
  const target = rules?.exit?.takeProfitPct ?? 4;
  const items = [];
  let looked = 0;
  const tally = new Map();
  for (const rec of records) {
    const mr = rec.members?.[memberId];
    if (!mr) continue;
    const boughtToday = new Set((mr.buys || []).map((b) => String(b).split(':')[1]));
    for (const [sym, e] of Object.entries(mr.skip || {})) {
      if (boughtToday.has(sym)) continue;
      const px = rec.syms?.[sym]?.px || [];
      let p0 = null;
      let at = e.i;
      for (let j = e.i; j < px.length && p0 == null; j += 1) if (px[j]) [p0, at] = [px[j], j];
      if (!p0) continue;
      looked += 1;
      let hi = p0;
      let close = p0;
      for (let j = at; j < px.length; j += 1) {
        if (!px[j]) continue;
        hi = Math.max(hi, px[j]);
        close = px[j];
      }
      const reason = Object.entries(e.k || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '모름';
      const maxUpPct = round2((hi / p0 - 1) * 100);
      const t = tally.get(reason) || { reason, looked: 0, missed: 0 };
      t.looked += 1;
      if (maxUpPct >= target) {
        t.missed += 1;
        items.push({ day: rec.day, symbol: sym, name: rec.syms[sym]?.n || sym, firstAt: DAY_T0 + at * TICK_MINUTES, maxUpPct, closePct: round2((close / p0 - 1) * 100), reason });
      }
      tally.set(reason, t);
    }
  }
  items.sort((a, b) => b.maxUpPct - a.maxUpPct);
  return {
    target,
    looked,
    missed: items.length,
    byReason: [...tally.values()].filter((t) => t.missed).sort((a, b) => b.missed - a.missed).slice(0, 6),
    top: items.slice(0, 5),
  };
}
