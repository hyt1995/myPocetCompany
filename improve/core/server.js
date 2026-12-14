// 매일 개선 루프 모듈 ↔ 바깥 연결선 (서버용). 이 모듈은 공용 코드·다른 모듈을 이 파일로만 가져다 쓴다.

export { guarded, httpError, readJson } from '../../lib/http';
export { requireDb } from '../../lib/firebase';

// 국내 주식 매매 (stocktrade/) — 공개 입구만: 모의 거래·직원 읽기, 승인된 전략 수정 = 새 규칙표 버전
export { getReviewData, getWorkerStatus, saveRules, validateRules, describeRules } from '../../stocktrade/index.js';
// 장중 하루 기록으로 다시 돌려 보기 (순수 계산) — analyze.mjs 에 함수로 넘겨 준다 (analyze 는 다른 모듈을 직접 가져오지 않는다)
export { MIN_REPLAY_DAYS, missedReport, replayFidelity, replayRules } from '../../stocktrade/index.js';

// 시장 현황판 (marketwatch/) — 공개 입구만: 조사 설정 읽기·새 버전, 수집기 상태, 최신 AI 분석의 research_gaps
export { getLatest, getSettingsDoc, saveSettings, getCollectorStatus, cleanSettings } from '../../marketwatch/index.js';
