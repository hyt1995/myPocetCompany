// 노트북이 잠들었다 깨도 예약이 제때 (2026-12-28): waitUntil 은 최대 1분씩 기다리며 벽시계로 다시 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitUntil } from '../collector/src/wallclock.js';

// 가짜 시계: set 은 '켜져 있던 시간' 기준 (리눅스 Node 타이머처럼), sleep 은 벽시계만 앞으로 (절전)
function fakeClock(start) {
  let wall = start;
  let q = [];
  return {
    now: () => wall,
    set: (fn, ms) => { const h = { fn, left: ms }; q.push(h); return h; },
    clear: (h) => { q = q.filter((x) => x !== h); },
    sleep: (ms) => { wall += ms; },
    awake: (ms) => {
      let rest = ms;
      while (q.length) {
        const h = q.reduce((a, b) => (a.left <= b.left ? a : b));
        if (h.left > rest) break;
        rest -= h.left; wall += h.left;
        for (const x of q) x.left -= h.left;
        q = q.filter((x) => x !== h);
        h.fn();
      }
      for (const x of q) x.left -= rest;
      wall += rest;
    },
  };
}

test('waitUntil: 밤새 잠들었다 깨면 지난 예약이 1분 안에 한 번 (16:00 에 건 내일 08:30 수집)', () => {
  const H = 3600_000;
  const c = fakeClock(0);
  const fired = [];
  waitUntil(16.5 * H, () => fired.push(c.now()), c); // 16.5시간 뒤 예약
  c.awake(8 * H);
  c.sleep(8 * H); // 벽시계로는 16시간 지남
  c.awake(40 * 60_000); // 깨어나 40분 → 벽시계 16시간 40분, 예약(16.5시간)은 30분 뒤 제때 (긴 setTimeout 이면 8시간 뒤)
  assert.equal(fired.length, 1);
  assert.ok(fired[0] >= 16.5 * H && fired[0] <= 16.5 * H + 60_000, String(fired[0]));
  // 잠들어 있는 동안 예약 시각이 지나도 깨어난 뒤 1분 안
  const d = fakeClock(0);
  let t = null;
  waitUntil(2 * H, () => { t = d.now(); }, d);
  d.awake(30 * 60_000);
  d.sleep(5 * H);
  d.awake(2 * 60_000);
  assert.ok(t != null && t <= 5.5 * H + 60_000);
  // 안 잠들면 정확히 제때, 취소하면 안 돎
  const e = fakeClock(0);
  let n = 0;
  waitUntil(90 * 60_000, () => { n += 1; assert.equal(e.now(), 90 * 60_000); }, e);
  const h = waitUntil(30 * 60_000, () => { n += 100; }, e);
  h.cancel();
  e.awake(3 * H);
  assert.equal(n, 1);
});
