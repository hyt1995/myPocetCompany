// /api/improve (GET 화면, POST 버튼: run · decide), /api/improve/digest (읽기 전용, 토큰 없음 — 저장된 요약 문서 1개만)

import { serveDigest } from '../digest.mjs';
import { guarded, httpError, readJson } from '../core/server';
import { readDigestDoc } from '../server/digest';
import { decideCard, getOverview, requestAgent } from '../server/run';

export const overviewHandler = guarded(async () => Response.json(await getOverview()));

export const actionHandler = guarded(async (request) => {
  const b = await readJson(request);
  switch (b.action) {
    case 'run':
      return Response.json(await requestAgent('run'));
    case 'decide':
      return Response.json(await decideCard(b.id, b.decision, b.note));
    default:
      throw httpError(400, '모르는 요청이에요.');
  }
});

// 비밀번호·토큰 없이 연다. 노트북이 만든 디지스트 문서 1개만 읽는다 (열 때마다 읽기 1번). 키·계좌 정보 없음.
export async function digestHandler(request) {
  try {
    return await serveDigest(new URL(request.url), readDigestDoc);
  } catch (err) {
    console.error('[improve digest]', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
