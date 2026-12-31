// Firestore 읽기·쓰기. 주기적으로 읽지 않는다: 전략·명령은 리스너. 쓰기는 연결 신호 5분마다 + 결과가 바뀔 때만.

import { initializeApp } from 'firebase/app';
import { collection, doc, getFirestore, onSnapshot, query, runTransaction, setDoc, where, writeBatch } from 'firebase/firestore';
import { COLLECTIONS } from '../../protocol.mjs';
import { config } from './config.js';

let db;
const clean = (v) => JSON.parse(JSON.stringify(v ?? null));

export function initDb() {
  const { apiKey, appId, projectId } = config.firebase;
  db = getFirestore(initializeApp({ apiKey, appId, projectId, authDomain: `${projectId}.firebaseapp.com` }));
}

export const mergeDoc = (col, id, data) => setDoc(doc(db, col, id), clean(data), { merge: true });
export const putDoc = (col, id, data) => setDoc(doc(db, col, id), clean(data));

// 서버에서 확인된 목록만 넘긴다 (연결 전 빈 캐시를 '직원 없음'으로 보지 않게)
export const onMembers = (handler, onError) =>
  onSnapshot(collection(db, COLLECTIONS.members), { includeMetadataChanges: true }, (snap) => {
    if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) handler(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
  }, onError);

export async function createMembers(list) {
  const batch = writeBatch(db);
  for (const { id, ...data } of list) {
    batch.set(doc(db, COLLECTIONS.members, id), clean(data));
    batch.set(doc(db, COLLECTIONS.members, id, 'versions', 'v1'), clean({ version: 1, rules: data.rules, reason: '기본 전략', savedAt: data.createdAt }));
  }
  await batch.commit();
}

// 기본 전략을 새 버전으로. 그 사이 사장님이 고쳤으면 그대로 둔다
export const upgradeMember = ({ id, name, why, rules, reason }) => runTransaction(db, async (tx) => {
  const ref = doc(db, COLLECTIONS.members, id);
  const snap = await tx.get(ref);
  if (!snap.exists() || (snap.data().rulesVersion || 1) !== 1) return false;
  const now = Date.now();
  tx.set(doc(ref, 'versions', 'v2'), clean({ version: 2, rules, reason, savedAt: now }));
  tx.update(ref, clean({ name, why, rules, rulesVersion: 2, updatedAt: now }));
  return true;
});

// 직원 내보내기 (팀장, paper.mjs retireList). 이미 한 번 내보냈거나(사장님이 다시 켬) 꺼져 있으면 그대로
export const retireMember = ({ id, why }) => runTransaction(db, async (tx) => {
  const ref = doc(db, COLLECTIONS.members, id);
  const snap = await tx.get(ref);
  if (!snap.exists() || !snap.data().active || snap.data().retiredAt) return false;
  tx.update(ref, clean({ active: false, retiredAt: Date.now(), retiredWhy: String(why).slice(0, 300) }));
  return true;
});

// 다시 켜기 (팀장, presets.mjs REVIVE). 팀장이 끈 것(retiredAt)만, 한 번만 (revivedAt). 새로 켠 시각부터 모의를 새로 센다
export const reviveMember = ({ id, why }) => runTransaction(db, async (tx) => {
  const ref = doc(db, COLLECTIONS.members, id);
  const snap = await tx.get(ref);
  if (!snap.exists() || snap.data().active || !snap.data().retiredAt || snap.data().revivedAt) return false;
  const now = Date.now();
  tx.update(ref, clean({ active: true, activatedAt: now, revivedAt: now, revivedWhy: String(why).slice(0, 300) }));
  return true;
});

export const onPendingCommands = (handler, onError) =>
  onSnapshot(query(collection(db, COLLECTIONS.commands), where('status', '==', 'pending')), (snap) => snap.docChanges().forEach((c) => c.type === 'added' && handler(c.doc.id)), onError);

// 명령을 '실행 중'으로 바꾸며 가져온다 (두 번 실행 방지)
export const claimCommand = (id) => runTransaction(db, async (tx) => {
  const ref = doc(db, COLLECTIONS.commands, id);
  const snap = await tx.get(ref);
  if (!snap.exists() || snap.data().status !== 'pending') return null;
  tx.update(ref, { status: 'running', startedAt: Date.now(), worker: config.host });
  return snap.data();
});
