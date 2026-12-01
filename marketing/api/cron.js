// /api/marketing/cron/[job] — Vercel Cron 이 부른다 (vercel.json). Hobby 플랜은 크론마다 하루 1번이라 여러 개를 건다.
//
//   weekly, weekly-2, weekly-3   매주 월요일 06·07·08시 (한국 시간): 신사업팀 월요일 경제 브리핑.
//                                한 번에 함수 시간(300초) 안에서 할 수 있는 단계까지 하고, 다음 크론이 이어서 한다.
//   trends-1, trends-2, trends-3 매일 09·15·21시 (한국 시간): 구글 트렌드 한국 급상승 검색어 기록 (AI 없음)
//
// 보호 (비용이 새지 않게):
// - CRON_SECRET 환경변수가 있으면: Vercel 이 붙여 보내는 'Authorization: Bearer <CRON_SECRET>' 이 맞아야 한다.
// - 없으면: 브리핑은 한국 시간 월요일에만 받고 한 주 1번만 돈다(잠금). 검색어 기록은 2시간 안에 다시 부르면 무시한다.

import { collectTrendsSnapshot } from '../teams/newbiz/briefing/data';
import { runMondayBriefing } from '../teams/newbiz/work';

const JOBS = {
  weekly: 'briefing',
  'weekly-2': 'briefing',
  'weekly-3': 'briefing',
  'trends-1': 'trends',
  'trends-2': 'trends',
  'trends-3': 'trends',
};

function isKstMonday(ms = Date.now()) {
  return new Date(ms + 9 * 3600_000).getUTCDay() === 1;
}

export async function cronHandler(request, context) {
  const { job } = (await context?.params) || {};
  const kind = JOBS[job];
  if (!kind) return Response.json({ error: 'unknown job' }, { status: 404 });

  const secret = process.env.CRON_SECRET;
  const authorized = secret
    ? request.headers.get('authorization') === `Bearer ${secret}`
    : kind === 'trends' || isKstMonday();
  if (!authorized) return Response.json({ error: 'unauthorized' }, { status: 401 });

  try {
    const result = kind === 'briefing' ? await runMondayBriefing() : await collectTrendsSnapshot();
    return Response.json({ ok: true, job, ...result });
  } catch (err) {
    console.error(`[cron:${job}] 실패:`, err);
    return Response.json({ ok: false, job, error: err.message }, { status: 500 });
  }
}
