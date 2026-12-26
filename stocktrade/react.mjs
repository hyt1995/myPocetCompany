// 수혜주 반응 기록 (순수 함수, 외부 의존 없음 → stocktrade/test 에서 테스트). 2026-12-27 아침, 지시서 #10 3-5
// "테마별 '대장 상승 → 수혜주 반응' 표: 대장이 기준에 닿은 뒤 몇 분 뒤에 수혜주가 몇 % 따라왔나".
//
// 왜: 사장님 가설(대장이 오른 걸 확인한 뒤 같은 테마의 덜 오른 수혜주를 산다)을 시험하는 모의 직원이 8명인데, 12/24 까지 거래 0번.
//   직원은 사는 조건을 다 통과한 종목만 사고(하루 몇 번), 판정(거래 20번)까지 몇 주가 걸린다.
//   이 기록은 사지 않아도 '대장이 +5% 에 닿은 테마의 수혜주 전부'가 그 뒤 15분·30분·60분·장 끝에 몇 % 움직였는지를 남겨서
//   같은 가설을 하루에 훨씬 많은 표본으로 본다 (판단·주문에는 전혀 안 쓴다).
//
// 어떻게: 노트북(mpc-stock)이 5분 판단 때 테마 목록(오늘 AI 분석 테마 + 테마 사전 지난 10일, 테마 사전 직원과 같은 목록)의 대장 현재가를 보고,
//   대장이 처음 +5% 이상이 된 테마를 그날 기록에 올린다 (하루 최대 REACT_MAX_THEMES 개, 많이 오른 대장부터).
//   그 순간부터 장 끝까지 그 테마 대장·수혜주(최대 6)의 5분 가격을 하루 기록 파일의 react 칸에 남긴다 (대장이 다시 내려가도 계속).
//   rec.react = { v: 1, lp: 기준%, th: { 테마키: { n: 테마 이름, o: 1(오늘 AI 분석 테마) | 0(테마 사전), d: 며칠 전 분석, i: 닿은 판단 번호, lc: 그때 대장 등락률,
//                                               L: { s, n, b(전일 종가), px[] }, f: { 종목: { n, b, px[] } } } } }
//   하루 기록의 다른 칸(syms 60종목)과 따로라 다른 직원의 '다시 돌려 보기' 자료를 밀어내지 않는다. Firestore 읽기·쓰기 0 (노트북 파일만).
//
// 한계 (디지스트에 그대로 적는다): 5분 간격 가격이라 그 사이 움직임은 모른다 → '수혜주 A 식으로 샀다면'은 손절·익절에 닿으면 그 값(−2.5%·+4%)에서 팔았다고 본다.
//   토스가 전일 종가를 안 주는 종목은 '그때 수혜주 등락률'을 모른다 → 그 표본은 '샀다면' 계산에서 빠진다 (움직임 표에는 들어감).

import { themesForBook } from './engine.mjs';
import { COMMISSION_RATE, PAPER_SLIPPAGE, PRESETS, SELL_TAX_RATE, kst, minutesOf } from './protocol.mjs';
import { DAY_T0, DAY_TICKS, tickIndex } from './replay.mjs';
import { themeKey } from './themebook.mjs';

export const REACT_LEADER_PCT = 5; // 수혜주 A·C·D 와 같은 대장 기준
export const REACT_BOOK_DAYS = 10; // 테마 사전 직원과 같은 기간
export const REACT_MAX_THEMES = 12; // 하루에 기록하는 테마 수
export const REACT_FOLLOWERS = 6; // 테마마다 수혜주 (테마 사전 BOOK_FOLLOWERS 와 같음)
export const REACT_HORIZONS = [
  { ticks: 3, label: '15분 뒤' },
  { ticks: 6, label: '30분 뒤' },
  { ticks: 12, label: '60분 뒤' },
];
// 모의 체결과 같은 왕복 비용 (호가 차이 0.1% × 2 + 수수료 × 2 + 매도세) = 0.43%
export const REACT_COST_PCT = Math.round((2 * PAPER_SLIPPAGE + 2 * COMMISSION_RATE + SELL_TAX_RATE) * 10000) / 100;

