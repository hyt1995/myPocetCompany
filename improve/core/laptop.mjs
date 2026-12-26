// 매일 개선 루프 모듈 ↔ 바깥 연결선 (노트북 프로그램 improve/agent 용). Firebase·Next.js 없는 공개 입구만 가져온다.
// 이 파일이나 stocktrade·marketwatch 맨 위 파일이 바뀌면 ops 업데이트가 mpc-improve 를 재시작한다 (ops/agent/src/plan.js APP_DEPS).

// 국내 주식 매매 (stocktrade/laptop.mjs): 노트북 파일의 원자료(14일) 읽기, 직원 요약, 규칙표 검사·설명, 다시 돌려 보기, 상태 모양
export {
  KEEP_DAYS,
  MIN_REPLAY_DAYS,
  STOCK_COLLECTIONS,
  describeRules,
  keepFrom,
  missedReport,
  reactionReport,
  readReview,
  replayFidelity,
  replayRules,
  reviewDir,
  reviewMembers,
  validateRules,
  workerStatusOf,
} from '../../stocktrade/laptop.mjs';

// 시장 현황판 (marketwatch/laptop.mjs): 조사 설정·수집기 상태 문서 → 모양 (읽기만)
export { MARKET_COLLECTIONS, collectorStatusOf, settingsOf } from '../../marketwatch/laptop.mjs';
