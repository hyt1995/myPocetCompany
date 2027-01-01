// 하루봉 신호 직원 (daily_signal, 2027-01-01): stocklab 하루봉 과거 시험 '통과' 규칙표의 어제 종가 신호 → 장 시작 직후 모의 매수
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dailySignalState, decideTick, entryContext, exitReason, newLedger, resolveUniverse } from '../engine.mjs';
import { DAILY_SPEC_EMPLOYEES, PRESETS, describeRules, rosterAdditions, validateRules } from '../protocol.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = '2027-01-05';
const rules = (spec = 'gh52_swing') => JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === `stk-daily-${spec.replace(/_/g, '-')}`).rules));
const doc = (over = {}, specOver = {}) => ({
  made_at: '2027-01-04 17:40',
  date: '20270104',
  specs: {
    gh52_swing: {
      name: '52주 신고가 근접 스윙',
      verdict: '통과',
      date: '20270104',
      top: [
        { code: '111111', name: '가나', close: 10000, rank_value: 0.99 },
        { code: '222222', name: '다라', close: 20000, rank_value: 0.98 },
        { code: '333333', name: '마바', close: 5000, rank_value: 0.97 },
        { code: '444444', name: '사아', close: 8000, rank_value: 0.96 },
      ],
      ...specOver,
    },
    quiet_dip_trend: { name: '조용한 하락', verdict: '보류', date: '20270104', top: [{ code: '555555', name: '자차', close: 1000 }] },
  },
  ...over,
});
// 현황판 자료는 어제 것 · 분위기 0 — 하루봉 직원은 안 본다
const stock = { at: at('2027-01-04', '16:00'), mood: { score: 0 }, candidates: [], rankings: { amount: [], gainers: [], losers: [] } };
const quotes = new Map([
  ['111111', { price: 10100, base: 10000 }],
  ['222222', { price: 19800, base: 20000 }],
  ['333333', { price: 5050, base: 5000 }],
  ['444444', { price: 8000, base: 8000 }],
]);

test('규칙표 6개 = stocklab/specs/daily 파일과 같은 숫자 (목표·손절·보유일·하루 3·동시 10), below_ma 규칙표는 안 옮김', () => {
  assert.equal(DAILY_SPEC_EMPLOYEES.length, 6);
  for (const e of DAILY_SPEC_EMPLOYEES) {
    const spec = JSON.parse(readFileSync(new URL(`../../stocklab/specs/daily/${e.spec}.json`, import.meta.url), 'utf8'));
    const r = rules(e.spec);
    assert.ok(validateRules(r).ok, e.spec);
    assert.equal(spec.exit.below_ma, undefined, `${e.spec}: below_ma 팔기는 직원으로 못 옮김`);
    assert.equal(r.exit.takeProfitPct, spec.exit.tp, e.spec);
    assert.equal(r.exit.stopLossPct, spec.exit.sl, e.spec);
    assert.equal(r.exit.maxHoldDays, spec.exit.max_days - 1, e.spec); // 시험은 산 날이 1일째
    assert.equal(r.entry.maxNewPerDay, spec.portfolio.max_new_per_day, e.spec);
    assert.equal(r.sizing.maxPositions, spec.portfolio.max_positions, e.spec);
    assert.equal(r.universe.dailySpec, spec.id);
  }
  // 사이트가 /stocks 를 열 때 6명이 켠 채 생긴다 (통과 전엔 판단에서 '대기')
  const add = rosterAdditions([]).filter((m) => m.id.startsWith('stk-daily-'));
  assert.equal(add.length, 6);
  assert.ok(add.every((m) => m.active === true && m.rules.universe.source === 'daily_signal'));
  assert.match(describeRules(rules()).join('\n'), /통과.*장 시작 뒤 20분 안/);
});

test('규칙표 검사: daily_signal 은 dailySpec 이 있어야 하고, 다른 출처는 못 쓴다. 사는 순간(setup)과 같이 못 씀', () => {
  const r = rules();
  delete r.universe.dailySpec;
  assert.match(validateRules(r).problems.join(), /dailySpec 이 있어야/);
  const bad = rules();
  bad.universe.dailySpec = '../etc';
  assert.match(validateRules(bad).problems.join(), /영문 소문자/);
  const other = JSON.parse(JSON.stringify(PRESETS[0].rules));
  other.universe.dailySpec = 'gh52_swing';
  assert.match(validateRules(other).problems.join(), /daily_signal 일 때만/);
  const orb = rules();
  orb.entry.setup = 'vwap';
  orb.entry.vwapMaxPct = 2;
  assert.match(validateRules(orb).problems.join(), /entry.setup 없이/);
});

