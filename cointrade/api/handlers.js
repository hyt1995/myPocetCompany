// /api/coins (GET 화면 데이터 · ?quote=BTC 현재가 · ?command=<id> 명령 결과 · ?versions=<직원> 고친 기록, POST 버튼)

import { guarded, httpError, readJson } from '../core/server';
import { copyMember, getCommand, getOverview, getQuote, getVersions, order, refreshAccount, saveRules, setActive } from '../server/data';
import { whyRise } from '../server/why';

export const overviewHandler = guarded(async (request) => {
  const q = new URL(request.url).searchParams;
  if (q.get('command')) return Response.json(await getCommand(q.get('command')));
  if (q.get('quote')) return Response.json(await getQuote(q.get('quote')));
  if (q.get('versions')) return Response.json(await getVersions(q.get('versions')));
  return Response.json(await getOverview());
});

const ACTIONS = { buy: order, sell: order, refreshAccount: () => refreshAccount(), saveRules, setActive, copyMember, whyRise };

export const actionHandler = guarded(async (request) => {
  const b = await readJson(request);
  if (!Object.hasOwn(ACTIONS, b.action)) throw httpError(400, '모르는 요청이에요.');
  return Response.json(await ACTIONS[b.action](b));
});
