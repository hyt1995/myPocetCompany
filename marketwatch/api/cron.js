// /api/market/cron/[job] — Vercel Cron (vercel.json). Hobby 는 크론마다 하루 1번이라 3개를 건다.
//   analyze-1 08:50 · analyze-2 12:20 · analyze-3 16:20 (한국 시간): AI 시장 분석
// 보호: CRON_SECRET 이 있으면 그 값. 없으면 2시간 안에 다시 부르면 무시 (비용이 새지 않게) + 회사 AI 하루 한도.

import { analyzeMarket } from '../server/analyze';

const JOBS = new Set(['analyze-1', 'analyze-2', 'analyze-3']);

export async function cronHandler(request, context) {
  const { job } = (await context?.params) || {};
  if (!JOBS.has(job)) return Response.json({ error: 'unknown job' }, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  try {
    const result = await analyzeMarket({ trigger: 'cron' });
    return Response.json({ ok: true, job, skipped: result.skipped || null, id: result.brief?.id || null });
  } catch (err) {
    console.error(`[market cron:${job}] 실패:`, err);
    return Response.json({ ok: false, job, error: err.message }, { status: err.status || 500 });
  }
}