test('dailySignalState: 파일 없음·통과 아님·오늘 날짜·너무 오래된 신호는 안 삼 (이유를 남김)', () => {
  const now = at(DAY, '09:05');
  assert.match(dailySignalState(rules(), null, now).why, /아직 안 돎/);
  assert.match(dailySignalState(rules('quiet_dip_trend'), doc(), now).why, /'보류' — 통과 전엔 안 삼/);
  assert.match(dailySignalState(rules(), doc({}, { date: '20270105' }), now).why, /오늘 이전이 아님/);
  assert.match(dailySignalState(rules(), doc({}, { date: '20261220' }), now).why, /오래됨/);
  const ok = dailySignalState(rules(), doc(), now);
  assert.equal(ok.ok, true);
  assert.equal(ok.date, '2027-01-04');
  // 연휴 (12/30 신호 → 1/4 10시 개장) 도 7일 안이라 산다
  assert.equal(dailySignalState(rules(), doc({}, { date: '20261230' }), at('2027-01-04', '10:05')).ok, true);
});

test('통과 규칙표: 현황판이 어제 자료·분위기 0 이어도 장 시작 직후 순위 위에서 하루 3종목을 산다', () => {
  const market = { stock, brief: null, news: null, dailySignals: doc(), openMin: 540 };
  const d = decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: at(DAY, '09:05') });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['111111', '222222', '333333'], JSON.stringify(d));
  assert.match(d.buys[0].reason, /하루봉 gh52_swing 신호 \(2027-01-04 종가, 1위\)/);
  assert.equal(d.buys[0].qty, Math.floor(1_000_000 / (10100 * 1.001)));
  const ctx = entryContext({ stockMood: 0 }, d.buys[0], 'daily_signal');
  assert.deepEqual(ctx.daily, { spec: 'gh52_swing', date: '2027-01-04', rank: 1, close: 10000 });
  assert.equal(resolveUniverse(rules(), market, at(DAY, '09:05'))[1].name, '다라');
});

test('장 시작 20분 뒤엔 안 삼 (시험의 시가 흉내). 10시 개장일은 10:05~10:20', () => {
  const market = { stock, dailySignals: doc(), openMin: 540 };
  const late = decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: at(DAY, '09:25') });
  assert.equal(late.buys.length, 0);
  assert.match(late.notes.join(), /장 시작 뒤 20분 안에만/);
  const ten = { ...market, openMin: 600 };
  assert.equal(decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes, market: ten, nowMs: at(DAY, '10:10') }).buys.length, 3);
  assert.equal(decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes, market: ten, nowMs: at(DAY, '10:25') }).buys.length, 0);
});

test('신호 종가 ≠ 토스 전일 종가면 (어젯밤 시험이 안 돌아 오래된 신호) 그 종목은 안 삼. 통과 아니면 전부 대기', () => {
  const q = new Map(quotes);
  q.set('111111', { price: 10800, base: 10600 }); // 어제 종가가 신호 종가(10000)와 다름
  const market = { stock, dailySignals: doc(), openMin: 540 };
  const d = decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes: q, market, nowMs: at(DAY, '09:05') });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['222222', '333333', '444444']);
  assert.match(d.skipped.find((s) => s.symbol === '111111').why, /신호가 어제 것이 아님/);
  const wait = decideTick({ rules: rules('quiet_dip_trend'), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: at(DAY, '09:05') });
  assert.equal(wait.buys.length, 0);
  assert.match(wait.notes.join(), /통과 전엔 안 삼/);
});

test('팔기: 시험과 같은 목표·손절, max_days 째(산 날 1일째) 15:10', () => {
  const r = rules('reversal_week_liquid'); // +6 / -6 / 5일 → maxHoldDays 4
  const pos = { symbol: '111111', avgPrice: 10000, entryDay: '2027-01-05' };
  assert.match(exitReason(pos, 10600, r, at('2027-01-05', '10:00')), /목표 이익 6%/);
  assert.match(exitReason(pos, 9400, r, at('2027-01-05', '10:00')), /손절 6%/);
  assert.equal(exitReason(pos, 10100, r, at('2027-01-08', '15:10')), null); // 4일째
  assert.equal(exitReason(pos, 10100, r, at('2027-01-11', '15:00')), null); // 5일째 15:10 전
  assert.match(exitReason(pos, 10100, r, at('2027-01-11', '15:10')), /최대 보유 4거래일/);
});
