// /api/coins (GET 화면 데이터 · ?quote=BTC 현재가 · ?command=<id> 명령 결과, POST 버튼)

import { guarded, httpError, readJson } from '../core/server';
import { getCommand, getOverview, getQuote, order, refreshAccount } from '../server/data';

export const overviewHandler = guarded(async (request) => {
  const q = new URL(request.url).searchParams;
  if (q.get('command')) return Response.json(await getCommand(q.get('command')));
  if (q.get('quote')) return Response.json(await getQuote(q.get('quote')));
  return Response.json(await getOverview());
});

export const actionHandler = guarded(async (request) => {
  const b = await readJson(request);
  if (b.action === 'buy' || b.action === 'sell') return Response.json(await order(b));
  if (b.action === 'refreshAccount') return Response.json(await refreshAccount());
  throw httpError(400, '모르는 요청이에요.');
});
