// 매일 개선 루프의 계산 (순수 함수, 외부 의존 없음). 숫자는 여기서만 만든다.
//
//   roundTrip()        모의 매도 체결 1건 → 산 때·판 때 재료를 펼친 '거래 1번'
//   lossCauses()       손실 거래의 원인 분류
//   summarize()        직원별 성과·반복 손실 원인
//   scoreboard()       직원별 판정 성적표 (비용 뺀 거래당 평균·기간 앞·뒤 절반·손익분기 승률·판정 진행, 2026-12-24 저녁)
//   newsDelayBoard()   뉴스 속보: 첫 보도 후 몇 분 뒤 샀나별 성적
//   themeBoard()       수혜주 직원: 오늘 AI 테마로 산 거래 vs 테마 사전(지난 분석 테마)으로 산 거래 (2026-12-26 저녁)
//   strategyProposals() "그 조건이었다면 안 샀을 거래"를 지난 기록에서 빼 보는 계산 → 규칙표 한 칸 바꾸기 제안
//   researchProposals() 뉴스를 안 찾아본 후보에서 손실이 몰리면 → 조사 설정 바꾸기 제안
//   replayProposals()  장중 하루 기록(stocktrade mpc_stk_days)으로 규칙표를 바꿔 '다시 돌려 본' 숫자 → 사기·팔기 조건 한 칸 바꾸기 제안
//                      (다시 돌리는 함수는 run.js 가 stocktrade 공개 입구에서 받아 넘겨 준다 — 이 파일은 다른 모듈을 가져오지 않는다)
//   devProposals()     규칙표로는 못 고치는 반복 문제 → 개발 필요 제안
//   planCards()        위 제안을 중복·거절 기록과 비교해 오늘 낼 카드 (최대 3장)

import {
  CARD_OPEN_DAYS,
  CAUSES,
  MAX_CARDS_PER_RUN,
  MIN_TRADES_FOR_STRATEGY,
  NEWS_DELAY_BUCKETS,
  REJECT_QUIET_DAYS,
  REPEAT_MIN,
  REPEAT_SHARE,
  VERDICT_MIN_DAYS,
  VERDICT_MIN_TRADES,
  hhmm,
  kstMinutes,
} from './protocol.mjs';

const DAY = 86400_000;
const round2 = (x) => Math.round(x * 100) / 100;
const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
const winRate = (xs) => (xs.length ? round2((xs.filter((t) => t.pnl > 0).length / xs.length) * 100) : null);
const won = (x) => `${x > 0 ? '+' : ''}${Math.round(x).toLocaleString('ko-KR')}원`;
const fin = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);

// ---------------------------------------------------------------- 거래 1번

// 예전 체결(구조화 칸이 없던 때)은 why 글자에서 등락률을 찾는다: '등락률 4.2%'
const parseChange = (why) => {
  const m = /등락률 (-?[\d.]+)%/.exec(String(why || ''));
  return m ? Number(m[1]) : null;
};

export function roundTrip(t) {
  const e = t.entryContext || {};
  const entryAt = fin(t.holdMin) != null ? t.at - t.holdMin * 60_000 : null;
  return {
    id: t.id || null,
    memberId: t.memberId,
    symbol: t.symbol,
    name: t.name || t.symbol,
    at: t.at,
    entryAt,
    entryMin: entryAt != null ? kstMinutes(entryAt) : null,
    pnl: Number(t.pnl) || 0,
    pnlPct: Number(t.pnlPct) || 0,
    holdMin: fin(t.holdMin),
    reason: String(t.reason || ''),
    mood: fin(e.stockMood),
    ageMin: fin(e.stockAgeMin),
    briefId: e.briefId ?? null,
    hasContext: Boolean(t.entryContext),
    changePct: fin(e.changePct) ?? parseChange(e.why),
    inWatch: typeof e.inWatch === 'boolean' ? e.inWatch : e.why ? String(e.why).includes('AI 지켜볼 종목') : null,
    candRank: fin(e.candRank),
    rulesVersion: t.rulesVersion || 1,
    // 2026-12-24 저녁: 판정 성적표·뉴스 지연별 성적용
    source: e.source ?? null,
    setup: e.setup ?? null,
    delayMin: fin(e.news?.delayMin),
    newsStrength: fin(e.news?.strength),
    // 2026-12-26 저녁: 수혜주 테마가 어디서 왔나 (true = 테마 사전, false = 오늘 AI 분석, null = 테마 직원 아님·예전 기록)
    themeFromBook: e.theme ? Boolean(e.theme.fromBook) : null,
    costs: tripCosts(t),
  };
}

// 거래 1번의 수수료·세금 (원). 판 기록에는 판 쪽 수수료·세금만 있어서, 산 쪽 수수료는 같은 요율로 되돌려 계산한다.
// (모의 체결의 호가 차이 ±0.1% 는 체결 가격에 이미 들어 있어 손익에는 빠져 있고, 여기 '비용'에는 안 넣는다)
function tripCosts(t) {
  const amount = fin(t.amount);
  const fee = fin(t.fee) ?? 0;
  const tax = fin(t.tax) ?? 0;
  const pnl = fin(t.pnl);
  if (amount == null || amount <= 0 || pnl == null) return null;
  const basis = amount - fee - tax - pnl; // 산 금액 + 산 수수료
  const r = fee / amount;
  const buyFee = basis > 0 ? basis - basis / (1 + r) : 0;
  return Math.round(fee + tax + buyFee);
}

