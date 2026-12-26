// 업비트 코인 매매 모듈 ↔ 공용 코드 연결선 (서버용).
export { guarded, httpError, readJson } from '../../lib/http';
export { requireDb } from '../../lib/firebase';
export { MODELS, callClaude, webSearchTool } from '../../lib/claude'; // 비용 기록·하루 한도는 회사 전체가 같이 쓴다
