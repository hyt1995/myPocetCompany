// 시장 현황판 모듈 ↔ 공용 코드 연결선 (서버용). 이 모듈은 공용 코드를 이 파일로만 가져다 쓴다.
// AI 비용(Claude·퍼플렉시티)은 회사 전체 장부·하루 한도(킬 스위치)를 같이 쓴다.

export { callClaude, chargeExternal, checkAiBudget, ClaudeError, MODELS } from '../../lib/claude';
export { PERPLEXITY_SEARCH_USD } from '../../lib/pricing';
export { guarded, httpError, readJson } from '../../lib/http';
export { requireDb } from '../../lib/firebase';

// 회사 게시판 (board/ 모듈) — 공개 입구만. AI 분석을 회사 전체가 본다.
export { publishPost } from '../../board/index.js';
