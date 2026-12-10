// 비서 모듈 ↔ 공용 코드·다른 모듈 연결선 (서버용). 비서 모듈은 바깥 코드를 이 파일로만 가져다 쓴다.
//
// 공용 코드(lib/)의 함수 이름이나 사용법이 바뀌면 이 파일 하나만 고치면 된다.
// 비서 모듈의 다른 파일에서 '../../lib/...' 처럼 직접 가져오면 scripts/check-module-boundaries.mjs 가 빌드를 막는다.

export { callClaude, ClaudeError, MODELS, webSearchTool } from '../../lib/claude';
export { guarded, httpError, readJson } from '../../lib/http';
export { requireDb } from '../../lib/firebase';
export { isValidPasscode } from '../../lib/passcode';

// 공용 직원 부서(투자운영사업부 등): 부서 목록, 직원 목록, 업무 지시(직원 채팅과 같은 함수)
export { departments } from '../../lib/departments';
export { getDepartmentSettings, getMember, getMessages, listMembers } from '../../lib/members';
export { runMemberTask } from '../../lib/memberTask';

// 마케팅사업부 (marketing/ 모듈) — 공개 입구만 쓴다.
export { askMarketingMember, listTeam as listMarketingTeam } from '../../marketing/index.js';

// 회사 게시판 (board/ 모듈) — 공개 입구만 쓴다. 부서에 전달한 명령의 결과를 올린다.
export { publishPost } from '../../board/index.js';
