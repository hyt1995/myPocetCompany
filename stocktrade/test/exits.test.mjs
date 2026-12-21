// 청산 계획(시가 범위 손절·위험의 배수 목표·비용 뺀 손익비, day-trader-skill-kr trader-kr-exit) 테스트: npm run test:stocktrade

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyBuy, decideExits, decideTick, entryContext, exitReason, newLedger, pendingStatusSymbols } from '../engine.mjs';
import { exitPlan, priceLimits, roundTick } from '../exits.mjs';
import { CAPABILITIES, PRESETS, describeRules, exitPlanOf, validateRules } from '../protocol.mjs';
import { newDayRecord, recordTick, replayRules, tickMs } from '../replay.mjs';

const DAY = '2026-12-21';
const at = (hh, mm) => Date.parse(`${DAY}T00:00:00Z`) - 9 * 3600_000 + (hh * 60 + mm) * 60_000 + 20_000;
const PLAN = (exit = {}) => {
  const r = JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === 'stk-orb-plan').rules));
  Object.assign(r.exit, exit);
  for (const k of Object.keys(exit)) if (exit[k] === undefined) delete r.exit[k];
  return r;
};
const RANGE = { high: 30300, low: 29900 };

test('원본 예시와 같은 숫자: 30,450 에 사고 범위 30,300~29,900 → 손절 30,100 · 목표 31,150 · 순손익비 1.5', () => {
  const r = exitPlan(PLAN(), { entry: 30450, range: RANGE, base: 30000 });
  assert.deepEqual(r, { ok: true, plan: { stopRule: 'or_mid', stop: 30100, target: 31150, targetR: 2, riskPct: 1.15, rr: 2, rrNet: 1.5 } });
  assert.deepEqual(priceLimits(30000), { lower: 21000, upper: 39000 });
  assert.equal(exitPlan(PLAN({ stopRule: 'or_low' }), { entry: 30450, range: RANGE }).plan.stop, 29900);
});

test('호가 단위: 손절은 내리고 목표는 반올림, 소수 찌꺼기로 한 칸 더 내려가지 않음', () => {
  assert.equal(exitPlan(PLAN(), { entry: 30450, range: { high: 30295, low: 29996 } }).plan.stop, 30100); // 30,145.5 → 30,100
  assert.equal(roundTick(30125), 30150);
  assert.equal(roundTick(30124), 30100);
  const pctRules = PLAN({ stopRule: 'pct', stopLossPct: 3, targetR: undefined, minRewardRisk: undefined });
  for (const e of [10000, 20000, 30000, 70000, 100000]) assert.equal(exitPlan(pctRules, { entry: e }).plan.stop, Math.round(e * 0.97), String(e));
  assert.equal(exitPlan(pctRules, { entry: 10000 }).plan.target, 10400); // takeProfitPct 4%
});

test('안 사는 경우: 범위 저가 없음·너무 좁음·최대 폭보다 멂·상한가 위 목표·손익비 모자람·산 값 위 손절', () => {
  const why = (exit, ctx) => exitPlan(PLAN(exit), { entry: 30450, range: RANGE, base: 30000, ...ctx }).why;
  assert.match(why({}, { range: null }), /저가 자료 없음/);
  assert.match(why({}, { range: { high: 30300, low: null } }), /저가 자료 없음/);
  assert.match(why({}, { range: { high: 30440, low: 30360 } }), /너무 좁음/);
  assert.match(why({ stopLossPct: 1 }), /1\.15% 가 최대 1% 보다 넓음/);
  assert.match(why({}, { base: 23900 }), /상한가\(추정 31,050\)보다 높아/);
  assert.match(why({ minRewardRisk: 1.6 }), /손익비 1\.5 가 최소 1\.6/);
  assert.match(why({}, { range: { high: 31500, low: 31300 } }), /산 값 30,450 아래가 아님/);
});

test('규칙표: 새 칸은 없어도 되고(예전 그대로), 범위 손절은 orb 일 때만', () => {
  for (const p of PRESETS) assert.ok(validateRules(p.rules).ok, p.id);
  const old = validateRules(PRESETS[0].rules).rules;
  assert.equal(exitPlanOf(old), null);
  assert.equal('stopRule' in old.exit, false);
  const theme = JSON.parse(JSON.stringify(PRESETS[0].rules));
  theme.exit.stopRule = 'or_low';
  assert.match(validateRules(theme).problems.join(' '), /setup 이 orb 일 때만/);
  theme.exit.stopRule = 'pct';
  theme.exit.minRewardRisk = 1;
  assert.ok(validateRules(theme).ok);
  assert.match(validateRules(PLAN({ stopRule: 'atr' })).problems.join(' '), /pct \/ or_mid \/ or_low/);
  assert.match(validateRules(PLAN({ targetR: 0.1 })).problems.join(' '), /0\.5~10/);
  const p = PRESETS.find((x) => x.id === 'stk-orb-plan');
  assert.equal(p.startActive, false);
  // 비교용: '시가 범위 돌파 단타'와 팔기 말고는 똑같다
  const { exit: _a, ...buyA } = p.rules;
  const { exit: _b, ...buyB } = PRESETS.find((x) => x.id === 'stk-orb').rules;
  assert.deepEqual(buyA, buyB);
  const text = describeRules(p.rules).join('\n');
  assert.match(text, /목표가\(산 값 \+ 위험의 2배\) \/ 손절가\(시가 범위 중간값\)/);
  assert.match(text, /5% 넘게 멂/);
  assert.ok(!describeRules(PRESETS[0].rules).join('\n').includes('청산 계획'));
  assert.match(CAPABILITIES, /exit\.minRewardRisk/);
});

