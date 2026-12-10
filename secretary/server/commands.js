// 명령·결과표. mpc_sec_commands/{commandId}
// { text, at, status: running|done|partial|failed, reply, actions[], costUsd, model, error, source: office|home|legacy, boardPostId, doneAt }
// actions: { type: 'relay', department, departmentName, memberId, memberName, instruction, status, reply, error, link, costUsd, sources }
//          { type: 'schedule', op: add|update|delete, itemId, summary, status, error }
//
// 읽기: 비서 화면을 열 때 최근 50개 한 번. 주기적으로 읽지 않는다.

import { collection, doc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { requireDb } from '../core/server';
import { clean, SEC_COL } from '../fields.js';

export async function listCommands(count = 50) {
  const snap = await getDocs(query(collection(requireDb(), SEC_COL.commands), orderBy('at', 'desc'), limit(count)));
  return snap.docs.map((d) => toCommand(d.id, d.data()));
}

export function toCommand(id, d = {}) {
  return {
    id,
    text: d.text || '',
    at: d.at || 0,
    status: d.status || 'done',
    reply: d.reply || '',
    actions: Array.isArray(d.actions) ? d.actions : [],
    costUsd: typeof d.costUsd === 'number' ? d.costUsd : null,
    model: d.model || null,
    error: d.error || null,
    source: d.source || 'office',
    sources: Array.isArray(d.sources) ? d.sources : [],
    boardPostId: d.boardPostId || null,
    doneAt: d.doneAt || null,
  };
}

export async function saveCommand(command) {
  const { id, ...data } = command;
  await setDoc(doc(requireDb(), SEC_COL.commands, id), clean(data), { merge: true });
}
