// 사장님 지시 12/24: 하루 새로 사기 횟수 제한 없앰 (maxNewPerDay 0 = 제한 없음) + 이미 있는 직원에 한 번만 적용
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRESETS, describeRules, pendingRulePatches, validateRules } from '../protocol.mjs';

test('모든 기본 직원은 하루 횟수 제한 없음, 설명도 그렇게', () => {
  // 하루봉 신호 직원은 과거 시험과 같은 '하루 최대 N종목' (시험 규칙 그대로, 제한 없앰 변경도 안 받음)
  for (const p of PRESETS) if (p.rules.universe.source !== 'daily_signal') assert.equal(p.rules.entry.maxNewPerDay, 0, p.id);
  const daily = PRESETS.find((p) => p.rules.universe.source === 'daily_signal');
  assert.equal(pendingRulePatches({ id: daily.id, rules: daily.rules }).length, 0);
  assert.match(describeRules(validateRules(PRESETS[0].rules).rules).join('\n'), /하루 횟수 제한 없음/);
});

test('이미 있는 직원: 제한이 있으면 한 번만 0 으로 (새 버전), 받은 직원·실전 직원은 안 건드림, 다른 칸은 그대로', () => {
  const old = JSON.parse(JSON.stringify(PRESETS[0].rules));
  old.entry.maxNewPerDay = 3;
  old.sizing.perTradeKrw = 1_234_000;
  const m = { id: 'stk-control', rules: old, rulesVersion: 2 };
  const ps = pendingRulePatches(m);
  assert.equal(ps.length, 1);
  assert.equal(ps[0].rules.entry.maxNewPerDay, 0);
  assert.equal(ps[0].rules.sizing.perTradeKrw, 1_234_000);
  assert.equal(old.entry.maxNewPerDay, 3, '원본 객체는 그대로');
  assert.equal(pendingRulePatches({ ...m, rulePatches: [ps[0].id] }).length, 0);
  assert.equal(pendingRulePatches({ ...m, live: true }).length, 0);
  assert.equal(pendingRulePatches({ id: 'x', rules: PRESETS[0].rules }).length, 0, '이미 0 이면 쓸 게 없음');
});

test('오늘 이미 10번 샀어도 제한 0 이면 또 산다 (동시 보유 수 안에서)', async () => {
  const { decideTick, newLedger } = await import('../engine.mjs');
  const KST = 9 * 3600_000;
  const at = (hhmm) => Date.parse(`2026-12-24T${hhmm}:00Z`) - KST;
  const rules = JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === 'stk-news-flash').rules));
  const ledger = { ...newLedger(10_000_000), day: '2026-12-24', newToday: 10 };
  const market = { stock: { at: at('09:00') }, brief: null, news: { at: at('10:00'), signals: [{ symbol: '111111', name: '가나', date: '2026-12-24', tone: 'good', strength: 2, tags: ['수주'], title: '가나 수주', pubAt: at('09:58') }] } };
  const d = decideTick({ rules, ledger, positions: [], quotes: new Map([['111111', { price: 10200, base: 10000 }]]), market, nowMs: at('10:00') });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['111111']);
  rules.entry.maxNewPerDay = 3;
  assert.match(decideTick({ rules, ledger, positions: [], quotes: new Map(), market, nowMs: at('10:00') }).notes.join(), /3번을 다 씀/);
});
