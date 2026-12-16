// 매일 개선 루프 계산 테스트: npm run test:improve

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_MOOD_STEPS, counterfactual, devProposals, lossCauses, moodCheck, moodProposals, planCards, replayProposals, researchProposals, roundTrip, setPath, strategyProposals, summarize, tripsOf } from '../analyze.mjs';
import { CARD_OPEN_DAYS } from '../protocol.mjs';

// 주식 규칙표 = stocktrade 기본 직원 '테마 대장주 단타' (모듈 경계 때문에 복사. 새 규칙표 검사는 실제 코드 run.js 가 stocktrade 공개 입구로 한다)
const THEME_RULES = {
  universe: { source: 'market_candidates', max: 3 },
  filters: { stockMoodMin: 45, minChangePct: 3, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
  entry: { windowStart: '09:10', windowEnd: '13:30', maxNewPerDay: 3 },
  sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
  exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
};

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = 86400_000;
const NOW = at('2026-12-21', '05:30');

const member = (over = {}) => ({ id: 'stk-theme-leader', name: '테마 대장주 단타', active: true, rulesOk: true, rulesVersion: 1, rules: JSON.parse(JSON.stringify(THEME_RULES)), ...over });

// 모의 매도 체결 (stocktrade/engine applySell 모양)
let n = 0;
const sell = ({ pnl, pnlPct, mood = 60, age = 20, chg = 5, inWatch = false, rank = 2, hold = 120, reason = '목표 이익 4% 도달', day = '2026-12-15', time = '11:00', brief = 'b1' }) => ({
  id: `t${++n}`,
  side: 'sell',
  mode: 'paper',
  memberId: 'stk-theme-leader',
  symbol: '111111',
  name: '가',
  pnl,
  pnlPct: pnlPct ?? pnl / 20000,
  holdMin: hold,
  reason,
  at: at(day, time),
  entryContext: { stockMood: mood, stockAgeMin: age, briefId: brief, why: `등락률 ${chg}%`, changePct: chg, inWatch, candRank: rank, source: 'market_candidates' },
});

test('거래 1번 펼치기: 산 시각·예전 기록(why 글자)에서 등락률 찾기', () => {
  const t = roundTrip(sell({ pnl: -1000, hold: 60, time: '11:00' }));
  assert.equal(t.entryMin, 10 * 60);
  const old = roundTrip({ side: 'sell', pnl: 10, pnlPct: 1, holdMin: 5, at: NOW, reason: 'x', entryContext: { stockMood: 50, why: 'AI 지켜볼 종목, 등락률 7.25%' } });
  assert.equal(old.changePct, 7.25);
  assert.equal(old.inWatch, true);
  assert.equal(old.candRank, null);
  assert.equal(tripsOf([{ side: 'buy' }, { side: 'sell', mode: 'live', pnl: 1 }, sell({ pnl: 1 })]).length, 1);
});

test('손실 원인: 분위기·자료 나이·추격·AI 분석 없음·사자마자 손절·시간 정리·비용', () => {
  const r = member().rules; // 등락률 3~15% → 위쪽 1/3 = 11% 이상이 추격
  assert.deepEqual(lossCauses(roundTrip(sell({ pnl: 100 })), r), []);
  assert.deepEqual(lossCauses(roundTrip(sell({ pnl: -5000, pnlPct: -2.6, mood: 40, age: 80, chg: 12, brief: null, hold: 10, reason: '손절 2.5%' })), r), [
    'weak_mood',
    'stale_data',
    'chase',
    'no_brief',
    'fast_stop',
  ]);
  assert.deepEqual(lossCauses(roundTrip(sell({ pnl: -800, pnlPct: -0.4, reason: '단타 정리 (15:10)' })), r), ['time_exit', 'costs']);
  assert.deepEqual(lossCauses(roundTrip(sell({ pnl: -3000, pnlPct: -2.6, hold: 90, reason: '손절 2.5%' })), r), ['stop']);
});

test('직원 요약: 승률·손익·반복 원인(3번 이상 + 손실의 30% 이상)', () => {
  const trips = tripsOf([
    sell({ pnl: 8000, pnlPct: 4 }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 10, reason: '손절 2.5%' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 15, reason: '손절 2.5%' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 20, reason: '손절 2.5%' }),
    sell({ pnl: -500, pnlPct: -0.3, reason: '단타 정리 (15:10)' }),
  ]);
  const s = summarize(trips, member());
  assert.equal(s.trades, 5);
  assert.equal(s.winRate, 20);
  assert.equal(s.pnl, -7500);
  assert.equal(s.causes[0].key, 'fast_stop');
  assert.equal(s.causes[0].count, 3);
  assert.deepEqual(s.repeated, ['fast_stop']);
  assert.equal(s.worst.pnl, -5000);
});