export const tripsOf = (trades) => trades.filter((t) => t.side === 'sell' && t.mode !== 'live').map(roundTrip);

// ---------------------------------------------------------------- 손실 원인

export function lossCauses(trip, rules) {
  if (!(trip.pnl < 0)) return [];
  const out = [];
  if (trip.mood != null && trip.mood < 50) out.push('weak_mood');
  if (trip.ageMin != null && trip.ageMin > 60) out.push('stale_data');
  const f = rules?.filters;
  if (f && trip.changePct != null && f.maxChangePct > f.minChangePct && trip.changePct >= f.maxChangePct - (f.maxChangePct - f.minChangePct) / 3) out.push('chase');
  if (trip.hasContext && !trip.briefId) out.push('no_brief');
  const r = trip.reason;
  if (r.startsWith('손절')) out.push(trip.holdMin != null && trip.holdMin <= 30 ? 'fast_stop' : 'stop');
  else if (r.startsWith('단타 정리') || r.startsWith('최대 보유')) out.push('time_exit');
  else if (r.startsWith('최고가')) out.push('trailing');
  if (trip.pnlPct > -0.6) out.push('costs');
  return out;
}

// ---------------------------------------------------------------- 직원별 요약

export function summarize(trips, member) {
  const losses = trips.filter((t) => t.pnl < 0);
  const tally = new Map();
  for (const t of losses) {
    for (const k of lossCauses(t, member.rules)) {
      const c = tally.get(k) || { key: k, label: CAUSES[k].label, hint: CAUSES[k].hint, count: 0, pnl: 0 };
      c.count += 1;
      c.pnl += t.pnl;
      tally.set(k, c);
    }
  }
  const causes = [...tally.values()]
    .map((c) => ({ ...c, pnl: Math.round(c.pnl), share: losses.length ? round2(c.count / losses.length) : 0 }))
    .sort((a, b) => b.count - a.count || a.pnl - b.pnl);
  const sorted = [...trips].sort((a, b) => a.pnl - b.pnl);
  const brief = (t) => t && { name: t.name, pnl: Math.round(t.pnl), pnlPct: t.pnlPct, reason: t.reason };
  return {
    memberId: member.id,
    name: member.name,
    active: member.active,
    rulesVersion: member.rulesVersion,
    trades: trips.length,
    wins: trips.filter((t) => t.pnl > 0).length,
    losses: losses.length,
    winRate: winRate(trips),
    pnl: Math.round(sum(trips, (t) => t.pnl)),
    avgPnlPct: trips.length ? round2(sum(trips, (t) => t.pnlPct) / trips.length) : null,
    causes,
    repeated: causes.filter((c) => c.count >= REPEAT_MIN && c.share >= REPEAT_SHARE).map((c) => c.key),
    worst: brief(sorted[0]?.pnl < 0 ? sorted[0] : null),
    best: brief(sorted.at(-1)?.pnl > 0 ? sorted.at(-1) : null),
  };
}

// ---------------------------------------------------------------- 판정 성적표 (2026-12-24 저녁, DIRECTIVE §3-4·§4·§6)

// 거래 목록 → 비용 뺀 숫자 묶음. pnlPct·pnl 은 모의 체결가(호가 차이 ±0.1%)·수수료·세금을 이미 뺀 값.
// 앞·뒤 절반은 첫 거래~끝 거래(산 시각)의 가운데 시각으로 나눈다 (worker/src/backtest.js summarizeTrades 와 같은 방법).
export function tradeStats(trips) {
  const list = [...trips].sort((a, b) => (a.entryAt ?? a.at) - (b.entryAt ?? b.at));
  const n = list.length;
  const mean = (xs) => (xs.length ? round2(sum(xs, (t) => t.pnlPct) / xs.length) : null);
  const t0 = list[0] ? list[0].entryAt ?? list[0].at : 0;
  const t1 = list.at(-1) ? list.at(-1).entryAt ?? list.at(-1).at : 0;
  const mid = t0 + (t1 - t0) / 2;
  const first = n >= 2 ? list.filter((t) => (t.entryAt ?? t.at) < mid) : [];
  const second = n >= 2 ? list.filter((t) => (t.entryAt ?? t.at) >= mid) : [];
  const wins = list.filter((t) => t.pnl > 0);
  const losses = list.filter((t) => t.pnl <= 0);
  const avgWin = mean(wins);
  const avgLoss = mean(losses);
  const costs = list.filter((t) => t.costs != null);
  return {
    n,
    winRate: winRate(list),
    avgPct: mean(list),
    avgWon: n ? Math.round(sum(list, (t) => t.pnl) / n) : null,
    pnl: Math.round(sum(list, (t) => t.pnl)),
    firstPct: mean(first),
    secondPct: mean(second),
    firstN: first.length,
    secondN: second.length,
    costs: costs.length ? Math.round(sum(costs, (t) => t.costs)) : null,
    // 손익분기 승률: 이긴 거래 평균 W%, 진 거래 평균 L% 일 때 W·p = |L|·(1−p) 가 되는 p
    breakevenWin: avgWin != null && avgLoss != null && avgWin > 0 && avgWin - avgLoss > 0 ? round2((-avgLoss / (avgWin - avgLoss)) * 100) : null,
    firstAt: n ? t0 : null,
    lastAt: n ? t1 : null,
  };
}

