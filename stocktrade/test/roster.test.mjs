// 수정 지시서 #10 3-1: 지시로 정한 모의 직원을 한 번만, 켠 채로 만든다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRESETS, ROSTER_ADDITIONS, rosterAdditions, validateRules } from '../protocol.mjs';

const preset = (id) => PRESETS.find((p) => p.id === id);
const seeded = PRESETS.filter((p) => p.startActive !== false).map((p) => ({ id: p.id, name: p.name, presetId: p.id, rules: p.rules, rulesVersion: 1, active: true }));

test('ORB 2명 + 분위기 조건 없는 쌍둥이 2명을 켠 채로 만든다 (모의 장부 1천만 원)', () => {
  const add = rosterAdditions(seeded, 1000);
  assert.deepEqual(add.map((m) => m.id), ROSTER_ADDITIONS.map((r) => r.id));
  for (const m of add) {
    assert.equal(m.active, true);
    assert.equal(m.paperCash, 10_000_000);
    assert.ok(validateRules(m.rules).ok, m.id);
    assert.ok(!/꺼진 채/.test(m.desc), '켠 채로 만들었으니 설명에 꺼진 채 없음');
  }
  const orb = add.find((m) => m.id === 'stk-orb');
  assert.equal(orb.rules.entry.setup, 'orb');
});

test('쌍둥이는 원본의 지금 규칙표(v2 등)를 복사하고 분위기 조건만 뺀다. 원본은 안 바꾼다', () => {
  const ai = { id: 'stk-ai-watch', name: 'AI 관심종목 스윙', rulesVersion: 3, active: true, rules: { ...preset('stk-ai-watch').rules, sizing: { perTradeKrw: 1_500_000, maxPositions: 2 } } };
  const before = JSON.stringify(ai.rules);
  const add = rosterAdditions([ai], 1000);
  const twin = add.find((m) => m.id === 'stk-ai-watch-nomood');
  assert.equal(twin.rules.filters.stockMoodMin, null);
  assert.equal(twin.rules.sizing.perTradeKrw, 1_500_000, '원본의 지금 규칙표');
  assert.equal(twin.rules.filters.maxChangePct, ai.rules.filters.maxChangePct);
  assert.equal(JSON.stringify(ai.rules), before, '원본 규칙표 그대로');
  assert.equal(ai.rules.filters.stockMoodMin, 50);
  assert.match(twin.reason, /v3 의 분위기 조건 없는 쌍둥이/);
});

test('이미 있으면 다시 만들지 않는다 (사장님이 [+ 직원 추가]로 만든 ORB, 꺼 둔 직원 포함)', () => {
  const first = rosterAdditions(seeded, 1000);
  assert.equal(rosterAdditions([...seeded, ...first.map((m) => ({ ...m, active: false }))], 2000).length, 0);
  const viaUi = [...seeded, { id: 'stk-abc', presetId: 'stk-orb', name: 'ORB 내가 만든 것', active: false, rules: preset('stk-orb').rules }];
  assert.ok(!rosterAdditions(viaUi, 1000).some((m) => m.id === 'stk-orb'));
});
