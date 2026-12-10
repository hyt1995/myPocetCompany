// GET /api/secretary/commands — 명령·결과표 (최근 50개, 최신 순)

import { guarded } from '../core/server';
import { listCommands } from '../server/commands';
import { getSettings } from '../server/settings';

export const GET = guarded(async () => {
  await getSettings(); // 처음 열 때 예전 비서 대화를 먼저 옮긴다
  const commands = await listCommands(50);
  return Response.json({ commands });
});
