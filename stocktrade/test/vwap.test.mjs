// 사는 순간 'VWAP 자리 확인' (2026-12-28) 테스트: npm run test:stocktrade
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideTick, newLedger, setupGate } from '../engine.mjs';
import { CAPABILITIES, PRESETS, ROSTER_ADDITIONS, VWAP_DEFAULT_MAX_PCT, describeRules, rosterAdditions, setupOf, validateRules } from '../protocol.mjs';
import { newDayRecord, recordTick, replayRules, tickMs } from '../replay.mjs';
import { reviewMembers } from '../review.mjs';
import { vwapSignal } from '../setups.mjs';

const DAY = '2026-12-18';
const KST = 9 * 3600_000;
const at = (hh, mm, ss = 20) => Date.parse(`${DAY}T00:00:00Z`) - KST + ((hh * 60 + mm) * 60 + ss) * 1000;
const startSec = (min) => (Date.parse(`${DAY}T00:00:00Z`) - KST) / 1000 + min * 60;
const b1 = (min, o, h, l, c, v = 100) => ({ t: startSec(min), o, h, l, c, v });
function five(startMin, { o, h, l, c, v = 500 }) {
  const out = [];
  for (let k = 0; k < 5; k += 1) out.push(b1(startMin + k, k ? out[k - 1].c : o, k === 2 ? h : Math.min(h, Math.max(o, c)), k === 3 ? l : Math.max(l, Math.min(o, c)), k === 4 ? c : (o + c) / 2, v / 5));
  return out;
}
// 천천히 오르다 09:25·09:30 봉에서 달아남 (setups.test 와 같은 자료)
const UP = [
  ...five(540, { o: 10000, h: 10200, l: 9900, c: 10100 }),
  ...five(545, { o: 10100, h: 10300, l: 10050, c: 10200 }),
  ...five(550, { o: 10200, h: 10250, l: 10000, c: 10150 }),
  ...five(555, { o: 10150, h: 10350, l: 10100, c: 10250 }),
  ...five(560, { o: 10250, h: 10320, l: 10200, c: 10300 }),
  ...five(565, { o: 10300, h: 10450, l: 10280, c: 10400, v: 300 }),
  ...five(570, { o: 10400, h: 10600, l: 10380, c: 10550, v: 900 }),
];
// 크게 거래되며 오른 뒤 밀리는 날 (VWAP 아래로)
const FADE = [
  ...five(540, { o: 10000, h: 10600, l: 10000, c: 10500, v: 5000 }),
  ...five(545, { o: 10500, h: 10550, l: 10200, c: 10250, v: 2000 }),
  ...five(550, { o: 10250, h: 10300, l: 10100, c: 10150, v: 1000 }),
];

test('VWAP 신호: 개장 전·봉 1개·위 2% 안 = 신호·2% 넘게 위 = 추격 안 함·VWAP 아래 = 약한 자리', () => {
  assert.equal(vwapSignal({ bars: UP, nowMs: at(8, 50) }).status, 'pre-open');
  assert.equal(vwapSignal({ bars: UP, nowMs: at(9, 3) }).status, 'no-data');
  assert.equal(vwapSignal({ bars: UP, nowMs: at(9, 7) }).status, 'forming');
  const ok = vwapSignal({ bars: UP, nowMs: at(9, 12) });
  assert.equal(ok.status, 'triggered');
  assert.deepEqual(ok.trigger, { barStartMin: 545, endMin: 550, price: 10200, vwap: 10105, pctAbove: 0.94 });
  const far = vwapSignal({ bars: UP, nowMs: at(9, 30) });
  assert.equal(far.status, 'waiting');
  assert.match(far.reason, /2\.05% 위 \(2% 넘게 달아남, 추격 안 함\)/);
  assert.equal(vwapSignal({ bars: UP, nowMs: at(9, 30), maxAbovePct: 3 }).status, 'triggered', '한도를 넓히면 신호');
  const weak = vwapSignal({ bars: FADE, nowMs: at(9, 16) });
  assert.equal(weak.status, 'waiting');
  assert.match(weak.reason, /09:10 봉 종가가 VWAP 아래/);
  assert.equal(vwapSignal({ bars: FADE, nowMs: at(9, 11) }).status, 'waiting', '09:05 봉 10,250 도 거래 많은 첫 봉 평균보다 아래');
});