// 판정 상태: 거래 20번 또는 첫 거래 뒤 2주 중 먼저 → '판정'. 그 전엔 '판정 전'.
// 판정 = 실전 후보 기준(비용 뺀 평균·앞 절반·뒤 절반 모두 > 0) 통과 / 탈락. 거래 20번 미만이면 통과여도 '실전 후보'는 아님.
export function verdictOf(s, now) {
  const days = s.firstAt != null ? Math.floor((now - s.firstAt) / DAY) : 0;
  const ready = s.n >= VERDICT_MIN_TRADES || (s.n > 0 && days >= VERDICT_MIN_DAYS);
  const plus = s.avgPct > 0 && s.firstPct > 0 && s.secondPct > 0;
  if (!s.n) return { state: 'none', label: '거래 없음', days };
  if (!ready) return { state: 'pending', label: `판정 전 (거래 ${s.n}/${VERDICT_MIN_TRADES} · ${days}/${VERDICT_MIN_DAYS}일)`, days };
  if (plus && s.n >= VERDICT_MIN_TRADES) return { state: 'pass', label: '통과 — 실전 후보 기준 충족 (사장님 승인 필요)', days };
  if (plus) return { state: 'plus', label: `플러스지만 거래 ${s.n}번 (${VERDICT_MIN_TRADES}번 필요)`, days };
  return { state: 'fail', label: '탈락 — 비용 뺀 평균 또는 앞·뒤 절반이 0 이하', days };
}

// 직원별 판정 성적표 (지난 14일 원자료 전부). 거래 없는 켜진 직원도 줄을 만든다 (거래 0 이 보이게).
export function scoreboard(trips, members, now) {
  const rows = [];
  for (const m of members) {
    const mine = trips.filter((t) => t.memberId === m.id);
    if (!mine.length && !m.active) continue;
    const s = tradeStats(mine);
    rows.push({ memberId: m.id, name: m.name, active: Boolean(m.active), source: m.rules?.universe?.source || null, ...s, verdict: verdictOf(s, now) });
  }
  return rows.sort((a, b) => b.n - a.n || (b.avgPct ?? -99) - (a.avgPct ?? -99));
}

// 쌍둥이 vs 원본 (2026-12-28): 쌍둥이(분위기 무시·넓은 손절·VWAP 자리 확인)는 원본과 한 가지만 다르다.
// 원본은 쌍둥이보다 먼저 켜져서 14일 성적을 그대로 비교하면 기간이 달라 불공평 → 쌍둥이가 생긴 뒤에 산 거래만 둘 다 센다.
// diffPct = 쌍둥이 거래당 평균 − 원본 거래당 평균 (같은 기간, 비용 뺀 값). 둘 다 거래가 있어야 계산.
export function twinBoard(trips, members) {
  const pick = (s) => ({ n: s.n, winRate: s.winRate, avgPct: s.avgPct, pnl: s.pnl, firstPct: s.firstPct, secondPct: s.secondPct });
  const rows = [];
  for (const m of members) {
    if (!m.twinOf) continue;
    const src = members.find((x) => x.id === m.twinOf);
    if (!src) continue;
    const mine = trips.filter((t) => t.memberId === m.id);
    if (!mine.length && !m.active) continue;
    const since = Number.isFinite(m.createdAt) ? m.createdAt : null;
    const after = (t) => since == null || (t.entryAt ?? t.at) >= since;
    const tw = tradeStats(mine.filter(after));
    const og = tradeStats(trips.filter((t) => t.memberId === src.id && after(t)));
    const setup = m.rules?.entry?.setup || null;
    const kind = setup === 'vwap' ? 'vwap' : m.rules?.filters?.stockMoodMin == null && src.rules?.filters?.stockMoodMin != null ? 'nomood' : m.rules?.exit?.stopLossPct !== src.rules?.exit?.stopLossPct ? 'wide' : 'other';
    rows.push({
      memberId: m.id,
      name: m.name,
      sourceId: src.id,
      sourceName: src.name,
      kind,
      since,
      twin: pick(tw),
      source: pick(og),
      diffPct: tw.n && og.n ? round2(tw.avgPct - og.avgPct) : null,
    });
  }
  return { rows: rows.sort((a, b) => (b.twin.n + b.source.n) - (a.twin.n + a.source.n)) };
}

