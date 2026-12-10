import { guarded, readJson } from '../../../../../lib/http';
import { runMemberTask } from '../../../../../lib/memberTask';

// 직원에게 업무 지시 → 답을 결과물로 저장. 실제 처리는 lib/memberTask.js (비서의 '부서에 전달'도 같은 함수).

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const POST = guarded(async (request, { id }) => {
  const body = await readJson(request);
  const { member, ...result } = await runMemberTask(id, body.message);
  return Response.json(result);
});
