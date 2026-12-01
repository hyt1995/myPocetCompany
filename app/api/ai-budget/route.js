import { addTodayAllowance, getTodaySpend } from '../../../lib/claude';
import { guarded, readJson } from '../../../lib/http';

// 오늘 AI 비용·한도 보기(GET), 대표가 오늘만 한도 늘리기(POST { addUsd }).
// 쓴 돈 기록은 지우지 않는다. 늘린 금액과 시각은 mpc_ai_budget/{날짜}.extensions 에 남는다.
export const dynamic = 'force-dynamic';

export const GET = guarded(async () => Response.json({ spend: await getTodaySpend() }));

export const POST = guarded(async (request) => {
  const body = await readJson(request);
  return Response.json({ spend: await addTodayAllowance(body.addUsd) });
});
