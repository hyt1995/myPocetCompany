// 보유 중 손절·익절 1분 확인 테스트 (외부 연결 없음)
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { simulate } from '../backtest.mjs';
import { paperMember } from '../paper.mjs';
import { TIMEFRAME_MS } from '../rules.mjs';
import { WATCH_REASONS, checkWatch, levelsOf, pruneExits, watchItems, watchStats } from '../watch.mjs';
import { readJson, writeJson } from '../worker/src/store-json.js';
import { runWatch, watchPaths } from '../worker/src/watch.js';

const H = 3600e3;
const T0 = Date.UTC(2026, 0, 1);
const always = { indicator: 'price', params: {}, op: '>', value: 0 };
const rules = { coins: ['BTC'], timeframe: '1h', entry: { logic: 'all', conditions: [always] }, exit: { stopLossPct: 5, takeProfitPct: 20 } };
const bar = (i, open, high, low, close) => ({ time: T0 + i * H, open, high, low, close, volume: 1 });
// 0: 사는 조건 → 1 시가 100 에 삼 → 2 저가 90 (손절가 95)
const C = [bar(0, 100, 101, 99, 100), bar(1, 100, 102, 99, 101), bar(2, 101, 101, 90, 92), bar(3, 92, 93, 91, 92)];

test('손절가·익절가: 고정 손절과 앞 봉까지 최고가의 따라가는 손절 중 높은 것', () => {
  assert.deepEqual(levelsOf({ stopLossPct: 5, takeProfitPct: 10 }, 100), { stop: 95, take: 110.00000000000001, trailing: false });
  const l = levelsOf({ stopLossPct: 10, trailingStopPct: 5 }, 100, 120);
  assert.equal(l.stop, 114); assert.equal(l.trailing, true);
  assert.equal(levelsOf({}, 100).stop, null);
});

test('simulate: 1분 확인 기록이 있으면 그 보유분은 봉 저가 대신 그 값·시각에 판다', () => {
  const plain = simulate(rules, C, { symbol: 'BTC' }).trades[0];
  assert.deepEqual([plain.entry, plain.exit, plain.reason], [100, 95, '손절']);
  const ev = { symbol: 'BTC', entryAt: C[1].time, entry: 100, at: C[2].time + 7 * 60e3, price: 93, reason: WATCH_REASONS.stop };
  const t = simulate(rules, C, { symbol: 'BTC', exits: [ev] }).trades[0];
  assert.deepEqual([t.exit, t.exitAt, t.reason], [93, ev.at, WATCH_REASONS.stop]);
  const other = simulate(rules, C, { symbol: 'BTC', exits: [{ ...ev, entryAt: C[0].time }] }).trades[0];
  assert.equal(other.exit, 95, '다른 보유분 기록은 안 씀');
});

test('simulate: 지금 도는 봉에서 판 것은 봉이 끝나기 전에도 거래로 잡히고, 봉이 끝난 뒤와 같다', () => {
  const ev = { symbol: 'BTC', entryAt: C[1].time, entry: 100, at: C[2].time + 7 * 60e3, price: 93, reason: WATCH_REASONS.stop };
  const during = simulate(rules, C.slice(0, 2), { symbol: 'BTC', exits: [ev] });
  const after = simulate(rules, C.slice(0, 3), { symbol: 'BTC', exits: [ev] });
  assert.equal(during.open, null);
  assert.deepEqual(during.trades, after.trades);
  const none = simulate(rules, C.slice(0, 2), { symbol: 'BTC' });
  assert.equal(none.open.entryAt, C[1].time); assert.equal(none.open.high, 102);
});

test('simulate: 마지막 봉에서 사는 조건이 맞으면 pending (지금 봉 시가에 산 것), 그 봉 안에서 판 것도 같게', () => {
  const r = simulate(rules, C.slice(0, 1), { symbol: 'BTC' });
  assert.deepEqual(r.pending, { symbol: 'BTC', entryAt: C[1].time });
  assert.equal(simulate(rules, C.slice(0, 1), { symbol: 'BTC', noBuy: [{ from: 0, to: null }] }).pending, null, '안 사는 동안은 없음');
  const ev = { symbol: 'BTC', entryAt: C[1].time, entry: 100, at: C[1].time + 30 * 60e3, price: 94, reason: WATCH_REASONS.stop };
  const during = simulate(rules, C.slice(0, 1), { symbol: 'BTC', exits: [ev] }).trades;
  const after = simulate(rules, C.slice(0, 2), { symbol: 'BTC', exits: [ev] }).trades;
  assert.equal(during.length, 1);
  assert.deepEqual(during, after);
});

