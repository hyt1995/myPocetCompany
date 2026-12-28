// 언제 돌릴지 (순수 함수, 한국 시간)
const MIN = 60e3; const H = 3600e3; const DAY = 86400e3;
export const FULL_BACKTEST_AT = 5 * 60 + 20; // 05:20
export const PAPER_MINUTES = [3, 18, 33, 48]; // 모의 계산 15분마다 (봉이 끝난 뒤)
export const MOVERS_MINUTE = 8; // 오른 코인 분석 매시간 :08
export const NEWS_EVERY_MS = 3 * MIN;
export const SURGE_EVERY_MS = 5 * MIN; // 급증 코인 찾기
export const SURGE_BT_AT = 5 * 60 + 50; // 05:50 급증 전략 과거 시험 (5분봉 받기 → 계산)
export const msUntilStep = (step, now) => step - (now % step);

export const msUntilKst = (minuteOfDay, now) => { const t = (now + 9 * H) % DAY; return (minuteOfDay * MIN - t + DAY) % DAY || DAY; };
export const msUntilMinute = (minute, now) => (minute * MIN - (now % H) + H) % H || H;
// 전체 과거 시험을 해야 하나: 마지막 전체 시험이 20시간 넘었고, 실패한 지 6시간 안이 아니면
export const fullDue = ({ fullAt = 0, lastFailAt = 0, now }) => now - fullAt > 20 * H && now - lastFailAt > 6 * H;
// 급증 시험용 5분봉을 받아야 하나: 마지막으로 받은 지 20시간 넘었거나, 다 못 받았으면 30분 뒤 이어서. 실패한 지 6시간 안이면 쉼
export const surgeFetchDue = ({ at = 0, complete = false, lastFailAt = 0, now }) => now - lastFailAt > 6 * H && (now - at > 20 * H || (!complete && now - at > 30 * MIN));

// 노트북이 잠들었다 깨도 예약이 제때 (2026-12-28). Node 타이머는 리눅스에서 '켜져 있던 시간'만 센다 (절전 중 멈춤) →
// 긴 setTimeout 하나 대신 최대 1분씩 기다리며 벽시계로 다시 확인. 지난 예약은 깨어난 뒤 1분 안에 한 번 돈다. cancel() 로 취소.
export function waitUntil(atMs, fn, { now = Date.now, set = setTimeout, clear = clearTimeout, chunkMs = MIN } = {}) {
  let handle = null;
  let done = false;
  const step = () => {
    if (done) return;
    const left = atMs - now();
    if (left <= 0) { done = true; fn(); return; }
    handle = set(step, Math.min(left, chunkMs));
  };
  step();
  return { cancel: () => { done = true; if (handle != null) clear(handle); } };
}