const round2 = (x) => Math.round(x * 100) / 100;
const pct = (p, b) => (p > 0 && b > 0 ? round2((p / b - 1) * 100) : null);
const SOURCE = { universe: { source: 'theme_followers', themeBookDays: REACT_BOOK_DAYS } };
const okSym = (s) => /^[0-9A-Z]{6}$/.test(String(s || ''));

// 기록할 테마 목록 (테마 사전 직원과 같은 목록: 오늘 AI 분석 테마 먼저, 그다음 사전 지난 10일)
export const reactThemes = (market, nowMs) => themesForBook(SOURCE, market || {}, nowMs);

// 판단마다 현재가를 받아 둘 대장주 [{ symbol, name }] (테마 사전 직원이 켜져 있으면 이미 묻는 종목과 같다)
export function reactLeaders(market, nowMs) {
  const m = new Map();
  for (const t of reactThemes(market, nowMs)) if (okSym(t.leader?.symbol) && !m.has(t.leader.symbol)) m.set(t.leader.symbol, { symbol: t.leader.symbol, name: t.leader.name || t.leader.symbol });
  return [...m.values()];
}

// 이번 판단에서 대장이 처음 기준에 닿은 테마 (오늘 아직 기록 안 한 것, 하루 한도 안, 많이 오른 대장부터)
function newCrossings(rec, market, nowMs, quotes) {
  if (!rec || rec.day !== kst(nowMs).date) return [];
  const have = rec.react?.th || {};
  const room = REACT_MAX_THEMES - Object.keys(have).length;
  if (room <= 0) return [];
  const out = [];
  const seen = new Set();
  for (const t of reactThemes(market, nowMs)) {
    const key = themeKey(t.name);
    if (!key || have[key] || seen.has(key) || !okSym(t.leader?.symbol)) continue;
    seen.add(key);
    const lc = pct(quotes?.get(t.leader.symbol)?.price, quotes?.get(t.leader.symbol)?.base);
    if (lc != null && lc >= REACT_LEADER_PCT) out.push({ t, key, lc });
  }
  return out.sort((a, b) => b.lc - a.lc).slice(0, room);
}
const followersOf = (t) => (t.followers || []).filter((x) => okSym(x?.symbol) && x.symbol !== t.leader.symbol).slice(0, REACT_FOLLOWERS);

// 대장 현재가를 받은 뒤 부른다: 가격을 더 받아야 할 종목 Map(종목 → 이름) = 오늘 이미 기록 중인 테마 + 이번에 새로 닿은 테마의 대장·수혜주
export function reactNeed(rec, market, nowMs, quotes) {
  const out = new Map();
  for (const t of Object.values(rec?.react?.th || {})) {
    out.set(t.L.s, t.L.n);
    for (const [s, f] of Object.entries(t.f || {})) out.set(s, f.n);
  }
  for (const { t } of newCrossings(rec, market, nowMs, quotes)) {
    out.set(t.leader.symbol, t.leader.name || t.leader.symbol);
    for (const x of followersOf(t)) out.set(x.symbol, x.name || x.symbol);
  }
  return out;
}

const put = (arr, i, v) => {
  while (arr.length < i) arr.push(null);
  arr[i] = v;
};

