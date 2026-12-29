// 전략 규칙표 검사·기본 전략·사이트용 결과·노트북 사본 (외부 연결 없음)
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PRESETS, missingMembers } from '../presets.mjs';
import { strategyView } from '../protocol.mjs';
import { describeRules, validateRules } from '../rules.mjs';
import { checkMembers } from '../worker/src/members.js';
import { migrate } from '../worker/src/migrate.js';
import { fullDue, msUntilKst, msUntilMinute } from '../worker/src/schedule.js';

const H = 3600e3;
const base = () => ({ coins: ['BTC'], timeframe: '1h', entry: { conditions: [{ indicator: 'rsi', op: '<', value: 30 }] }, exit: { stopLossPct: 3, takeProfitPct: 5 } });

test('기본 전략은 모두 검사 통과, 정리해도 그대로, 설명이 나온다', () => {
  assert.equal(new Set(PRESETS.map((p) => p.id)).size, PRESETS.length);
  for (const m of missingMembers([], 0)) {
    assert.deepEqual(validateRules(m.rules).rules, m.rules, m.id);
    assert.ok(describeRules(m.rules).length >= 4);
  }
  assert.deepEqual(missingMembers(PRESETS.slice(1).map((p) => p.id), 0).map((m) => m.id), [PRESETS[0].id]);
});

test('칸 순서가 달라도 같은 전략이면 같은 글자 (Firestore 는 칸 순서를 안 지킨다)', () => {
  const r = base();
  const mixed = { exit: { takeProfitPct: 5, stopLossPct: 3 }, timeframe: '1h', entry: { conditions: [{ value: 30, op: '<', params: { period: 14 }, indicator: 'rsi' }], logic: 'all' }, coins: ['BTC'] };
  assert.equal(JSON.stringify(validateRules(r).rules), JSON.stringify(validateRules(mixed).rules));
});

test('잘못된 전략은 저장도 실행도 안 된다', () => {
  const bad = [
    null, {}, { ...base(), leverage: 5 }, { ...base(), coins: [] }, { ...base(), coins: ['BTC', 'BTC'] }, { ...base(), coins: ['btc'] }, { ...base(), timeframe: '1m' },
    { ...base(), exit: { takeProfitPct: 5 } }, { ...base(), exit: { stopLossPct: 3 } }, { ...base(), exit: { stopLossPct: '3', takeProfitPct: 5 } }, { ...base(), exit: { stopLossPct: NaN, takeProfitPct: 5 } },
    ...[{ indicator: 'constructor', op: '<', value: 1 }, { indicator: 'rsi', op: 'eval', value: 1 }, { indicator: 'rsi', op: '<', value: 200 }, { indicator: 'rsi', op: '<', value: null }, { indicator: 'rsi', params: { period: 1.5 }, op: '<', value: 3 }, { indicator: 'price', op: '>', value: { indicator: 'rsi' } }, { indicator: 'buy_z', op: '>', value: { indicator: 'buy_z' } }]
      .map((c) => ({ ...base(), entry: { conditions: [c] } })),
    { ...base(), exit: { stopLossPct: 3, conditions: [{ indicator: 'news_good_min', op: '<', value: 3 }] } },
  ];
  for (const r of bad) assert.equal(validateRules(r).ok, false, JSON.stringify(r));
  const { ok, bad: b } = checkMembers([{ id: 'a', name: 'A', active: true, rules: base() }, { id: 'b', name: 'B', active: true, rules: bad[2] }]);
  assert.deepEqual(ok.map((m) => m.id), ['a']);
  assert.match(b.b, /leverage/);
});

test('사이트용 결과: 상태·과거 시험·모의, 검사 실패 이유', () => {
  const v = strategyView({
    backtest: { made_at: 'x', strategies: { a: { version: 2, n: 5, net_mean: 1, verdict: { verdict: '보류', why: 'w' } } } },
    paper: { made_at: 'y', status: { a: 'running', c: 'off' }, members: [{ id: 'a', status: 'running', version: 2, activated_at: 7, start_at: 9, n: 1, won_sum: 100, verdict: { state: 'pending', label: 'l' }, open: [{ coin: 'KRW-BTC', net: 1 }], recent: [] }] },
    bad: { d: '이유' }, runs: { paper: { at: 1, ok: false, message: 'm' } }, feeds: { CoinDesk: { ok: true } },
  });
  assert.equal(v.members.a.bt.version, 2); assert.equal(v.members.a.paper.activatedAt, 7); assert.equal(v.members.a.paper.open[0].coin, 'BTC');
  assert.equal(v.members.c.status, 'off'); assert.deepEqual(v.members.d, { status: 'bad', why: '이유' });
  assert.equal(v.jobs.paper.ok, false); assert.equal(v.jobs.backtest, null);
  assert.deepEqual(strategyView({ backtest: null, paper: null }).members, {});
});

test('예전 자료 옮기기: 복사만, 이미 있으면 안 덮고, 장부를 못 옮기면 이유를 돌려준다', () => {
  const root = mkdtempSync(join(tmpdir(), 'mig-'));
  const from = join(root, 'old'); const to = join(root, 'new');
  mkdirSync(join(from, 'upbit'), { recursive: true }); mkdirSync(join(from, 'candles'));
  writeFileSync(join(from, 'upbit', 'journal.json'), '{"A":1}'); writeFileSync(join(from, 'candles', 'x.json'), '[]');
  assert.equal(migrate({ from, to }), '');
  assert.equal(readFileSync(join(to, 'upbit', 'journal.json'), 'utf8'), '{"A":1}');
  assert.ok(existsSync(join(to, 'candles', 'x.json')) && existsSync(join(from, 'upbit', 'journal.json')));
  writeFileSync(join(to, 'upbit', 'journal.json'), '{"B":2}');
  migrate({ from, to });
  assert.equal(readFileSync(join(to, 'upbit', 'journal.json'), 'utf8'), '{"B":2}');
  const blocked = join(root, 'blocked'); mkdirSync(blocked); writeFileSync(join(blocked, 'upbit'), '');
  assert.match(migrate({ from, to: blocked }), /실제 주문을 막아요/);
});

test('일정', () => {
  const at = Date.UTC(2026, 11, 26, 20, 0); // 한국 05:00
  assert.equal(msUntilKst(320, at), 20 * 60e3);
  assert.equal(msUntilMinute(3, at), 3 * 60e3);
  assert.equal(fullDue({ fullAt: at - 21 * H, now: at }), true);
  assert.equal(fullDue({ fullAt: at - 3 * H, now: at }), false);
  assert.equal(fullDue({ fullAt: 0, lastFailAt: at - H, now: at }), false);
});

test('최근 최저 종가(donchian_low): N봉 중 가장 낮은 종가, 규칙표 검사 통과', async () => {
  const { series } = await import('../indicators.mjs');
  const { validateRules } = await import('../rules.mjs');
  const c = [5, 3, 4, 6, 2].map((close, i) => ({ time: i, open: close, high: close, low: close, close, volume: 1 }));
  assert.deepEqual(series(c, { indicator: 'donchian_low', params: { period: 3 } }).slice(2), [3, 3, 2]);
  assert.ok(validateRules({ coins: ['BTC'], timeframe: '1d', entry: { logic: 'all', conditions: [{ indicator: 'price', op: '<=', value: { indicator: 'donchian_low', params: { period: 10 } } }] }, exit: { stopLossPct: 5, maxHoldHours: 72 } }).ok);
});
