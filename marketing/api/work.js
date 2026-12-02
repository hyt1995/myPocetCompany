// /api/marketing/teams/[teamId]/weeks/[weekKey]               GET  — 그 주의 팀 업무 (+ 오늘 AI 비용)
// /api/marketing/teams/[teamId]/weeks/[weekKey]/steps/[step]  POST — 단계 실행 { action, ownerNote, decision, memo, restart }
//   월요일 브리핑(briefing)은 action: advance(다음 단계 하나) | reset(처음부터) | publish(미달 보고를 그래도 게시)
//   다른 단계: collect | write | turn(회의 발언 1번) | decide(사장님 결정) | reset(초기화)
//              revise(팀장 지시를 사장님 수정 지시대로 고치기 { reviseNote }) | say(사장님 회의 발언 { text })
//
// 지금 업무가 있는 팀은 신사업팀(newbiz)뿐이다. 다른 팀은 업무 코드가 생기면 여기 연결한다.

import { guarded, httpError, readJson } from '../core/server';
import { getWeekWithSpend, runStep } from '../teams/newbiz/work';

const ACTIONS = ['collect', 'write', 'turn', 'decide', 'advance', 'reset', 'publish', 'revise', 'say'];

function requireTeam(teamId) {
  if (teamId !== 'newbiz') throw httpError(404, '이 팀은 아직 업무가 없어요.');
}

export const weekHandler = guarded(async (_request, { teamId, weekKey }) => {
  requireTeam(teamId);
  return Response.json(await getWeekWithSpend(weekKey));
});

export const stepHandler = guarded(async (request, { teamId, weekKey, step }) => {
  requireTeam(teamId);
  const body = await readJson(request);
  if (!ACTIONS.includes(body.action)) throw httpError(400, '모르는 실행 방법이에요.');
  return Response.json(await runStep(weekKey, step, body.action, body));
});