// 분위기 55 미만에서 산 거래가 나쁜 20번짜리 기록
function moodHistory() {
  const out = [];
  for (let i = 0; i < 14; i += 1) out.push(sell({ pnl: i % 3 === 0 ? -3000 : 6000, mood: 62 }));
  for (let i = 0; i < 6; i += 1) out.push(sell({ pnl: i === 0 ? 2000 : -4000, mood: 47 + i, reason: '손절 2.5%' }));
  return tripsOf(out);
}

test('반사실 계산: 조건을 모르는 거래는 남긴다', () => {
  const trips = moodHistory();
  trips.push(roundTrip({ side: 'sell', pnl: -9999, pnlPct: -5, holdMin: 5, at: NOW, reason: '손절', entryContext: {} }));
  const c = counterfactual(trips, { field: 'mood', dir: 'min' }, 55);
  assert.equal(c.known, 20);
  assert.equal(c.removed, 6); // 47~52 (전부 55 미만)
  assert.equal(c.removedPnl, 2000 - 5 * 4000);
  assert.equal(c.kept, 15);
});

test('전략 수정 제안: 지난 기록에서 가장 많이 아끼는 한 칸, 규칙표 검사 통과', () => {
  const trips = moodHistory();
  const [p] = strategyProposals(trips, member());
  assert.equal(p.kind, 'strategy');
  assert.equal(p.patch[0].path, 'filters.stockMoodMin');
  assert.equal(p.patch[0].value, 55);
  assert.equal(p.numbers.gain, 18000);
  assert.equal(p.baseVersion, 1);
  assert.match(p.problem, /분위기 점수 55점 미만/);
  assert.match(p.effect[0], /20번 → 14번/);
  const rules = setPath(member().rules, p.patch[0].path, p.patch[0].value);
  assert.equal(rules.filters.stockMoodMin, 55);
  assert.equal(member().rules.filters.stockMoodMin, 45); // 원본은 그대로
  // 거래가 20번보다 적으면 내지 않는다
  assert.deepEqual(strategyProposals(trips.slice(0, 19), member()), []);
  // 꺼진 규칙표(검사 실패)도 내지 않는다
  assert.deepEqual(strategyProposals(trips, member({ rulesOk: false })), []);
});

test('전략 수정 제안: 사는 시간 줄이기는 HH:MM 으로, 추격 거르기는 등락률 최대', () => {
  const late = [];
  for (let i = 0; i < 15; i += 1) late.push(sell({ pnl: 5000, time: '11:00', hold: 60 }));
  for (let i = 0; i < 6; i += 1) late.push(sell({ pnl: -4000, time: '14:30', hold: 30, mood: 60 })); // 14:00 에 삼
  const [p] = strategyProposals(tripsOf(late), member());
  assert.equal(p.patch[0].path, 'entry.windowEnd');
  assert.equal(p.patch[0].value, '12:30');
  assert.equal(setPath(member().rules, 'entry.windowEnd', p.patch[0].value).entry.windowEnd, '12:30');

  const chase = [];
  for (let i = 0; i < 15; i += 1) chase.push(sell({ pnl: 5000, chg: 5 }));
  for (let i = 0; i < 6; i += 1) chase.push(sell({ pnl: -4000, chg: 13.5, time: '10:00', hold: 30 }));
  const [q] = strategyProposals(tripsOf(chase), member());
  assert.equal(q.patch[0].path, 'filters.maxChangePct');
  assert.ok(q.patch[0].value < 13.5 && q.patch[0].value >= 10);
});

test('시장조사 수정 제안: 뉴스를 안 찾아본 후보에서 손실이 몰리면 moverNews 를 늘린다', () => {
  const trips = tripsOf([
    sell({ pnl: 5000, rank: 1 }),
    sell({ pnl: 3000, rank: 3 }),
    sell({ pnl: -4000, rank: 9 }),
    sell({ pnl: -4000, rank: 10 }),
    sell({ pnl: 1000, rank: 9 }),
    sell({ pnl: -2000, rank: 10 }),
  ]);
  const [p] = researchProposals(trips, { stock: { moverNews: 8 } });
  assert.equal(p.kind, 'research');
  assert.deepEqual(p.patch, [{ path: 'stock.moverNews', value: 10 }]);
  assert.equal(p.numbers.blind, 4);
  assert.deepEqual(researchProposals(trips, { stock: { moverNews: 12 } }), []);
  assert.deepEqual(researchProposals(trips.slice(0, 3), { stock: { moverNews: 8 } }), []);
});

