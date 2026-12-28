// 노트북이 잠들었다 깨도 예약이 제때 (2026-12-28). Node 타이머는 리눅스에서 '켜져 있던 시간'만 센다 (절전 중 멈춤) →
// 16:00 에 건 내일 08:30 예약은 밤새 8시간 잠들면 16:30 에야 돈다 (그날 현황판 자료 없음 → 주식 직원이 '장중 자료 없음'으로 안 삼).
// 한 번에 최대 1분만 기다리고 벽시계(Date.now)로 다시 확인한다. 지난 예약은 깨어난 뒤 1분 안에 한 번 돈다. cancel() 로 취소.
export function waitUntil(atMs, fn, { now = Date.now, set = setTimeout, clear = clearTimeout, chunkMs = 60_000 } = {}) {
  let handle = null;
  let done = false;
  const step = () => {
    if (done) return;
    const left = atMs - now();
    if (left <= 0) {
      done = true;
      fn();
      return;
    }
    handle = set(step, Math.min(left, chunkMs));
  };
  step();
  return { cancel: () => { done = true; if (handle != null) clear(handle); } };
}
