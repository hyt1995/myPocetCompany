// /api/improve (GET 화면, POST 버튼: run · decide), /api/improve/digest (토큰으로 읽기 전용), /api/improve/cron (Vercel Cron)

import { guarded, httpError, readJson } from '../core/server';
import { buildDigest, digestEnabled, digestMarkdown, tokenOk } from '../server/digest';
import { decideCard, getOverview, runDaily } from '../server/run';

export const overviewHandler = guarded(async () => Response.json({ ...(await getOverview()), digestOn: digestEnabled() }));

export const actionHandler = guarded(async (request) => {
  const b = await readJson(request);
  switch (b.action) {
    case 'run':
      return Response.json(await runDaily({ trigger: 'button' }));
    case 'decide':
      return Response.json(await decideCard(b.id, b.decision, b.note));
    default:
      throw httpError(400, '모르는 요청이에요.');
  }
});

// 비밀번호 대신 DIGEST_TOKEN (예약 개발 세션이 읽는다). 없거나 틀리면 404 (있는지도 알려 주지 않는다).
export async function digestHandler(request) {
  const url = new URL(request.url);
  if (!tokenOk(url.searchParams.get('token'))) return Response.json({ error: 'not found' }, { status: 404 });
  try {
    const d = await buildDigest();
    if (url.searchParams.get('format') === 'json') return Response.json(d);
    return new Response(digestMarkdown(d), { headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' } });
  } catch (err) {
    console.error('[improve digest]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

// 05:30 한국 시간 (vercel.json "30 20 * * *"). 보호: CRON_SECRET 이 있으면 그 값. 없어도 하루 1번 잠금 + AI 를 안 써서 비용 0.
export async function cronHandler(request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const r = await runDaily({ trigger: 'cron' });
    return Response.json({ ok: true, skipped: r.skipped || null, cards: r.run?.cards?.length ?? 0 });
  } catch (err) {
    console.error('[improve cron] 실패:', err);
    return Response.json({ ok: false, error: err.message }, { status: err.status || 500 });
  }
}
