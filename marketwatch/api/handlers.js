// /api/market (GET 현황판, POST 버튼: refresh · analyze · saveSettings)

import { guarded, httpError, readJson } from '../core/server';
import { analyzeMarket } from '../server/analyze';
import { addPerplexityCredit, getOverview, listSnapshots, requestRefresh, saveSettings } from '../server/data';

export const overviewHandler = guarded(async (request) => {
  const url = new URL(request.url);
  if (url.searchParams.get('view') === 'history') return Response.json({ snapshots: await listSnapshots(48) });
  return Response.json(await getOverview());
});

export const actionHandler = guarded(async (request) => {
  const body = await readJson(request);
  switch (body.action) {
    case 'refresh':
      return Response.json(await requestRefresh(Array.isArray(body.kinds) ? body.kinds : ['coin', 'stock']));
    case 'analyze':
      return Response.json(await analyzeMarket({ trigger: 'button' }));
    case 'saveSettings':
      return Response.json({ settings: await saveSettings(body.settings, { reason: body.reason || '사장님이 직접 수정', by: 'owner' }) });
    case 'addCredit':
      return Response.json({ perplexity: await addPerplexityCredit(body) });
    default:
      throw httpError(400, '모르는 요청이에요.');
  }
});
