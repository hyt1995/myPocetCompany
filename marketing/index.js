// 마케팅사업부 모듈의 서버용 공개 입구. 다른 모듈(지금은 비서 secretary/)은 이 파일만 가져온다.
//
// listTeam()                         직원 목록 (id, teamId, title, name, role, model …)
// askMarketingMember(memberId, text) 비서가 전달한 지시에 직원 한 명이 답한다 → { reply, sources, model, costUsd, member, link }
// TEAMS                              팀 목록 (이름·상태)

export { listTeam } from './server/team';
export { askMarketingMember } from './server/ask';
export { TEAMS } from './org';