test('VWAP 은 마지막 완성 5분봉까지만 (안 끝난 1분봉·같은 봉 두 번은 안 셈)', () => {
  const dup = [...UP.slice(0, 10), ...UP.slice(0, 10), b1(550, 10200, 99999, 10200, 99999, 1e9)]; // 09:10 1분봉 = 아직 안 끝난 봉
  const s = vwapSignal({ bars: dup, nowMs: at(9, 10, 30) });
  assert.equal(s.trigger.vwap, 10105, '중복·안 끝난 봉이 VWAP 을 안 바꿈');
  const zero = UP.slice(0, 10).map((b) => ({ ...b, v: 0 }));
  assert.equal(vwapSignal({ bars: zero, nowMs: at(9, 12) }).status, 'no-data');
});

const control = () => ({ ...PRESETS[0].rules, filters: { ...PRESETS[0].rules.filters, stockMoodMin: null } });
const vwapRules = () => {
  const r = JSON.parse(JSON.stringify(control()));
  r.entry = { ...r.entry, setup: 'vwap', vwapMaxPct: 2 };
  return r;
};

test('규칙표: vwap 은 vwapMaxPct 가 필요, vwapMaxPct 는 vwap 일 때만, 설명·할 수 있는 일에 나옴', () => {
  assert.ok(validateRules(vwapRules()).ok);
  assert.deepEqual(setupOf(vwapRules()), { setup: 'vwap', vwapMaxPct: 2, key: 'vwap2' });
  const r1 = vwapRules();
  delete r1.entry.vwapMaxPct;
  assert.match(validateRules(r1).problems.join(' '), /vwapMaxPct 가 있어야/);
  const r2 = JSON.parse(JSON.stringify(control()));
  r2.entry.vwapMaxPct = 2;
  assert.match(validateRules(r2).problems.join(' '), /vwap 일 때만/);
  const r3 = vwapRules();
  r3.entry.vwapMaxPct = 20;
  assert.match(validateRules(r3).problems.join(' '), /0\.5~10/);
  assert.ok(describeRules(vwapRules()).some((l) => l.includes('VWAP 자리 확인') && l.includes('2% 이하')));
  assert.match(CAPABILITIES, /vwap = VWAP 자리 확인/);
});

const marketAt = (nowMs) => ({ stock: { at: nowMs - 60_000, mood: { score: 40 }, candidates: [{ symbol: '111111', name: '가', warnings: [] }] }, brief: null });
const QUOTES = new Map([['111111', { price: 10400, base: 10000 }]]);
const sigMap = (sig) => new Map([['vwap2', new Map([['111111', sig]])]]);

test('엔진: VWAP 쌍둥이는 신호가 있어야 사고, 자료 없음·추격·오래된 신호는 이유를 남김', () => {
  const run = (nowMs, signals) => decideTick({ rules: vwapRules(), ledger: newLedger(10_000_000), positions: [], quotes: QUOTES, market: marketAt(nowMs), nowMs, signals });
  assert.match(run(at(9, 20)).skipped[0].why, /분봉 자료 없음 \(VWAP 판단 불가\)/);
  assert.match(run(at(9, 30), sigMap(vwapSignal({ bars: UP, nowMs: at(9, 30) }))).skipped[0].why, /^VWAP: VWAP 보다 2\.05% 위/);
  const ok = run(at(9, 20), sigMap(vwapSignal({ bars: UP, nowMs: at(9, 20) })));
  assert.equal(ok.buys.length, 1);
  assert.match(ok.buys[0].reason, /^VWAP 위 \+1\.03% \(09:15 봉\), 등락률 4%/);
  assert.deepEqual(ok.buys[0].setup, { kind: 'vwap2', barStartMin: 555, ageMin: 0, vwap: 10146, pctAbove: 1.03 });
  const stale = setupGate(vwapRules(), vwapSignal({ bars: UP, nowMs: at(9, 20) }), at(9, 35));
  assert.match(stale.why, /15분 지남/);
});

