// 국내 주식 매매 공개 입구 (노트북 프로그램용). Firebase·Next.js 를 가져오지 않는 순수 계산과 파일 읽기만.
// 지금 쓰는 곳: improve/agent (노트북 mpc-improve — 매일 개선 계산). improve/core/laptop.mjs 연결선을 거쳐서만 가져간다.
// 이 파일이나 여기서 가져오는 stocktrade 맨 위 파일이 바뀌면 ops 업데이트가 mpc-improve 도 재시작한다 (ops/agent/src/plan.js).

export { COLLECTIONS as STOCK_COLLECTIONS, WORKER_ONLINE_MS, describeRules, validateRules } from './protocol.mjs';
export { MIN_REPLAY_DAYS, missedReport, replayFidelity, replayRules } from './replay.mjs';
export { KEEP_DAYS, REVIEW_DIR, keepFrom, readReview, reviewDir, reviewMembers } from './review.mjs';
export { reactionReport } from './react.mjs'; // 수혜주 반응표 (2026-12-27, 디지스트 0-D)

import { WORKER_ONLINE_MS } from './protocol.mjs';

// mpc_stk_status/worker 문서 → 화면·디지스트에 보여 줄 상태 (사이트 getWorkerStatus 와 같은 모양)
export function workerStatusOf(s, now = Date.now()) {
  if (!s) return { online: false };
  return {
    online: Boolean(s.lastSeenAt && now - s.lastSeenAt < WORKER_ONLINE_MS),
    lastSeenAt: s.lastSeenAt || null,
    code: s.code || null, // 켤 때의 git 커밋 (2026-12-26~)
    lastTick: s.lastTick || null,
    session: s.session || null,
    errors: (s.errors || []).slice(0, 8),
    dailybt: s.dailybt || null, // 하루봉 과거 시험 자동 실행 (2026-12-30, worker/src/dailyjob.js)
  };
}