// 뉴스 속보: 첫 보도 후 몇 분 뒤 샀나별 성적 (산 기록에 news.delayMin 이 있는 거래만, 직원 합계 + 직원별)
export function newsDelayBoard(trips, members) {
  const news = trips.filter((t) => t.delayMin != null);
  const bucketOf = (d) => NEWS_DELAY_BUCKETS.find((b) => d >= b.from && d < b.to) || NEWS_DELAY_BUCKETS.at(-1);
  const rowsOf = (list) =>
    NEWS_DELAY_BUCKETS.map((b) => {
      const s = tradeStats(list.filter((t) => bucketOf(t.delayMin).key === b.key));
      return { key: b.key, label: b.label, n: s.n, winRate: s.winRate, avgPct: s.avgPct, avgWon: s.avgWon, pnl: s.pnl };
    });
  const byMember = [...new Set(news.map((t) => t.memberId))].map((id) => ({
    memberId: id,
    name: members.find((m) => m.id === id)?.name || id,
    rows: rowsOf(news.filter((t) => t.memberId === id)),
  }));
  return { trades: news.length, all: rowsOf(news), byMember };
}

// 수혜주(theme_followers) 직원: 직원별 전체 + 테마가 어디서 왔나(오늘 AI 분석 / 테마 사전)로 나눈 성적.
// 테마 사전 직원의 '사전' 칸이 '오늘' 칸보다 나쁘면 지난 테마를 넓힌 게 손해, 비슷하거나 나으면 기회를 늘린 것.
export function themeBoard(trips, members) {
  const pick = (s) => ({ n: s.n, winRate: s.winRate, avgPct: s.avgPct, avgWon: s.avgWon, pnl: s.pnl, firstPct: s.firstPct, secondPct: s.secondPct });
  const rows = [];
  for (const m of members) {
    if (m.rules?.universe?.source !== 'theme_followers') continue;
    const mine = trips.filter((t) => t.memberId === m.id);
    if (!mine.length && !m.active) continue;
    const book = Boolean(m.rules.universe.themeBookDays);
    rows.push({
      memberId: m.id,
      name: m.name,
      book,
      all: pick(tradeStats(mine)),
      today: book ? pick(tradeStats(mine.filter((t) => t.themeFromBook === false))) : null,
      fromBook: book ? pick(tradeStats(mine.filter((t) => t.themeFromBook === true))) : null,
    });
  }
  return { rows };
}

// ---------------------------------------------------------------- 전략 수정 제안 (규칙표 한 칸)

// 규칙표에서 '사기 전에 거르는' 칸만 바꿔 본다. 팔 조건(목표·손절·보유일)은 그때 가격 흐름이 없어 지금은 계산 못 한다 → 백테스트(단계 4).
const TWEAKS = [
  {
    path: 'filters.stockMoodMin',
    label: '주식 분위기 점수 최소',
    field: 'mood',
    dir: 'min',
    tries: (cur) => [50, 55, 60, 65, 70].filter((t) => cur == null || t > cur),
    show: (v) => (v == null ? '안 봄' : `${v}점`),
    why: (t) => `분위기 점수 ${t}점 미만일 때 산 거래`,
  },
  {
    path: 'filters.maxChangePct',
    label: '등락률 최대',
    field: 'changePct',
    dir: 'max',
    tries: (cur, r) => [1, 2, 3, 5].map((d) => cur - d).filter((t) => t > r.filters.minChangePct),
    show: (v) => `${v}%`,
    why: (t) => `등락률 ${t}% 보다 많이 오른 뒤 산 거래`,
  },
  {
    path: 'filters.minChangePct',
    label: '등락률 최소',
    field: 'changePct',
    dir: 'min',
    tries: (cur, r) => [1, 2, 3].map((d) => cur + d).filter((t) => t < r.filters.maxChangePct),
    show: (v) => `${v}%`,
    why: (t) => `등락률 ${t}% 보다 덜 오른 때 산 거래`,
  },
  {
    path: 'filters.maxDataAgeMin',
    label: '시장 현황판 자료 나이 최대',
    field: 'ageMin',
    dir: 'max',
    tries: (cur) => [60, 45, 30].filter((t) => t < cur),
    show: (v) => `${v}분`,
    why: (t) => `시장 현황판 자료가 ${t}분보다 오래됐을 때 산 거래`,
  },
  {
    path: 'entry.windowEnd',
    label: '새로 사기 끝 시각',
    field: 'entryMin',
    dir: 'max',
    tries: (cur, r) => {
      const c = toMin(cur);
      const start = toMin(r.entry.windowStart);
      return [60, 120, 180].map((d) => Math.floor((c - d) / 30) * 30).filter((t) => t >= start + 30);
    },
    toRule: (t) => hhmm(t),
    show: (v) => (typeof v === 'number' ? hhmm(v) : v),
    why: (t) => `${hhmm(t)} 뒤에 산 거래`,
  },
  {
    path: 'filters.requireAiWatch',
    label: 'AI "지켜볼 종목"만 사기',
    field: 'inWatch',
    dir: 'bool',
    tries: (cur) => (cur ? [] : [true]),
    show: (v) => (v ? '예' : '아니요'),
    why: () => 'AI "지켜볼 종목"이 아닌데 산 거래',
  },
];

