// 매일 개선 루프의 계산 (순수 함수, 외부 의존 없음). 숫자는 여기서만 만든다.
//
//   roundTrip()        모의 매도 체결 1건 → 산 때·판 때 재료를 펼친 '거래 1번'
//   lossCauses()       손실 거래의 원인 분류
//   summarize()        직원별 성과·반복 손실 원인
//   strategyProposals() "그 조건이었다면 안 샀을 거래"를 지난 기록에서 빼 보는 계산 → 규칙표 한 칸 바꾸기 제안
//   researchProposals() 뉴스를 안 찾아본 후보에서 손실이 몰리면 → 조사 설정 바꾸기 제안
//   devProposals()     규칙표로는 못 고치는 반복 문제 → 개발 필요 제안
//   planCards()        위 제안을 중복·거절 기록과 비교해 오늘 낼 카드 (최대 3장)

import {
  CARD_OPEN_DAYS,
  CAUSES,
  MAX_CARDS_PER_RUN,
  MIN_TRADES_FOR_STRATEGY,
  REJECT_QUIET_DAYS,
  REPEAT_MIN,
  REPEAT_SHARE,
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
  };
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

export function devProposals(summaries, dayStatsList = []) {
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
  if (exitCount >= 6 && losses && exitCount / losses >= 0.6) {
    out.push({
      kind: 'dev',
      key: 'dev:exit-backtest',
      title: '개발: 팔 조건 비교 (분봉 기록 + 백테스트)',
      problem: `손실 ${losses}번 중 ${exitCount}번이 팔 조건(손절·시간 정리·최고가 대비)에서 났어요. 목표·손절·보유일을 바꾸면 어떻게 될지는 지금 계산할 수 없어요 (산 뒤 가격 흐름을 저장하지 않음).`,
      change: [{ label: '만들 것', to: '보유 종목의 5분 가격 기록 저장 → 팔 조건을 바꿔 다시 계산 (TRADING_PLAN 단계 4 를 주식 먼저)' }],
      effect: ['승인하면 다음 06:00 개발 세션이 만들어요. 그 뒤에는 팔 조건 제안 카드도 숫자와 함께 나와요.'],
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