test('1분 확인: 지금 도는 봉의 저가가 손절가에 닿으면 지금 값에 판 것으로, 한 번만', () => {
  const items = watchItems({ id: 'a', runKey: 'k', rules: { ...rules, exit: { stopLossPct: 5, trailingStopPct: 8 } }, open: [{ symbol: 'BTC', entryAt: C[1].time, entry: 100, high: 110, lastAt: C[1].time }], pending: [{ symbol: 'ETH', entryAt: C[2].time }] });
  assert.equal(items.length, 2);
  const now = C[2].time + 5 * 60e3;
  const live = { 'BTC|1h': { time: C[2].time, open: 104, high: 105, low: 101, close: 102 }, 'ETH|1h': { time: C[2].time, open: 50, high: 51, low: 49, close: 50 } };
  const done = new Set();
  const out = checkWatch(items, live, { now, tfMs: TIMEFRAME_MS, done });
  assert.equal(out.length, 1, '따라가는 손절 110×0.92=101.2 에 닿음, ETH 는 안 닿음');
  assert.deepEqual([out[0].symbol, out[0].price, out[0].level, out[0].reason], ['BTC', 102, 101.2, WATCH_REASONS.trail]);
  assert.equal(checkWatch(items, live, { now, tfMs: TIMEFRAME_MS, done }).length, 0, '같은 보유분은 다시 안 씀');
  const ended = checkWatch(items, live, { now: C[3].time + 1, tfMs: TIMEFRAME_MS });
  assert.equal(ended.length, 0, '끝난 봉은 모의 계산이 봉으로 본다');
  const eth = checkWatch(items, { 'ETH|1h': { time: C[2].time, open: 50, high: 51, low: 47.4, close: 47.6 } }, { now, tfMs: TIMEFRAME_MS });
  assert.deepEqual([eth[0].entry, eth[0].price, eth[0].reason], [50, 47.6, WATCH_REASONS.stop], '지금 봉 시가에 산 것은 그 시가로');
  assert.deepEqual(watchItems({ id: 'b', runKey: 'k', rules: { ...rules, exit: { maxHoldHours: 5 } }, open: [{ symbol: 'BTC' }] }), [], '손절·익절이 없으면 안 봄');
});

test('기록 정리·성적: 오래된 것·중복 지우기, 계획한 값보다 몇 % 다르게 팔렸나', () => {
  const e = { id: 'a', runKey: 'k', symbol: 'BTC', entryAt: 1, at: T0, price: 93, level: 95, reason: WATCH_REASONS.stop };
  assert.equal(pruneExits([e, { ...e, at: T0 + 1 }, { ...e, entryAt: 2, at: 0 }], T0 + H).length, 1);
  const s = watchStats([{ symbol: 'BTC', entryAt: 1, reason: WATCH_REASONS.stop }, { symbol: 'BTC', entryAt: 9, reason: '손절' }], [e]);
  assert.deepEqual(s, { n: 1, gap_pct: -2.11 });
});

test('paperMember: 1분 기록을 쓰고 들고 있는 것·pending 을 넘긴다', () => {
  const ev = { id: 'a', runKey: 'k', symbol: 'BTC', entryAt: C[1].time, entry: 100, at: C[2].time + 60e3, price: 93, level: 95, reason: WATCH_REASONS.stop };
  const r = paperMember(rules, { BTC: C }, { startAt: C[1].time, now: C[3].time + H, exits: [ev] });
  assert.equal(r.recent.find((t) => t.entryAt === C[1].time).reason, WATCH_REASONS.stop);
  assert.equal(r.watch.n, 1);
  assert.ok(Array.isArray(r.watch.open) && Array.isArray(r.watch.pending));
});

test('runWatch: 파일의 보유분마다 지금 봉 1개를 받아 기록하고, 같은 것은 다시 안 받는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'watch-'));
  const p = watchPaths(dir);
  const now = C[2].time + 5 * 60e3;
  writeJson(p.items, { at: now, items: watchItems({ id: 'a', runKey: 'k', rules, open: [{ symbol: 'BTC', entryAt: C[1].time, entry: 100, high: 102 }] }) });
  const urls = [];
  const getJsonFn = async (url) => { urls.push(url); return [{ candle_date_time_utc: new Date(C[2].time).toISOString().slice(0, 19), opening_price: 99, high_price: 99, low_price: 94, trade_price: 94.5, candle_acc_trade_volume: 1 }]; };
  const r = await runWatch({ dataDir: dir, now, getJsonFn, sleepMs: 0 });
  assert.equal(r.fired.length, 1);
  assert.match(urls[0], /candles\/minutes\/60\?market=KRW-BTC&count=1/);
  assert.equal(readJson(p.exits, {}).events[0].price, 94.5);
  const again = await runWatch({ dataDir: dir, now: now + 60e3, getJsonFn, sleepMs: 0 });
  assert.deepEqual([again.checked, again.fired.length, urls.length], [0, 0, 1]);
});
