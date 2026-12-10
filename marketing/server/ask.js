// 비서가 전달한 사장님 지시를 마케팅 직원 한 명이 받아 답한다 (marketing/index.js 공개 입구로만 쓴다).
//
// 주간 업무(teams/newbiz/)와는 따로 도는 '한 번 묻고 답 받기'다. 주간 업무 단계·DB 는 건드리지 않는다.
// 마케팅 쪽에는 저장하지 않는다 — 명령과 답은 비서가 자기 명령·결과표(mpc_sec_commands)에 남긴다.
// 웹 검색은 최대 3번 (검색 1번 $0.01). 비용 기록·하루 한도는 callClaude() 가 맡는다.

import { callClaude, httpError, MODELS, webSearchTool } from '../core/server';
import { buildMarketingSystemPrompt, getMarketingMember } from './team';

const MAX_TASK_CHARS = 4000;
const MAX_OUTPUT_TOKENS = 1500;

const RELAY_GUIDE = `[이번 일]
사장님 지시를 회사 비서가 전달했다. 주간 업무와 별개로 이 지시 하나에만 답한다.
- 결론을 먼저, 짧게 쓴다. 숫자는 웹 검색 출처가 있는 것만 쓰고 출처 사이트 이름을 같이 적는다.
- 검색으로 확인하지 못한 것은 '확인 못 함'이라고 쓴다. 지어내지 않는다.
- 주간 업무(시장 탐색·회의 등)를 돌려야 하는 일이면, 신사업팀 화면에서 어떤 단계를 하면 되는지 말한다.`;

export async function askMarketingMember(memberId, text) {
  const task = String(text || '').trim().slice(0, MAX_TASK_CHARS);
  if (!task) throw httpError(400, '전달할 내용이 비어 있어요.');
  const member = await getMarketingMember(memberId);
  if (!member) throw httpError(404, '마케팅사업부 직원을 찾을 수 없어요.');

  const system = await buildMarketingSystemPrompt(member, RELAY_GUIDE);
  const result = await callClaude({
    department: 'marketing',
    memberId,
    purpose: 'secretary-relay',
    model: MODELS[member.model] || MODELS.cheap,
    system,
    messages: [{ role: 'user', content: task }],
    maxTokens: MAX_OUTPUT_TOKENS,
    tools: [webSearchTool({ maxUses: 3 })],
  });

  return {
    reply: result.reply.trim() || '(답변 없음)',
    sources: result.sources,
    model: result.model,
    costUsd: result.costUsd,
    member: { id: member.id, name: member.name, title: member.title, teamId: member.teamId },
    link: member.teamId ? `/dept/marketing/team/${member.teamId}` : '/dept/marketing',
  };
}
