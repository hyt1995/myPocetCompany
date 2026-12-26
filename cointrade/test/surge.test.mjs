// 거래대금이 갑자기 늘어난 코인 (외부 연결 없음)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addFeatures } from '../features.mjs';
import { caughtBy } from '../movers.mjs';
import { PRESETS } from '../presets.mjs';
import { hasBacktest, validateRules } from '../rules.mjs';
import { scanSurge, surgeCoins } from '../surge.mjs';
import { runPaper } from '../worker/src/paper-cli.js';
import { runSurge } from '../worker/src/surge-cli.js';

const M = 60e3; const H = 3600e3; const D = 24 * H; const M5 = 5 * M;
const DAY0 = Date.UTC(2026, 11, 27); const T = DAY0 + 5 * H;
const tk = (coin, acc, price, day24 = 1440e6, at = T) => ({ market: `KRW-${coin}`, acc_trade_price: acc, acc_trade_price_24h: day24, trade_price: price, trade_timestamp: at, signed_change_rate: 0.03 });
const base = [tk('AAA', 1e9, 100), tk('BBB', 1e9, 100), tk('CCC', 1e9, 100), tk('DDD', 1e9, 100), tk('USDT', 1e9, 100)];

test('급증: 거래대금 5배 + 2억 + 값 상승이 모두 맞을 때만, 같은 급증은 한 번만', () => {
  const a = scanSurge({}, base, T);
  assert.equal(a.compared, false); assert.equal(a.fresh.length, 0);
  const next = [tk('AAA', 1.3e9, 103, 1.7e9), tk('BBB', 1.3e9, 99, 1.7e9), tk('CCC', 1.05e9, 105, 1.5e9), tk('DDD', 1.3e9, 103, 1e11), tk('USDT', 1.9e9, 103, 2.3e9)];
  const b = scanSurge(a.log, next, T + 10 * M);
  assert.deepEqual(b.fresh.map((s) => s.coin), ['AAA'], '내린 것·돈이 작은 것·원래 많이 거래되는 것·테더 제외');
  assert.equal(b.fresh[0].at, T + 10 * M); assert.ok(b.fresh[0].x > 25 && b.fresh[0].x < 35); assert.equal(b.fresh[0].day, 3);
  const c = scanSurge(b.log, [tk('AAA', 1.9e9, 110, 2.3e9)], T + 20 * M);
  assert.equal(c.fresh.length, 0); assert.equal(c.log.signals.length, 1);
  assert.equal(scanSurge(a.log, next, T + 40 * M).compared, false, '노트북이 꺼져 있었으면 새로 모은다');
  assert.throws(() => scanSurge({}, { error: 1 }, T), /형식/);
});

test('급증: 09:00 에 누적이 0 으로 돌아가도 놓치거나 헛것을 잡지 않는다', () => {
  const a = scanSurge({}, [tk('AAA', 9e9, 100), tk('BBB', 9e9, 100)], DAY0 - 5 * M);
  const stale = [tk('AAA', 9e9, 100, 9e9, DAY0 - M), tk('BBB', 9e9, 105, 9e9, DAY0 - M)];
  const b = scanSurge(a.log, stale, DAY0 + 5000);
  assert.equal(b.fresh.length, 0, '09:00 직후 어제 누적');
  const c = scanSurge(b.log, [tk('AAA', 5e8, 104, 2e9, DAY0 + 4 * M), tk('BBB', 9e9, 105, 9e9, DAY0 - M)], DAY0 + 5 * M);
  assert.deepEqual(c.fresh.map((s) => s.coin), ['AAA']);
});

test('볼 코인: 전략이 시작한 뒤 발견된 것만, 필요한 기간만', () => {
  const s = [{ coin: 'A', at: T - 1 }, { coin: 'B', at: T + 1 }, { coin: 'B', at: T + D }];
  assert.deepEqual(surgeCoins(s, { startAt: T, maxHoldHours: 6 }), [{ symbol: 'B', since: T + 1, until: T + 3 * D + 6 * H }]);
});

test('규칙 검사: 자동 선택은 발견 뒤에만 사게 강제한다', () => {
  const p = PRESETS.filter((x) => x.group === '급증');
  assert.equal(p.length, 5);
  for (const x of p) { assert.equal(validateRules(x.rules).ok, true, x.id); assert.equal(hasBacktest(x.rules), false); }
  const r = p[1].rules; const bad = (o) => assert.equal(validateRules({ ...r, ...o }).ok, false, JSON.stringify(o));
  bad({ coins: ['@SURGE', 'BTC'] }); bad({ coins: ['@OTHER'] }); bad({ timeframe: '1d' });
  bad({ entry: { logic: 'any', conditions: r.entry.conditions } });
  bad({ entry: { logic: 'all', conditions: r.entry.conditions.slice(1) } });
  bad({ entry: { logic: 'all', conditions: [{ indicator: 'surge_min', op: '>=', value: 5 }] } });
  bad({ exit: { stopLossPct: 3, trailingStopPct: 4 } });
  bad({ exit: { ...r.exit, conditions: [{ indicator: 'surge_min', op: '<=', value: 5 }] } });
});

