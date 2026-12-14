// 국내 주식 매매 공개 입구 (서버). 다른 모듈은 이 파일로만 주식 매매 자료를 읽고, 규칙표를 바꾼다.
// 지금 쓰는 곳: improve/ (매일 개선 루프 — 손실 원인 분석, 다시 돌려 보기, 전략 수정 제안 카드 승인 → 새 규칙표 버전)

export { getReviewData, getWorkerStatus, saveRules } from './server/data';
export { CAPABILITIES, RULE_FIELDS, describeRules, validateRules } from './protocol.mjs';
export { STOCKS_PATH } from './client';
// 장중 하루 기록으로 다시 돌려 보기 (순수 계산): 개선 루프가 규칙표를 바꿔 본 숫자·놓친 기회를 만든다
export { MIN_REPLAY_DAYS, missedReport, replayFidelity, replayRules } from './replay.mjs';