// 판단 1번마다 부른다 (quotes = 대장·수혜주 현재가를 다 받은 뒤). rec 를 고쳐서 돌려준다.
export function recordReact(rec, { nowMs, market, quotes }) {
  const t = kst(nowMs);
  if (!rec || rec.day !== t.date) return rec;
  const i = tickIndex(t.minutes);
  if (i < 0 || i >= DAY_TICKS) return rec;
  const fresh = newCrossings(rec, market, nowMs, quotes);
  if (!rec.react && !fresh.length) return rec;
  const box = (rec.react ||= { v: 1, lp: REACT_LEADER_PCT, th: {} });
  for (const { t: th, key, lc } of fresh) {
    const f = {};
    for (const x of followersOf(th)) f[x.symbol] = { n: String(x.name || x.symbol).slice(0, 40), b: null, px: [] };
    box.th[key] = { n: String(th.name).slice(0, 40), o: th.today ? 1 : 0, d: th.daysAgo || 0, i, lc, L: { s: th.leader.symbol, n: String(th.leader.name || th.leader.symbol).slice(0, 40), b: null, px: [] }, f };
  }
  const mark = (s, sym) => {
    const q = quotes?.get(sym);
    if (!q?.price) return;
    if (!s.b && q.base) s.b = q.base;
    put(s.px, i, q.price);
  };
  for (const th of Object.values(box.th)) {
    mark(th.L, th.L.s);
    for (const [sym, s] of Object.entries(th.f)) mark(s, sym);
  }
  return rec;
}

// ---------------------------------------------------------------- 보고 (개선 루프 mpc-improve 가 하루 기록 14일로 부른다)

// '수혜주 A 식으로 샀다면'의 숫자는 프리셋 수혜주 A 규칙표에서 읽는다 (같은 숫자로 비교)
export function followARules() {
  const r = PRESETS.find((p) => p.id === 'stk-follow-a')?.rules;
  return {
    minChangePct: r?.filters?.minChangePct ?? -2,
    maxChangePct: r?.filters?.maxChangePct ?? 3,
    windowStart: r?.entry?.windowStart || '09:15',
    windowEnd: r?.entry?.windowEnd || '14:00',
    takeProfitPct: r?.exit?.takeProfitPct ?? 4,
    stopLossPct: r?.exit?.stopLossPct ?? 2.5,
    closeAt: r?.exit?.closeAt || '15:10',
  };
}

const tickMin = (i) => DAY_T0 + i * 5;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function lastIndex(px, after) {
  for (let k = px.length - 1; k > after; k -= 1) if (px[k] > 0) return k;
  return -1;
}
function statsOf(xs) {
  const v = xs.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return { n: 0, avg: null, med: null, upRate: null };
  const mid = Math.floor(v.length / 2);
  return {
    n: v.length,
    avg: round2(v.reduce((s, x) => s + x, 0) / v.length),
    med: round2(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2),
    upRate: Math.round((v.filter((x) => x > 0).length / v.length) * 1000) / 10,
  };
}
// 수혜주 A 식: 닿은 판단에서 그 가격에 사고, 다음 판단들에서 손절·익절·정리 시각 (5분 간격, 닿으면 그 값에서 판 것으로 봄)
function simulate(px, e0, p0, R) {
  const closeMin = minutesOf(R.closeAt);
  let last = null;
  for (let k = e0 + 1; k < px.length; k += 1) {
    if (!(px[k] > 0)) continue;
    const r = pct(px[k], p0);
    last = r;
    if (r <= -R.stopLossPct) return { ret: -R.stopLossPct, why: 'stop' };
    if (r >= R.takeProfitPct) return { ret: R.takeProfitPct, why: 'take' };
    if (tickMin(k) >= closeMin) return { ret: r, why: 'close' };
  }
  return last == null ? null : { ret: last, why: 'end' };
}
function simStats(list) {
  const nets = list.map((x) => x.net);
  const half = Math.ceil(nets.length / 2);
  const avg = (a) => (a.length ? round2(a.reduce((s, x) => s + x, 0) / a.length) : null);
  return {
    n: nets.length,
    winRate: nets.length ? Math.round((nets.filter((x) => x > 0).length / nets.length) * 1000) / 10 : null,
    avgNet: avg(nets),
    firstNet: nets.length >= 2 ? avg(nets.slice(0, half)) : null,
    secondNet: nets.length >= 2 ? avg(nets.slice(half)) : null,
    sumNet: round2(nets.reduce((s, x) => s + x, 0)),
  };
}

