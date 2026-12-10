// /api/secretary/settings — 비서 지침·모델 보기(GET), 고치기(PUT)

import { guarded, readJson } from '../core/server';
import { getSettings, updateSettings } from '../server/settings';
import { WORK_RULES } from '../prompts.js';

export const GET = guarded(async () => {
  const settings = await getSettings();
  return Response.json({ settings, workRules: WORK_RULES });
});

export const PUT = guarded(async (request) => {
  const body = await readJson(request);
  const settings = await updateSettings(body);
  return Response.json({ settings, workRules: WORK_RULES });
});
