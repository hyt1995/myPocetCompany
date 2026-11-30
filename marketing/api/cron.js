// /api/marketing/cron/weekly — Vercel Cron 이 매주 월요일 07:00~07:59 (한국 시간) 에 부른다. (vercel.json)
// 신사업팀 월요일 경제 브리핑을 쓰고 회사 게시판에 올린다.
//
// 보호 (비용이 새지 않게):
// - CRON_SECRET 환경변수가 있으면: Vercel 이 붙여 보내는 'Authorization: Bearer <CRON_SECRET>' 이 맞아야 한다.
// - 없으면: 한국 시간 월요일에만 받는다. 그리고 한 주에 브리핑은 1번만 돈다 (work.js 의 잠금·완료 확인).
//   누가 주소를 반복해서 불러도 추가 비용은 없다. (하루 AI 한도도 그대로 적용)

import { runMondayBriefing } from '../teams/newbiz/work';

function isKstMonday(ms = Date.now()) {
  return new Date(ms + 9 * 3600_000).getUTCDay() === 1;
}

export async function cronHandler(request) {
  const secret = process.env.CRON_SECRET;
  const authorized = secret ? request.headers.get('authorization') === `Bearer ${secret}` : isKstMonday();
  if (!authorized) return Response.json({ error: 'unauthorized' }, { status: 401 });
  try {
    return Response.json({ ok: true, ...(await runMondayBriefing()) });
  } catch (err) {
    console.error('[cron] 월요일 브리핑 실패:', err);
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
