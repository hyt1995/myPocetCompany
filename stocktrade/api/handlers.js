// /api/stocks (GET 화면 데이터 · ?command=<id> 명령 결과, POST 버튼)

import { guarded, httpError, readJson } from '../core/server';
import { addMember, cancelOrder, getCommand, getOverview, liveOrder, refreshAccount, resetPaper, saveRules, setActive, tickNow } from '../server/data';

export const overviewHandler = guarded(async (request) => {
  const id = new URL(request.url).searchParams.get('command');
  if (id) return Response.json(await getCommand(id));
  return Response.json(await getOverview());
});

export const actionHandler = guarded(async (request) => {
  const b = await readJson(request);
  switch (b.action) {
    case 'saveRules':
      return Response.json(await saveRules(b.memberId, b.rules, b.reason));
    case 'setActive':
      return Response.json(await setActive(b.memberId, b.active));
    case 'addMember':
      return Response.json(await addMember(b));
    case 'resetPaper':
      return Response.json(await resetPaper(b.memberId));
    case 'tickNow':
      return Response.json(await tickNow());
    case 'refreshAccount':
      return Response.json(await refreshAccount());
    case 'liveOrder':
      return Response.json(await liveOrder(b));
    case 'cancelOrder':
      return Response.json(await cancelOrder(b.orderId));
    default:
      throw httpError(400, '모르는 요청이에요.');
  }
});
