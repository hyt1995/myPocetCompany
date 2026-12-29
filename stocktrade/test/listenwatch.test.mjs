import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARKET_STALE_MIN, RECONNECT_GAP_MIN, marketWatch, reconnectOutcome, resubscribeDelayMs } from '../listenwatch.mjs';

// 2026-12-29 (화) 한국 시간 hh:mm → ms
const at = (hhmm) => Date.parse(`2026-12-29T${hhmm}:00+09:00`);

test('장중 현황판이 25분 넘게 오래되면 다시 연결 (12/29: 어제 16:00 자료로 하루 종일)', () => {
  const w = marketWatch({ stockAt: Date.parse('2026-12-28T16:00:00+09:00'), nowMs: at('09:25'), open: true });
  assert.equal(w.check, true);
  assert.equal(w.stale, true);
  assert.equal(w.reconnect, true);
  assert.ok(w.ageMin > 17 * 60);
});

test('새 자료면 안 함, 자료가 아예 없으면 오래된 것으로 봄', () => {
  assert.equal(marketWatch({ stockAt: at('10:00'), nowMs: at('10:05'), open: true }).stale, false);
  assert.equal(marketWatch({ stockAt: at('10:00'), nowMs: at('10:00') + MARKET_STALE_MIN * 60000, open: true }).stale, false);
  const none = marketWatch({ stockAt: null, nowMs: at('10:05'), open: true });
  assert.equal(none.stale, true);
  assert.equal(none.ageMin, null);
});

test('장 전·장 끝·휴장일에는 보지 않음 (08:30 자료를 09:05 에 보고 끊지 않게)', () => {
  const old = Date.parse('2026-12-28T16:00:00+09:00');
  assert.equal(marketWatch({ stockAt: old, nowMs: at('09:05'), open: true }).check, false);
  assert.equal(marketWatch({ stockAt: old, nowMs: at('15:20'), open: true }).check, false);
  assert.equal(marketWatch({ stockAt: old, nowMs: at('11:00'), open: false }).reconnect, false);
});

test('다시 연결은 20분에 한 번까지 (mpc-market 이 정말 멈춘 날 읽기 보호)', () => {
  const old = Date.parse('2026-12-28T16:00:00+09:00');
  const first = at('10:00');
  assert.equal(marketWatch({ stockAt: old, nowMs: first + 5 * 60000, open: true, lastReconnectAt: first }).reconnect, false);
  assert.equal(marketWatch({ stockAt: old, nowMs: first + RECONNECT_GAP_MIN * 60000, open: true, lastReconnectAt: first }).reconnect, true);
  // 하루(09:20~15:15) 최대 횟수
  let last = 0;
  let n = 0;
  for (let t = at('09:20'); t <= at('15:15'); t += 5 * 60000) {
    const w = marketWatch({ stockAt: old, nowMs: t, open: true, lastReconnectAt: last });
    if (w.reconnect) {
      n += 1;
      last = t;
    }
  }
  assert.ok(n <= 18, `하루 다시 연결 ${n}번`);
});

test('다시 연결 결과: 새 자료면 리스너 멈춤, 그대로면 mpc-market 확인', () => {
  const now = at('10:00');
  const ok = reconnectOutcome({ beforeAt: Date.parse('2026-12-28T16:00:00+09:00'), afterAt: at('09:55'), nowMs: now });
  assert.equal(ok.ok, true);
  assert.match(ok.message, /리스너가 멈춰/);
  const same = reconnectOutcome({ beforeAt: at('08:30'), afterAt: at('08:30'), nowMs: now });
  assert.equal(same.ok, false);
  assert.match(same.message, /mpc-market/);
  // 새로 받았지만 그것도 오래된 자료 → mpc-market 쪽 문제
  assert.equal(reconnectOutcome({ beforeAt: at('08:00'), afterAt: at('08:30'), nowMs: now }).ok, false);
});

test('리스너 오류 뒤 다시 붙이는 간격 1·2·4·8·15분', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((f) => resubscribeDelayMs(f) / 60000), [1, 2, 4, 8, 15, 15]);
});