test('개발 필요 제안: 사자마자 손절 반복, 팔 조건 손실, 시세 못 받음', () => {
  const trips = tripsOf([
    sell({ pnl: -5000, pnlPct: -2.6, hold: 10, reason: '손절 2.5%' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 15, reason: '손절 2.5%' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 20, reason: '손절 2.5%' }),
    sell({ pnl: -1500, pnlPct: -0.9, reason: '단타 정리 (15:10)' }),
    sell({ pnl: -1500, pnlPct: -0.9, reason: '단타 정리 (15:10)' }),
    sell({ pnl: -1500, pnlPct: -0.9, reason: '단타 정리 (15:10)' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 90, reason: '손절 2.5%' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 95, reason: '손절 2.5%' }),
    sell({ pnl: -5000, pnlPct: -2.6, hold: 99, reason: '손절 2.5%' }),
  ]);
  const s = summarize(trips, member());
  const keys = devProposals([s], [{ skipped: { '현재가 없음': 12, '등락률 #% (범위 #~#% 밖)': 20 } }]).map((p) => p.key);
  assert.deepEqual(keys, ['dev:intraday-entry', 'dev:exit-backtest', 'dev:quote-gaps']);
  assert.deepEqual(devProposals([summarize([], member())], []), []);
});

test('카드 고르기: 하루 3장, 열린 카드·거절한 같은 제안·승인된 개발은 다시 안 냄, 오래된 열린 카드는 만료', () => {
  const p = (kind, key, extra = {}) => ({ kind, key, value: 1, title: key, numbers: {}, ...extra });
  const proposals = [p('research', 'r1'), p('dev', 'd1'), p('strategy', 's:a', { memberId: 'a', numbers: { gain: 10 } }), p('strategy', 's:b', { memberId: 'b', numbers: { gain: 50 } }), p('dev', 'd2')];
  const first = planCards(proposals, [], NOW);
  assert.deepEqual(first.cards.map((c) => c.key), ['s:b', 's:a', 'd1']);

  const existing = [
    { id: 'x1', kind: 'strategy', key: 's:other', memberId: 'b', status: 'open', createdAt: NOW - DAY },
    { id: 'x2', kind: 'dev', key: 'd1', status: 'approved', createdAt: NOW - 2 * DAY },
    { id: 'x3', kind: 'research', key: 'r1', value: 1, status: 'rejected', createdAt: NOW - 2 * DAY, decidedAt: NOW - DAY },
    { id: 'x4', kind: 'dev', key: 'old', status: 'open', createdAt: NOW - (CARD_OPEN_DAYS + 1) * DAY },
  ];
  const second = planCards(proposals, existing, NOW);
  assert.deepEqual(second.cards.map((c) => c.key), ['s:a', 'd2']);
  assert.deepEqual(second.expire, ['x4']);
});

// 다시 돌려 보기는 stocktrade/replay.mjs 가 한다 (모듈 경계 때문에 여기서는 가짜 함수로 규칙만 확인. 진짜 계산 테스트는 stocktrade/test/replay.test.mjs)
const DAYS5 = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
const recs = (n = 5) => DAYS5.slice(0, n).map((day) => ({ day, tk: [0, 1, 2] }));
// 목표 이익 6% 면 3일 좋아지고 1일 나빠짐, 손절 3.5% 면 전부 조금 좋아지지만 합이 작음
function fakeReplay(rules, records) {
  const tp = rules.exit.takeProfitPct;
  const sl = rules.exit.stopLossPct;
  const dayPnl = {};
  records.forEach((r, k) => {
    let p = -10_000;
    if (tp === 6) p += [30_000, 30_000, 30_000, -20_000, 0][k];
    if (sl === 3.5) p += 1_000;
    if (rules.filters.stockMoodMin === 55) p += 200_000; // 많이 좋아지지만 거래가 거의 없어짐
    dayPnl[r.day] = p;
  });
  const trades = rules.filters.stockMoodMin === 55 ? 1 : 10;
  const pnl = Object.values(dayPnl).reduce((a, b) => a + b, 0);
  return { days: records.map((r) => r.day), dayPnl, trades, pnl, winRate: 50 };
}
const okValidate = (r) => ({ ok: true, rules: r });