// 후보 1종목, 30,400 (체결 30,450), 09:25 봉 돌파
const Q = (price) => new Map([['111111', { price, base: 30000 }]]);
const marketAt = (nowMs) => ({ stock: { at: nowMs - 60_000, mood: { score: 40 }, candidates: [{ symbol: '111111', name: '가', warnings: [] }] }, brief: null });
const SIG = (range = RANGE) => ({ status: 'triggered', level: 30300, range, trigger: { barStartMin: 565, endMin: 570, price: 30400, pctOver: 0.33, volumeX: 1 } });
const sigMap = (sig) => new Map([['orb15', new Map([['111111', sig]])]]);

test('엔진: 계획을 붙여 사고 그 손절가·목표가에서 판다, 규칙표를 바꿔도 산 뒤에는 그대로', () => {
  const nowMs = at(9, 30);
  const rules = PLAN();
  const ledger = newLedger(10_000_000);
  const base = { rules, ledger, positions: [], quotes: Q(30400), market: marketAt(nowMs), nowMs };
  const d = decideTick({ ...base, signals: sigMap(SIG()) });
  assert.equal(d.buys.length, 1);
  assert.equal(d.buys[0].plan.stop, 30100);
  const { position, trade } = applyBuy(ledger, d.buys[0], nowMs, entryContext({}, d.buys[0], 'market_candidates'));
  assert.equal(position.avgPrice, 30450);
  assert.deepEqual(position.plan, d.buys[0].plan);
  assert.equal(trade.context.plan.target, 31150);
  const later = at(10, 0);
  assert.equal(exitReason(position, 30150, rules, later), null);
  assert.match(exitReason(position, 30100, rules, later), /^손절가 30,100원 \(시가 범위 중간값\)/); // '손절'로 시작해야 개선 루프가 원인을 나눈다
  assert.match(exitReason(position, 31150, rules, later), /^목표가 31,150원 도달 \(위험의 2배\)/);
  const tighter = PLAN({ stopRule: 'pct', stopLossPct: 0.5 });
  assert.equal(decideExits({ rules: tighter, positions: [position], quotes: Q(30150), nowMs: later }).sells.length, 0);
  assert.match(exitReason(position, 30400, rules, at(15, 10)), /^단타 정리/);
  // 계획 없이 산 보유는 예전처럼 %
  assert.match(exitReason({ ...position, plan: undefined }, 28900, rules, later), /^손절 5%/);
});

test('엔진: 계획에서 걸리면 이유를 남기고, 토스 종목 상태는 묻지 않는다', () => {
  const nowMs = at(9, 30);
  const args = { ledger: newLedger(10_000_000), positions: [], quotes: Q(30400), market: marketAt(nowMs), nowMs, risk: new Map() };
  const bad = decideTick({ ...args, rules: PLAN({ minRewardRisk: 3 }), signals: sigMap(SIG()) });
  assert.match(bad.skipped[0].why, /^청산 계획: 비용 뺀 손익비/);
  assert.deepEqual(pendingStatusSymbols(bad), []);
  const ok = decideTick({ ...args, rules: PLAN(), signals: sigMap(SIG()) });
  assert.deepEqual(pendingStatusSymbols(ok), ['111111']);
});

test('하루 기록 → 다시 돌려 보기: 범위 저가를 남겨 같은 손절가로, 저가가 없는 예전 기록은 안 삼', () => {
  const px = [30000, 30100, 30200, 30250, 30300, 30400, 30300, 30100, 30500];
  const rec = newDayRecord(DAY);
  px.forEach((p, i) => {
    const nowMs = tickMs(DAY, i); // 09:05 …, i=5 → 09:30
    const sig = i < 5 ? { status: 'waiting', level: 30300, range: RANGE, reason: '' } : SIG();
    recordTick(rec, { nowMs, market: marketAt(nowMs), quotes: Q(p), members: [], signals: i < 2 ? null : sigMap(sig) });
  });
  assert.deepEqual(rec.setups.orb15['111111'], { l: 30300, lo: 29900, t: 570 });
  const r = replayRules(PLAN(), [rec]);
  assert.equal(r.trips.length, 1);
  assert.equal(r.trips[0].buyAt, tickMs(DAY, 5));
  assert.equal(r.trips[0].sellAt, tickMs(DAY, 7));
  assert.match(r.trips[0].reason, /^손절가 30,100원/);
  delete rec.setups.orb15['111111'].lo;
  assert.equal(replayRules(PLAN(), [rec]).buys.length, 0);
  assert.equal(replayRules(PRESETS.find((p) => p.id === 'stk-orb').rules, [rec]).buys.length, 1); // % 손절 직원은 예전 기록도 그대로
});