// records: 하루 기록들 (어느 순서든) → 디지스트 0-D 숫자
export function reactionReport(records, { rules = followARules(), recent = 8 } = {}) {
  const R = rules;
  const ws = minutesOf(R.windowStart);
  const we = minutesOf(R.windowEnd);
  const samples = [];
  const leaders = [];
  let themeDays = 0;
  const days = [];
  for (const rec of [...(records || [])].filter((r) => r?.react?.th).sort((a, b) => (a.day < b.day ? -1 : 1))) {
    let any = false;
    for (const th of Object.values(rec.react.th)) {
      themeDays += 1;
      any = true;
      const i0 = th.i;
      const lp0 = th.L?.px?.[i0];
      if (lp0 > 0) {
        const L = th.L.px;
        leaders.push({ h: REACT_HORIZONS.map((h) => (L[i0 + h.ticks] > 0 ? pct(L[i0 + h.ticks], lp0) : null)), close: (() => { const k = lastIndex(L, i0); return k > 0 ? pct(L[k], lp0) : null; })() });
      }
      for (const [sym, f] of Object.entries(th.f || {})) {
        const px = f.px || [];
        const e0 = px[i0] > 0 ? i0 : px[i0 + 1] > 0 ? i0 + 1 : -1; // 그 판단에 못 받았으면 다음 판단까지만
        if (e0 < 0) continue;
        const p0 = px[e0];
        const chg0 = pct(p0, f.b);
        const kEnd = lastIndex(px, e0);
        const after = px.slice(e0 + 1).filter((x) => x > 0);
        const eligible = chg0 != null && chg0 >= R.minChangePct && chg0 <= R.maxChangePct && tickMin(e0) >= ws && tickMin(e0) <= we;
        const sim = eligible ? simulate(px, e0, p0, R) : null;
        samples.push({
          day: rec.day,
          i: e0,
          theme: th.n,
          today: th.o === 1,
          leader: th.L?.n || th.L?.s,
          lc: th.lc,
          symbol: sym,
          name: f.n,
          chg0,
          h: REACT_HORIZONS.map((h) => (px[e0 + h.ticks] > 0 ? pct(px[e0 + h.ticks], p0) : null)),
          close: kEnd > 0 ? pct(px[kEnd], p0) : null,
          maxUp: after.length ? pct(Math.max(...after), p0) : null,
          maxDown: after.length ? pct(Math.min(...after), p0) : null,
          sim: sim ? { ...sim, net: round2(sim.ret - REACT_COST_PCT) } : null,
        });
      }
    }
    if (any) days.push(rec.day);
  }
  const sims = samples.filter((s) => s.sim).map((s) => ({ ...s.sim, today: s.today }));
  return {
    v: 1,
    leaderPct: REACT_LEADER_PCT,
    costPct: REACT_COST_PCT,
    rules: R,
    days: days.length,
    firstDay: days[0] || null,
    lastDay: days.at(-1) || null,
    themeDays,
    samples: samples.length,
    horizons: REACT_HORIZONS.map((h, k) => ({ label: h.label, follower: statsOf(samples.map((s) => s.h[k])), leader: statsOf(leaders.map((l) => l.h[k])) })),
    close: { label: '장 끝(마지막 기록)', follower: statsOf(samples.map((s) => s.close)), leader: statsOf(leaders.map((l) => l.close)) },
    maxUp: statsOf(samples.map((s) => s.maxUp)),
    maxDown: statsOf(samples.map((s) => s.maxDown)),
    reachTake: samples.length ? Math.round((samples.filter((s) => s.maxUp != null && s.maxUp >= R.takeProfitPct).length / samples.length) * 1000) / 10 : null,
    sim: simStats(sims),
    simToday: simStats(sims.filter((s) => s.today)),
    simBook: simStats(sims.filter((s) => !s.today)),
    noBase: samples.filter((s) => s.chg0 == null).length,
    recent: samples
      .slice(-recent)
      .reverse()
      .map((s) => ({ day: s.day, at: hhmm(tickMin(s.i)), theme: s.theme, today: s.today, leader: s.leader, lc: s.lc, name: s.name, chg0: s.chg0, h30: s.h[1], close: s.close, sim: s.sim ? s.sim.net : null })),
  };
}