test('다시 돌려 보기 제안: 기록 5일 이상, 가장 많이 좋아지는 한 칸 (팔 조건 포함), 거래를 거의 없애는 조건은 제외', () => {
  const m = member();
  const tools = { replay: fakeReplay, validate: okValidate, fidelity: () => ({ pct: 90, days: 3 }), minDays: 5 };
  assert.deepEqual(replayProposals(recs(4), m, tools), [], '기록 4일이면 안 냄');
  assert.deepEqual(replayProposals(recs(5), { ...m, rulesOk: false }, tools), []);
  const [p] = replayProposals(recs(5), m, tools);
  assert.equal(p.kind, 'strategy');
  assert.equal(p.key, 'strategy:stk-theme-leader:exit.takeProfitPct');
  assert.equal(p.value, 6);
  assert.deepEqual(p.patch, [{ path: 'exit.takeProfitPct', value: 6 }]);
  assert.equal(p.numbers.gain, 70_000);
  assert.equal(p.numbers.better, 3);
  assert.equal(p.numbers.worse, 1);
  assert.equal(p.numbers.source, 'replay');
  assert.match(p.effect.join(' '), /90% 일치/);
  assert.match(p.title, /목표 이익 4% → 6%/);
  // 규칙표 검사를 통과 못 하는 값은 건너뛴다
  const noSix = { ...tools, validate: (r) => ({ ok: r.exit.takeProfitPct !== 6, rules: r }) };
  assert.deepEqual(replayProposals(recs(5), m, noSix), [], '손절 3.5% 는 합이 2만 원 미만이라 안 냄');
});

test('개발 필요 제안: 장중 기록이 5일 모이면 팔 조건 비교 개발 카드는 안 낸다 (다시 돌려 보기로 계산)', () => {
  const s = [{ name: 'A', losses: 8, repeated: [], causes: [{ key: 'stop', count: 4, pnl: -40000 }, { key: 'time_exit', count: 3, pnl: -9000 }] }];
  assert.ok(devProposals(s, [], { replayDays: 2 }).some((p) => p.key === 'dev:exit-backtest'));
  assert.ok(!devProposals(s, [], { replayDays: 5 }).some((p) => p.key === 'dev:exit-backtest'));
});

// 단계 B: 분위기 기준 점검 — 기준(45점)이면 하루 -1만, 기준 없이(대조군)면 하루 -3만(나쁜 날 많이 잃음), 금액 조절이면 하루 +1만
function fakeMoodReplay(rules, records) {
  const steps = rules.sizing.moodSteps;
  const per = rules.filters.stockMoodMin != null ? -10_000 : steps ? 10_000 : -30_000;
  const dayPnl = Object.fromEntries(records.map((r) => [r.day, per]));
  return { days: records.map((r) => r.day), dayPnl, trades: rules.filters.stockMoodMin != null ? 4 : 12, pnl: per * records.length, winRate: 50 };
}

test('분위기 기준 점검: 기준 없는 대조군·금액 조절과 같은 기록으로 비교, 금액 조절이 나으면 두 칸 같이 바꾸는 카드', () => {
  const m = member();
  const tools = { replay: fakeMoodReplay, validate: okValidate, minDays: 5 };
  const mc = moodCheck(recs(5), m, tools);
  assert.equal(mc.min, 45);
  assert.equal(mc.saved, 100_000); // 기준이 10만 원을 지킴
  assert.equal(mc.protectedDays, 5);
  assert.match(mc.verdict, /지켰음/);
  assert.deepEqual(mc.stepsRule, DEFAULT_MOOD_STEPS);
  assert.equal(moodCheck(recs(5), { ...m, rules: setPath(m.rules, 'filters.stockMoodMin', null) }, tools), null, '기준이 없는 직원(대조군)은 점검 안 함');
  assert.deepEqual(moodProposals(recs(4), m, tools), [], '기록 4일이면 카드 안 냄');
  const [p] = moodProposals(recs(5), m, tools);
  assert.equal(p.key, 'strategy:stk-theme-leader:sizing.moodSteps');
  assert.deepEqual(p.patch, [
    { path: 'filters.stockMoodMin', value: null },
    { path: 'sizing.moodSteps', value: DEFAULT_MOOD_STEPS },
  ]);
  assert.equal(p.numbers.gain, 100_000);
  assert.equal(p.numbers.control.pnl, -150_000);
  // 금액 조절이 지금보다 못하면 카드 없음
  const worse = { ...tools, replay: (r, recsx) => (r.sizing.moodSteps ? { ...fakeMoodReplay(r, recsx), pnl: -100_000 } : fakeMoodReplay(r, recsx)) };
  assert.deepEqual(moodProposals(recs(5), m, worse), []);
});

test('setPath: 선택 묶음(risk)이 없어도 만들어서 넣는다 (다시 돌려 보기 손실 차단기 제안)', () => {
  const r = setPath(member().rules, 'risk.maxConsecutiveLosses', 2);
  assert.deepEqual(r.risk, { maxConsecutiveLosses: 2 });
  assert.equal(member().rules.risk, undefined);
});
