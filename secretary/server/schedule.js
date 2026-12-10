// 사장님 일정. mpc_sec_schedule/{itemId}
// { title, date: 'YYYY-MM-DD', time: 'HH:MM'|null, endTime, memo, done, source: 'chat'|'screen', createdAt, updatedAt }
//
// 읽기: 화면을 열 때·비서에게 말할 때 날짜 범위로 한 번 (최대 100개). 주기적으로 읽지 않는다.
// 날짜 하나만으로 범위 + 정렬 → Firestore 복합 색인이 필요 없다.

import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, updateDoc, where } from 'firebase/firestore';
import { httpError, requireDb } from '../core/server';
import { cleanScheduleInput, isDate, SEC_COL, sortSchedule } from '../fields.js';

const MAX_ITEMS = 100;

function toItem(snap) {
  const d = snap.data();
  return {
    id: snap.id,
    title: d.title,
    date: d.date,
    time: d.time || null,
    endTime: d.endTime || null,
    memo: d.memo || '',
    done: Boolean(d.done),
    source: d.source || 'screen',
    createdAt: d.createdAt || 0,
    updatedAt: d.updatedAt || 0,
  };
}

function badInput(err) {
  return httpError(400, err.message);
}

export async function listSchedule(from, to) {
  if (!isDate(from) || !isDate(to)) throw httpError(400, '날짜 범위가 잘못됐어요.');
  const snap = await getDocs(
    query(
      collection(requireDb(), SEC_COL.schedule),
      where('date', '>=', from),
      where('date', '<=', to),
      orderBy('date'),
      limit(MAX_ITEMS),
    ),
  );
  return sortSchedule(snap.docs.map(toItem));
}

export async function addSchedule(input, source = 'screen') {
  let fields;
  try {
    fields = cleanScheduleInput(input);
  } catch (err) {
    throw badInput(err);
  }
  const now = Date.now();
  const ref = await addDoc(collection(requireDb(), SEC_COL.schedule), { ...fields, source, createdAt: now, updatedAt: now });
  return { id: ref.id, ...fields, source, createdAt: now, updatedAt: now };
}

export async function updateSchedule(itemId, input) {
  const ref = doc(requireDb(), SEC_COL.schedule, String(itemId || ''));
  const snap = await getDoc(ref);
  if (!snap.exists()) throw httpError(404, '일정을 찾을 수 없어요.');
  let patch;
  try {
    patch = cleanScheduleInput(input, { partial: true });
    const merged = { ...toItem(snap), ...patch };
    if (merged.time && merged.endTime && merged.endTime <= merged.time) throw new Error('끝나는 시각이 시작 시각보다 빨라요.');
  } catch (err) {
    throw badInput(err);
  }
  patch.updatedAt = Date.now();
  await updateDoc(ref, patch);
  return { ...toItem(snap), ...patch };
}

export async function deleteSchedule(itemId) {
  const ref = doc(requireDb(), SEC_COL.schedule, String(itemId || ''));
  const snap = await getDoc(ref);
  if (!snap.exists()) throw httpError(404, '일정을 찾을 수 없어요.');
  await deleteDoc(ref);
  return toItem(snap);
}
