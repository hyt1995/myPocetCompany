// POST /api/secretary/chat — 비서에게 명령 1개. 처리 결과(명령 기록 1개)를 돌려준다.

import { guarded, readJson } from '../core/server';
import { runSecretaryTurn } from '../server/turn';

export const POST = guarded(async (request) => {
  const body = await readJson(request);
  const command = await runSecretaryTurn(body.message, { source: 'office' });
  return Response.json({ command });
});
