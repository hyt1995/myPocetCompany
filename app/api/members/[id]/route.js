import { guarded, readJson, requireMember } from '../../../../lib/http';
import { getMessages, getResults, updateMember } from '../../../../lib/members';

export const dynamic = 'force-dynamic';

// 직원 정보만 (가볍게). ?include=chat 이면 최근 채팅·결과도 같이.
export const GET = guarded(async (request, { id }) => {
  const member = await requireMember(id);
  const include = new URL(request.url).searchParams.get('include');
  if (include !== 'chat') return Response.json({ member });

  const [messages, results] = await Promise.all([getMessages(id), getResults(id)]);
  return Response.json({ member, messages, results });
});

// 직원 정보·지침 저장
export const PUT = guarded(async (request, { id }) => {
  await requireMember(id);
  const member = await updateMember(id, await readJson(request));
  return Response.json({ member });
});