function toMin(s) {
  const m = /^(\d\d):(\d\d)$/.exec(String(s || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
export function setPath(obj, path, value) {
  const out = JSON.parse(JSON.stringify(obj));
  const keys = path.split('.');
  let o = out;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys.at(-1)] = value;
  return out;
}

const fails = (tw, v, t) => (tw.dir === 'min' ? v < t : tw.dir === 'max' ? v > t : v === false);

// 지난 거래(trips)에 '이 조건이었다면'을 대 본다. 조건을 모르는 거래(예전 기록)는 남긴다.
export function counterfactual(trips, tw, t) {
  const known = trips.filter((x) => x[tw.field] != null);
  const removed = known.filter((x) => fails(tw, x[tw.field], t));
  const kept = trips.filter((x) => !removed.includes(x));
  return {
    known: known.length,
    removed: removed.length,
    removedPnl: Math.round(sum(removed, (x) => x.pnl)),
    removedWinRate: winRate(removed),
    kept: kept.length,
    keptPnl: Math.round(sum(kept, (x) => x.pnl)),
    keptWinRate: winRate(kept),
    totalPnl: Math.round(sum(trips, (x) => x.pnl)),
    totalWinRate: winRate(trips),
  };
}

export function strategyProposals(trips, member, { minTrades = MIN_TRADES_FOR_STRATEGY, days = 14 } = {}) {
  if (!member.rulesOk || trips.length < minTrades) return [];
  const r = member.rules;
  let best = null;
  for (const tw of TWEAKS) {
    const cur = getPath(r, tw.path);
    for (const t of tw.tries(cur, r)) {
      const n = counterfactual(trips, tw, t);
      if (n.known < trips.length * 0.7) continue; // 재료가 남아 있는 거래가 70%는 돼야
      if (n.removed < 3 || n.removedPnl >= 0) continue; // 빠질 거래가 3번 이상이고 합쳐서 손실이어야
      if (n.kept < Math.max(5, trips.length * 0.4)) continue; // 거래를 너무 많이 없애는 조건은 안 낸다
      if (n.removedWinRate >= n.totalWinRate) continue; // 빠질 거래가 평균보다 못해야
      const gain = -n.removedPnl;
      if (!best || gain > best.gain) best = { tw, cur, t, n, gain };
    }
  }
  if (!best) return [];
  const { tw, cur, t, n, gain } = best;
  const ruleValue = tw.toRule ? tw.toRule(t) : t;
  return [
    {
      kind: 'strategy',
      key: `strategy:${member.id}:${tw.path}`,
      value: ruleValue,
      memberId: member.id,
      memberName: member.name,
      baseVersion: member.rulesVersion,
      title: `${member.name}: ${tw.label} ${tw.show(cur)} → ${tw.show(ruleValue)}`,
      problem: `지난 ${days}일 모의 거래 ${trips.length}번 중 ${tw.why(t)} ${n.removed}번이 합쳐서 ${won(n.removedPnl)} (승률 ${n.removedWinRate}%). 나머지 거래 승률은 ${n.keptWinRate}%.`,
      change: [{ path: tw.path, label: tw.label, from: tw.show(cur), to: tw.show(ruleValue) }],
      patch: [{ path: tw.path, value: ruleValue }],
      effect: [
        `지난 기록에 대 보면: 거래 ${trips.length}번 → ${n.kept}번, 손익 ${won(n.totalPnl)} → ${won(n.keptPnl)} (${won(gain)}), 승률 ${n.totalWinRate}% → ${n.keptWinRate}%.`,
        '안 산 자리에 다른 종목을 샀을 수도 있어서 실제 효과는 다를 수 있어요. 모의매매에만 적용돼요.',
      ],
      numbers: { ...n, gain },
    },
  ];
}

// ---------------------------------------------------------------- 다시 돌려 보기 제안 (장중 하루 기록)

const half = (x) => Math.round(x * 2) / 2;
const uniq = (xs) => [...new Set(xs.map((x) => JSON.stringify(x)))].map((x) => JSON.parse(x));
// 사기 조건은 양쪽(좁히기·넓히기), 팔 조건(목표·손절·트레일링)도 바꿔 본다 — 놓친 기회는 넓히는 쪽에서 잡힌다
// 청산 계획(주식 규칙표 exit.stopRule·targetR)을 쓰는 직원은 같은 칸의 뜻이 달라서 when 으로 고른다
const rangeStop = (r) => ['or_mid', 'or_low'].includes(r.exit?.stopRule);
const REPLAY_TWEAKS = [
  {
    path: 'filters.stockMoodMin',
    label: '주식 분위기 점수 최소',
    tries: (c) => (c == null ? [45, 50, 55] : [c - 10, c - 5, c + 5, c + 10].filter((t) => t >= 0 && t <= 100)),
    show: (v) => (v == null ? '안 봄' : `${v}점`),
  },
  { path: 'filters.minChangePct', label: '등락률 최소', tries: (c, r) => [c - 2, c - 1, c + 1, c + 2].filter((t) => t >= -30 && t < r.filters.maxChangePct), show: (v) => `${v}%` },
  { path: 'filters.maxChangePct', label: '등락률 최대', tries: (c, r) => [c - 5, c - 2, c + 2, c + 5].filter((t) => t <= 30 && t > r.filters.minChangePct), show: (v) => `${v}%` },
  {
    path: 'entry.windowEnd',
    label: '새로 사기 끝 시각',
    tries: (c, r) => [-60, 60].map((d) => toMin(c) + d).filter((t) => t >= toMin(r.entry.windowStart) + 30 && t <= 15 * 60 + 10).map(hhmm),
    show: (v) => v,
  },
  // 하루 횟수: 0 = 제한 없음 (사장님 결정 12/24) → 제한을 다시 거는 제안은 안 함
  { path: 'entry.maxNewPerDay', label: '하루 새로 사는 최대 횟수', tries: (c) => (c ? [c - 1, c + 1].filter((t) => t >= 1 && t <= 20) : []), show: (v) => `${v}번` },
  { path: 'exit.takeProfitPct', label: '목표 이익', when: (r) => !r.exit?.targetR, tries: (c) => [0.75, 1.25, 1.5].map((k) => half(c * k)).filter((t) => t >= 0.5 && t <= 50 && t !== c), show: (v) => `${v}%` },
  { path: 'exit.targetR', label: '목표 (위험의 몇 배)', when: (r) => Boolean(r.exit?.targetR), tries: (c) => [0.5, 0.75, 1.5].map((k) => half(c * k)).filter((t) => t >= 0.5 && t <= 10 && t !== c), show: (v) => `${v}배` },
  { path: 'exit.stopLossPct', label: '손절', when: (r) => !rangeStop(r), tries: (c) => [0.75, 1.25, 1.5].map((k) => half(c * k)).filter((t) => t >= 0.5 && t <= 30 && t !== c), show: (v) => `${v}%` },
  { path: 'exit.stopLossPct', label: '범위 손절 최대 폭 (이보다 멀면 안 삼)', when: rangeStop, tries: (c) => [0.75, 1.25, 1.5].map((k) => half(c * k)).filter((t) => t >= 0.5 && t <= 30 && t !== c), show: (v) => `${v}%` },
  {
    path: 'exit.trailingStopPct',
    label: '최고가 대비 하락 정리',
    tries: (c) => (c > 0 ? [0, c - 1, c + 1] : [1.5, 3]).filter((t) => t >= 0 && t <= 30),
    show: (v) => (v ? `${v}%` : '안 씀'),
  },
];
export const REPLAY_MIN_GAIN = 20_000; // 이보다 적게 좋아지면 카드를 내지 않는다 (우연)

// records: 장중 하루 기록들, tools: { replay(rules, records), validate(rules) → {ok, rules}, fidelity?(memberId, version, rules, records), minDays }
export function replayProposals(records, member, tools) {
  const { replay, validate, fidelity, minDays = 5 } = tools || {};
  const recs = (records || []).filter((r) => r?.tk?.length);
  if (!replay || !validate || !member.rulesOk || recs.length < minDays) return [];
  const r0 = member.rules;
  const base = replay(r0, recs);
  const daysList = base.days;
  let best = null;
  for (const tw of REPLAY_TWEAKS) {
    if (tw.when && !tw.when(r0)) continue;
    const cur = getPath(r0, tw.path);
    for (const t of uniq(tw.tries(cur, r0))) {
      const v = validate(setPath(r0, tw.path, t));
      if (!v.ok) continue;
      const r = replay(v.rules, recs);
      const gain = r.pnl - base.pnl;
      let better = 0;
      let worse = 0;
      for (const d of daysList) {
        const diff = (r.dayPnl[d] || 0) - (base.dayPnl[d] || 0);
        if (diff > 0) better += 1;
        else if (diff < 0) worse += 1;
      }
      if (gain < REPLAY_MIN_GAIN || better < 2 || better <= worse) continue;
      if (r.trades < Math.max(3, base.trades * 0.4)) continue; // 거래를 거의 없애서 좋아지는 건 안 낸다
      if (!best || gain > best.gain) best = { tw, cur, t, r, gain, better, worse };
    }
  }
  if (!best) return [];
  const { tw, cur, t, r, gain, better, worse } = best;
  const fid = fidelity ? fidelity(member.id, member.rulesVersion, r0, recs) : null;
  const n = daysList.length;
  return [
    {
      kind: 'strategy',
      key: `strategy:${member.id}:${tw.path}`,
      value: t,
      memberId: member.id,
      memberName: member.name,
      baseVersion: member.rulesVersion,
      title: `${member.name}: ${tw.label} ${tw.show(cur)} → ${tw.show(t)}`,
      problem: `장중 기록이 있는 ${n}일을 지금 규칙표로 다시 돌려 보면 거래 ${base.trades}번, ${won(base.pnl)} (승률 ${base.winRate ?? '-'}%). ${tw.label}만 ${tw.show(t)} 로 바꾸면 거래 ${r.trades}번, ${won(r.pnl)} (승률 ${r.winRate ?? '-'}%).`,
      change: [{ path: tw.path, label: tw.label, from: tw.show(cur), to: tw.show(t) }],
      patch: [{ path: tw.path, value: t }],
      effect: [
        `다시 돌려 보기: 손익 ${won(gain)} · ${n}일 중 좋아진 날 ${better}일, 나빠진 날 ${worse}일.`,
        fid ? `다시 돌려 보기가 실제 모의매매와 맞은 정도: 산 종목 ${fid.pct}% 일치 (같은 버전이던 ${fid.days}일).` : '실제 모의매매와 맞춰 볼 같은 버전 기록이 아직 없어요.',
        '5분 간격 가격으로 계산해서 그 사이 움직임은 몰라요. 짧은 기간에 맞춘 숫자라 앞으로도 같다는 보장은 없어요. 모의매매에만 적용돼요.',
      ],
      numbers: { gain, days: n, better, worse, base: { trades: base.trades, pnl: base.pnl, winRate: base.winRate }, after: { trades: r.trades, pnl: r.pnl, winRate: r.winRate }, fidelity: fid, source: 'replay' },
    },
  ];
}

// ---------------------------------------------------------------- 시장조사 수정 제안

// 시장 현황판은 후보 위에서부터 stock.moverNews 개만 뉴스를 찾아본다. 그보다 아래 순위 후보를 사서 잃는 일이 몰리면 늘리자고 한다.
export function researchProposals(trips, settings, { days = 14 } = {}) {
  const cur = settings?.stock?.moverNews;
  if (!Number.isFinite(cur) || cur >= 12) return [];
  const ranked = trips.filter((t) => t.candRank != null);
  const blind = ranked.filter((t) => t.candRank > cur);
  const seen = ranked.filter((t) => t.candRank <= cur);
  const blindPnl = Math.round(sum(blind, (t) => t.pnl));
  if (blind.length < 3 || blindPnl >= 0) return [];
  if (seen.length && winRate(blind) >= winRate(seen)) return [];
  const to = Math.min(12, Math.max(...blind.map((t) => t.candRank)));
  return [
    {
      kind: 'research',
      key: 'research:stock.moverNews',
      value: to,
      title: `시장조사: 뉴스를 찾아보는 후보 수 ${cur} → ${to}개`,
      problem: `지난 ${days}일, 뉴스를 안 찾아본 후보(${cur + 1}위 아래)를 산 거래 ${blind.length}번이 합쳐서 ${won(blindPnl)} (승률 ${winRate(blind)}%). 뉴스를 찾아본 후보는 ${seen.length}번, 승률 ${winRate(seen) ?? '-'}%.`,
      change: [{ path: 'stock.moverNews', label: '뉴스를 찾아볼 후보 수', from: `${cur}개`, to: `${to}개` }],
      patch: [{ path: 'stock.moverNews', value: to }],
      effect: [
        `갱신 1번에 네이버 뉴스 검색이 ${to - cur}번 늘어요 (무료 한도 안). AI 분석이 이 종목들의 소식도 보고 "피할 종목"을 고를 수 있게 돼요.`,
        '손익이 얼마나 좋아질지는 지금 계산할 수 없어요 (뉴스를 봤다면 무엇을 골랐을지 모름).',
      ],
      numbers: { blind: blind.length, blindPnl, blindWinRate: winRate(blind), seen: seen.length, seenWinRate: winRate(seen) },
    },
  ];
}

// ---------------------------------------------------------------- 개발 필요 제안 (규칙표로는 못 고치는 것)

const QUOTE_GAP = /전일 종가를 몰라|현재가 없음/;

// opts.replayDays: 장중 기록이 있는 날 수. 다시 돌려 보기가 되면(≥ minDays) 팔 조건도 계산할 수 있어 '팔 조건 비교' 개발 카드는 내지 않는다.
export function devProposals(summaries, dayStatsList = [], { replayDays = 0, minDays = 5 } = {}) {
  const out = [];
  const repeatedIn = (key) => summaries.filter((s) => s.repeated.includes(key));
  const causeTotal = (key) => summaries.reduce((a, s) => {
    const c = s.causes.find((x) => x.key === key);
    return c ? { count: a.count + c.count, pnl: a.pnl + c.pnl } : a;
  }, { count: 0, pnl: 0 });

  const fast = repeatedIn('fast_stop');
  if (fast.length) {
    const t = causeTotal('fast_stop');
    out.push({
      kind: 'dev',
      key: 'dev:intraday-entry',
      title: '개발: 사기 전에 분봉으로 자리 확인 (사자마자 손절 반복)',
      problem: `${fast.map((s) => s.name).join(', ')} — 산 뒤 30분 안에 손절된 거래 ${t.count}번, ${won(t.pnl)}. 지금 프로그램은 분봉 지표를 못 봐서 막 꺾이는 자리에서도 사요.`,
      change: [{ label: '만들 것', to: '토스 분봉으로 5분 이동평균·거래량을 계산해 "꺾이는 중"이면 안 사는 규칙표 칸 (protocol.mjs 칸·검사·설명 같이)' }],
      effect: ['승인하면 다음 06:00 개발 세션이 만들어요. 규칙표에 칸이 생긴 뒤 켤지는 직원별로 사장님이 정해요.'],
      numbers: t,
    });
  }
  const stale = causeTotal('stale_data');
  if (stale.count >= REPEAT_MIN && repeatedIn('stale_data').length) {
    out.push({
      kind: 'dev',
      key: 'dev:faster-stock-collect',
      title: '개발: 장중 주식 시장조사를 더 자주 (오래된 자료로 매수 반복)',
      problem: `시장 현황판 자료가 60분보다 오래됐을 때 산 손실 거래 ${stale.count}번, ${won(stale.pnl)}. 수집기는 장중 매시 1번만 모아요.`,
      change: [{ label: '만들 것', to: '수집기 장중 주식 갱신을 30분마다로 (읽기·쓰기·네이버 검색 수 확인), 또는 매매 프로그램이 후보 현재가를 직접 다시 확인' }],
      effect: ['승인하면 다음 06:00 개발 세션이 만들어요. DB 쓰기는 하루 수십 번 늘어요 (무료 한도 안).'],
      numbers: stale,
    });
  }
  const exits = ['time_exit', 'stop', 'trailing'].map(causeTotal);
  const exitCount = exits.reduce((s, c) => s + c.count, 0);
  const losses = summaries.reduce((s, x) => s + x.losses, 0);
  if (exitCount >= 6 && losses && exitCount / losses >= 0.6 && replayDays < minDays) {
    out.push({
      kind: 'dev',
      key: 'dev:exit-backtest',
      title: '개발: 팔 조건 비교 (분봉 기록 + 백테스트)',
      problem: `손실 ${losses}번 중 ${exitCount}번이 팔 조건(손절·시간 정리·최고가 대비)에서 났어요. 목표·손절·보유일을 바꾸면 어떻게 될지는 아직 계산할 수 없어요 (장중 기록이 ${replayDays}일뿐, ${minDays}일 필요).`,
      change: [{ label: '만들 것', to: '장중 하루 기록(5분 가격)은 이미 쌓는 중 — 기록이 5일 모이면 팔 조건 카드가 자동으로 나와요. 그 전에 더 필요한 것(분봉 해상도 등)' }],
      effect: ['장중 기록이 5일 모이면 이 카드 대신 팔 조건(목표·손절·트레일링) 바꾸기 카드가 숫자와 함께 나와요.'],
      numbers: { exitCount, losses },
    });
  }
  // 시세를 못 받아 판단을 못 한 일이 잦으면 (장부의 하루 못 산 이유)
  let gaps = 0;
  let skips = 0;
  for (const d of dayStatsList) {
    for (const [k, n] of Object.entries(d?.skipped || {})) {
      skips += n;
      if (QUOTE_GAP.test(k)) gaps += n;
    }
  }
  if (gaps >= 10 && gaps / Math.max(1, skips) >= 0.2) {
    out.push({
      kind: 'dev',
      key: 'dev:quote-gaps',
      title: '개발: 현재가·전일 종가를 못 받는 일이 잦음',
      problem: `마지막 장 운영일 판단에서 "현재가 없음/전일 종가를 몰라" 로 못 산 일이 ${gaps}번 (못 산 이유의 ${Math.round((gaps / skips) * 100)}%).`,
      change: [{ label: '만들 것', to: '토스 시세 응답을 확인해 빠진 종목을 다시 묻거나 다른 칸(일봉·현황판)으로 채우기' }],
      effect: ['승인하면 다음 06:00 개발 세션이 노트북 오류 기록과 같이 보고 고쳐요.'],
      numbers: { gaps, skips },
    });
  }
  return out;
}

// ---------------------------------------------------------------- 오늘 낼 카드 고르기

// existing: 최근 카드들 { id, key, value, status, createdAt, decidedAt }
export function planCards(proposals, existing, nowMs, max = MAX_CARDS_PER_RUN) {
  const expire = existing.filter((c) => c.status === 'open' && nowMs - c.createdAt > CARD_OPEN_DAYS * DAY).map((c) => c.id);
  const live = existing.filter((c) => !expire.includes(c.id));
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const blocked = (p) =>
    live.some(
      (c) =>
        (c.status === 'open' && (c.key === p.key || (p.kind === 'strategy' && c.kind === 'strategy' && c.memberId === p.memberId))) ||
        (c.status === 'rejected' && c.key === p.key && same(c.value, p.value) && nowMs - (c.decidedAt || c.createdAt) < REJECT_QUIET_DAYS * DAY) ||
        (c.kind === 'dev' && c.key === p.key && c.status === 'approved') ||
        (c.kind === 'dev' && c.key === p.key && c.status === 'rejected' && nowMs - (c.decidedAt || c.createdAt) < REJECT_QUIET_DAYS * DAY),
    );
  const order = { strategy: 0, dev: 1, research: 2 };
  const sorted = [...proposals].sort((a, b) => order[a.kind] - order[b.kind] || (b.numbers?.gain || 0) - (a.numbers?.gain || 0));
  const openNow = live.filter((c) => c.status === 'open').length;
  const room = Math.max(0, Math.min(max, max * 2 - openNow)); // 열린 카드가 쌓이면 덜 낸다
  return { cards: sorted.filter((p) => !blocked(p)).slice(0, room), expire };
}
