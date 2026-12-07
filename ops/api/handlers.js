// /api/ops (GET 상태·최근 명령, POST 버튼 명령), /api/ops/[commandId] (GET 결과)

import { guarded, readJson } from '../core/server';
import { createCommand, getCommand, getOverview } from '../server/commands';

export const overviewHandler = guarded(async () => Response.json(await getOverview()));

export const createHandler = guarded(async (request) => {
  const body = await readJson(request);
  return Response.json({ command: await createCommand(String(body.action || ''), body.args || {}) });
});

export const commandHandler = guarded(async (_request, { commandId }) => Response.json({ command: await getCommand(commandId) }));
