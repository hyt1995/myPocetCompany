// 하루 개선 분석의 계산 부분 (순수 함수, Firestore 없음). 2026-12-18 까지 사이트 server/run.js 의 runDaily 안에 있던 것을 그대로 옮겼다.
// 노트북 mpc-improve(improve/agent)가 노트북 파일의 원자료로 부른다. 숫자 계산 자체는 analyze.mjs·stocktrade replay.mjs 그대로.
//
// planDaily({ review, settings, existing, now, tools }) → { cards, expire, record }
//   review   { members(reviewMembers 모양), trades(모의 체결, 최신 먼저), days(장중 하루 기록) }
//   settings 시장 현황판 조사 설정 (settingsOf(...).settings)
//   existing 최근 카드 (중복·거절 기록 비교용)
//   tools    { replay, validate, describe, fidelity, missed, reaction, minDays } — stocktrade 공개 입구에서 받아 넘긴다 (이 파일은 다른 모듈을 가져오지 않는다)

import { devProposals, newsDelayBoard, planCards, themeBoard, twinBoard, replayProposals, researchProposals, scoreboard, setPath, strategyProposals, summarize, tripsOf } from './analyze.mjs';
import { LOOKBACK_DAYS, STRATEGY_LOOKBACK_DAYS, kstDate } from './protocol.mjs';

const DAY = 86400_000;

// 전략 제안의 새 규칙표를 만들어 검사한다 (주식 규칙표 검사를 통과해야 카드가 된다)
function withRules(p, member, tools) {
  let rules = member.rules;
  for (const x of p.patch) rules = setPath(rules, x.path, x.value);
  const v = tools.validate(rules);
  if (!v.ok) return null;
  return { ...p, newRules: v.rules, describe: tools.describe(v.rules) };
}

// 반응표 계산이 실패해도 하루 분석 전체는 계속 (기록 형식이 이상한 날 등)
function safeReaction(fn, records) {
  try {
    return fn(records);
  } catch (err) {
    return { error: String(err?.message || err).slice(0, 200) };
  }
}

export function planDaily({ review, settings, existing = [], now = Date.now(), trigger = 'laptop', tools }) {
  const day = kstDate(now);
  const allTrips = tripsOf(review.trades || []);
  const weekTrips = allTrips.filter((t) => t.at >= now - LOOKBACK_DAYS * DAY);

  const summaries = review.members.map((m) => summarize(weekTrips.filter((t) => t.memberId === m.id), m));
  const records = (review.days || []).filter((r) => r?.tk?.length);
  const replayTools = { replay: tools.replay, validate: tools.validate, fidelity: tools.fidelity, minDays: tools.minDays };
  const proposals = [];
  const replayInfo = [];
  for (const m of review.members) {
    // 전략 수정: 실제 거래에서 빼 보기(거래 20번 이상) / 장중 기록으로 다시 돌려 보기(기록 5일 이상) 중 더 많이 좋아지는 한 장
    const mine = [
      ...strategyProposals(allTrips.filter((t) => t.memberId === m.id), m, { days: STRATEGY_LOOKBACK_DAYS }),
      ...(m.active ? replayProposals(records, m, replayTools) : []),
    ]
      .map((p) => withRules(p, m, tools))
      .filter(Boolean)
      .sort((a, b) => (b.numbers?.gain || 0) - (a.numbers?.gain || 0));
    if (mine[0]) proposals.push(mine[0]);
    if (m.rulesOk && records.length) {
      const base = tools.replay(m.rules, records);
      replayInfo.push({
        memberId: m.id,
        days: base.days.length,
        trades: base.trades,
        pnl: base.pnl,
        winRate: base.winRate,
        fidelity: tools.fidelity(m.id, m.rulesVersion, m.rules, records),
        missed: tools.missed(m.id, m.rules, records),
      });
    }
  }
  proposals.push(...researchProposals(allTrips, settings, { days: STRATEGY_LOOKBACK_DAYS }));
  const dayStats = review.members.map((m) => m.ledger?.dayStats).filter(Boolean);
  proposals.push(...devProposals(summaries, dayStats, { replayDays: records.length, minDays: tools.minDays }));

  const { cards, expire } = planCards(proposals, existing, now);

  // 하루 못 산 이유 상위 (직원별, 장부의 dayStats — 마지막 장 운영일)
  const blockers = review.members
    .filter((m) => m.ledger?.dayStats)
    .map((m) => {
      const d = m.ledger.dayStats;
      const top = (obj) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => ({ k, n }));
      const buys = (review.trades || []).filter((t) => t.memberId === m.id && t.side === 'buy' && t.mode !== 'live' && kstDate(t.at) === d.day).length;
      return { memberId: m.id, name: m.name, active: Boolean(m.active), day: d.day, ticks: d.ticks, buys, notes: top(d.notes), skipped: top(d.skipped) };
    });
  // 켜져 있는데 그날 판단 기록이 없는 직원도 '오늘 거래'에 보이게 (새로 켠 직원 등)
  const lastDay = blockers.map((b) => b.day).sort().at(-1) || null;
  for (const m of review.members) {
    if (!m.active || blockers.some((b) => b.memberId === m.id)) continue;
    blockers.push({ memberId: m.id, name: m.name, active: true, day: lastDay, ticks: 0, buys: 0, notes: [], skipped: [] });
  }

  const record = {
    day,
    at: now,
    trigger,
    tradesWeek: weekTrips.length,
    tradesStrategyWindow: allTrips.length,
    replayDays: records.map((r) => r.day).sort(),
    members: summaries.map((s) => {
      const m = review.members.find((x) => x.id === s.memberId);
      const rp = replayInfo.find((x) => x.memberId === s.memberId) || null;
      return { ...s, returnPct: m?.ledger?.returnPct ?? null, equity: m?.ledger?.equity ?? null, replay: rp };
    }),
    blockers,
    // 판정 성적표·뉴스 지연별 성적 (지난 14일 원자료 전부, 2026-12-24 저녁)
    scoreboard: scoreboard(allTrips, review.members, now),
    newsDelay: newsDelayBoard(allTrips, review.members),
    themeBoard: themeBoard(allTrips, review.members), // 2026-12-26 저녁
    twinBoard: twinBoard(allTrips, review.members), // 2026-12-28: 쌍둥이 vs 원본 (쌍둥이가 생긴 뒤 같은 기간)
    // 2026-12-27: 대장 +5% 에 닿은 테마의 수혜주 전부가 그 뒤 몇 % 움직였나 (사지 않아도, 하루 기록 react 칸, 디지스트 0-D)
    reaction: tools.reaction ? safeReaction(tools.reaction, records) : null,
    scoreDays: STRATEGY_LOOKBACK_DAYS,
    cards: [], // 저장한 뒤 채운다 (id 가 필요)
    expired: expire.length,
  };
  return { cards, expire, record };
}