test('하루 기록 → 다시 돌려 보기: VWAP 신호가 맞았던 판단 번호에서만 산다 (미래를 안 봄)', () => {
  const rec = newDayRecord(DAY);
  for (let i = 0; i < 6; i += 1) {
    const nowMs = tickMs(DAY, i); // 09:05 ~ 09:30
    recordTick(rec, { nowMs, market: marketAt(nowMs), quotes: QUOTES, members: [], signals: sigMap(vwapSignal({ bars: UP, nowMs })) });
  }
  assert.deepEqual(rec.setups.vwap2['111111'], { ok: [1, 2, 3, 4] }); // 09:10~09:25 판단 (09:05 = 봉 1개, 09:30 = 2% 넘게 위)
  const r = replayRules(vwapRules(), [rec]);
  assert.equal(r.buys.length, 1);
  assert.equal(r.trips[0].buyAt, tickMs(DAY, 1)); // 09:10 판단
  // 한도가 다른 규칙표(vwap3)는 그날 계산한 신호가 없으니 안 산다
  const other = vwapRules();
  other.entry.vwapMaxPct = 3;
  assert.equal(replayRules(other, [rec]).buys.length, 0);
});

test('VWAP 쌍둥이 2명: 원본 지금 규칙표 + 사는 순간만, 대조군은 이름으로. 원본에 orb 가 있으면 안 만든다', () => {
  assert.ok(ROSTER_ADDITIONS.some((r) => r.id === 'stk-control-vwap'));
  const members = [
    { id: 'stk-theme-leader', name: '테마 대장주 단타', presetId: 'stk-theme-leader', rules: PRESETS[0].rules, rulesVersion: 2, active: true },
    { id: 'stk-1700000000000', name: '대조군: 분위기 무시', presetId: 'stk-theme-leader', rules: control(), rulesVersion: 3, active: true },
  ];
  const before = JSON.stringify(members.map((m) => m.rules));
  const add = rosterAdditions(members, 1000);
  const tl = add.find((m) => m.id === 'stk-theme-leader-vwap');
  const ctl = add.find((m) => m.id === 'stk-control-vwap');
  for (const m of [tl, ctl]) {
    assert.equal(m.active, true);
    assert.equal(m.rules.entry.setup, 'vwap');
    assert.equal(m.rules.entry.vwapMaxPct, VWAP_DEFAULT_MAX_PCT);
    assert.match(m.reason, /VWAP 자리 확인 쌍둥이/);
  }
  assert.equal(tl.twinOf, 'stk-theme-leader');
  assert.equal(tl.rules.filters.stockMoodMin, 45, '원본의 분위기 조건 그대로 (한 가지만 다르게)');
  assert.deepEqual(tl.rules.exit, PRESETS[0].rules.exit, '팔기 그대로');
  assert.equal(ctl.twinOf, 'stk-1700000000000');
  assert.equal(ctl.rules.filters.stockMoodMin, null);
  assert.equal(JSON.stringify(members.map((m) => m.rules)), before, '원본 규칙표 안 바뀜');
  const orbSrc = [{ ...members[1], rules: { ...control(), entry: { ...control().entry, windowStart: '09:15', setup: 'orb', orMinutes: 15, minVolumeX: 0 } } }];
  assert.ok(!rosterAdditions(orbSrc, 1000).some((m) => m.id === 'stk-control-vwap'));
  assert.equal(rosterAdditions([...members, ...add], 2000).filter((m) => m.id.endsWith('-vwap')).length, 0, '한 번만');
});

test('개선 루프에 넘기는 직원 정보: 쌍둥이 원본 id·만든 시각', () => {
  const [m] = reviewMembers([{ id: 'stk-control-vwap', name: 'x', active: true, rules: vwapRules(), twinOf: 'stk-1', rosterAddedAt: 123, createdAt: 99 }]);
  assert.equal(m.twinOf, 'stk-1');
  assert.equal(m.createdAt, 123);
  const [o] = reviewMembers([{ id: 'a', name: 'a', rules: control() }]);
  assert.equal(o.twinOf, null);
  assert.equal(o.createdAt, null);
});