test('지표: 급증 뒤 시간은 발견 전에는 없고, 오늘 오른 폭은 09:00 기준', () => {
  const c = Array.from({ length: 24 }, (_, i) => ({ time: DAY0 - H + i * M5, open: 100 + i, high: 101 + i, low: 99 + i, close: 101 + i, volume: 1 }));
  const x = addFeatures(c, '5m', { surge: [{ at: DAY0 + 2 * M }] }).map((k) => k.x);
  assert.equal(x[11].surge_min, null); assert.equal(x[12].surge_min, 3);
  assert.equal(x[5].day_pct, null, '하루 중간부터 있는 날'); assert.ok(Math.abs(x[13].day_pct - (114 / 112 - 1) * 100) < 1e-9);
});

test('오른 코인 화면: 급증으로 찾은 코인은 본 것으로', () => {
  const ms = [{ active: true, rules: PRESETS.find((p) => p.id === 'coin_surge_early_5m').rules }];
  assert.equal(caughtBy('AAA', ms, null, T, []).watching, false);
  assert.equal(caughtBy('AAA', ms, null, T, [{ coin: 'AAA', at: T - H }]).watching, true);
});

test('실행 전체: 찾기 → 발견 뒤에만 사고 판다, 지난 코인 시세는 다시 안 받는다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'surge-'));
  const rules = PRESETS.find((p) => p.id === 'coin_surge_now_5m').rules;
  writeFileSync(join(dataDir, 'members.json'), JSON.stringify([{ id: 's', name: '급증', active: true, control: true, activatedAt: 1, rulesVersion: 1, rules }]));
  let asked = [];
  const px = (t) => 100 + Math.max(0, Math.min(20, (t - T) / M5)) - Math.max(0, (t - T - 2 * H) / M5); // T 부터 오르다가 2시간 뒤부터 내림
  const getUpbitJson = async (url) => {
    if (url.includes('ticker')) return tick;
    const u = new URL(url); asked.push(u.searchParams.get('market'));
    const to = Date.parse(u.searchParams.get('to')); const out = [];
    for (let t = Math.ceil(to / M5) * M5 - M5; out.length < 200 && t >= T - 4 * D; t -= M5) out.push({ candle_date_time_utc: new Date(t).toISOString().slice(0, 19), opening_price: Math.max(px(t), 1), high_price: Math.max(px(t), px(t + M5), 1), low_price: Math.max(Math.min(px(t), px(t + M5)), 1), trade_price: Math.max(px(t + M5), 1), candle_acc_trade_volume: 1 });
    return out;
  };
  const o = { dataDir, getUpbitJson, log: () => {}, sleepMs: 0, getBinance: async () => { throw new Error('안 불러야 함'); } };
  let tick = base;
  assert.equal((await runPaper({ ...o, now: T - 5 * M })).running, 1, '급증이 없어도 실패가 아님');
  assert.match((await runSurge({ ...o, now: T })).message, /모으는 중/);
  tick = [tk('AAA', 1.3e9, 103, 1.7e9), ...base.slice(1)];
  const at = T + 10 * M + 5000;
  assert.match((await runSurge({ ...o, now: at })).message, /AAA/);
  await runPaper({ ...o, now: T + 5 * H });
  assert.deepEqual([...new Set(asked)], ['KRW-AAA']);
  const read = () => JSON.parse(readFileSync(join(dataDir, 'coinpaper', 'summary.json'), 'utf8'));
  const m = read().members[0];
  assert.equal(m.n, 1); assert.ok(m.recent[0].entryAt > at && m.recent[0].entryAt - at < 2 * M5);
  assert.equal(m.recent[0].reason, '따라가는 손절');
  assert.ok(Math.abs(m.recent[0].net - ((m.recent[0].exit / m.recent[0].entry) * 0.996 - 1) * 100) < 0.05, '비용 왕복 0.4%');
  assert.match(read().note, /AAA/);
  await runPaper({ ...o, now: T + 5 * D });
  asked = [];
  await runPaper({ ...o, now: T + 6 * D });
  assert.equal(asked.length, 0); assert.equal(read().members[0].n, 1);
});
