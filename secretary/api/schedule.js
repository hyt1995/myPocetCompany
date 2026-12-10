// /api/secretary/schedule — 일정 목록(GET ?from=&to=), 추가(POST)
// /api/secretary/schedule/{itemId} — 수정(PATCH), 삭제(DELETE)

import { guarded, httpError, readJson } from '../core/server';
import { addDays, kstDate } from '../fields.js';
import { addSchedule, deleteSchedule, listSchedule, updateSchedule } from '../server/schedule';

const MAX_RANGE_DAYS = 120;

export const GET = guarded(async (request) => {
  const url = new URL(request.url);
  const today = kstDate();
  const from = url.searchParams.get('from') || today;
  const to = url.searchParams.get('to') || addDays(from, 30);
  if (to < from || addDays(from, MAX_RANGE_DAYS) < to) throw httpError(400, `날짜 범위는 ${MAX_RANGE_DAYS}일까지예요.`);
  const items = await listSchedule(from, to);
  return Response.json({ items, from, to, today });
});

export const POST = guarded(async (request) => {
  const body = await readJson(request);
  const item = await addSchedule(body, 'screen');
  return Response.json({ item });
});

export const PATCH = guarded(async (request, { itemId }) => {
  const body = await readJson(request);
  const item = await updateSchedule(itemId, body);
  return Response.json({ item });
});

export const DELETE = guarded(async (request, { itemId }) => {
  const item = await deleteSchedule(itemId);
  return Response.json({ item });
});
