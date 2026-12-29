// Firestore 읽기·쓰기. 주기적으로 읽지 않는다: 직원·명령·시장 현황판은 리스너, 장부·보유는 켤 때 한 번만 읽는다.

import { initializeApp } from 'firebase/app';
import {
  addDoc,
  collection,
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';
import { COLLECTIONS, MARKET_DOCS } from '../../protocol.mjs';
import { config } from './config.js';

let db;
const clean = (v) => JSON.parse(JSON.stringify(v ?? null));

export function initDb() {
  const { apiKey, appId, projectId } = config.firebase;
  db = getFirestore(initializeApp({ apiKey, appId, projectId, authDomain: `${projectId}.firebaseapp.com` }));
}

export async function loadState() {
  const [ledgers, positions] = await Promise.all([getDocs(collection(db, COLLECTIONS.ledger)), getDocs(collection(db, COLLECTIONS.positions))]);
  const L = new Map(ledgers.docs.map((d) => [d.id, d.data()]));
  const P = new Map();
  for (const d of positions.docs) {
    const p = d.data();
    if (!P.has(p.memberId)) P.set(p.memberId, []);
    P.get(p.memberId).push(p);
  }
  return { ledgers: L, positions: P };
}

export const posId = (memberId, symbol) => `${memberId}_${symbol}`;

export const saveLedger = (memberId, ledger) => setDoc(doc(db, COLLECTIONS.ledger, memberId), clean({ ...ledger, memberId, updatedAt: Date.now() }));
export const savePosition = (memberId, p) => setDoc(doc(db, COLLECTIONS.positions, posId(memberId, p.symbol)), clean({ ...p, memberId, updatedAt: Date.now() }));
export const removePosition = (memberId, symbol) => deleteDoc(doc(db, COLLECTIONS.positions, posId(memberId, symbol)));
// 장중 하루 기록은 2026-12-18 부터 노트북 파일(../../review.mjs)에 쓴다. Firestore mpc_stk_days 에는 더 쓰지 않는다.
// 처음 한 번만: 파일이 비어 있으면 예전 Firestore 기록(지난 14일)을 읽어 파일로 옮긴다 (읽기 많아야 20 + 체결 수).
export async function loadOldReview(sinceDay, sinceMs) {
  const [daysSnap, tradesSnap] = await Promise.all([
    getDocs(query(collection(db, COLLECTIONS.days), where('day', '>=', sinceDay), orderBy('day', 'desc'), limit(20))),
    getDocs(query(collection(db, COLLECTIONS.trades), where('at', '>=', sinceMs), orderBy('at', 'desc'), limit(1000))),
  ]);
  return {
    days: daysSnap.docs.map((d) => d.data()),
    trades: tradesSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => t.mode === 'paper'),
  };
}
// 체결 기록 (화면이 쓰므로 Firestore 에 그대로). 새 문서 id 를 돌려준다 (노트북 파일에도 같은 id 로 남긴다).
export const addTrade = async (t) => (await addDoc(collection(db, COLLECTIONS.trades), clean(t))).id;
export const saveAccount = (data) => setDoc(doc(db, COLLECTIONS.account, 'live'), clean({ ...data, at: Date.now() }));
export const saveStatus = (fields) =>
  setDoc(doc(db, COLLECTIONS.status, 'worker'), clean({ ...fields, lastSeenAt: Date.now(), host: config.host, version: config.version, code: config.code }), { merge: true });

export function onMembers(handler, onError) {
  return onSnapshot(collection(db, COLLECTIONS.members), (snap) => handler(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), onError);
}

// 테마 사전 처음 채우기 (노트북 파일 themebook.json 이 없을 때만 한 번): AI 분석 기록 최근 것 (읽기 많아야 max 개). 읽기만.
export async function loadRecentBriefs(sinceMs, max) {
  // 최근 것부터 max 개 → 오래된 순으로 돌려준다 (사전에 차례로 더하게)
  const snap = await getDocs(query(collection(db, MARKET_DOCS.briefsCol), where('at', '>=', sinceMs), orderBy('at', 'desc'), limit(max)));
  return snap.docs.map((d) => ({ id: d.id, at: d.data().at, stock: { themes: d.data().stock?.themes || [] } })).reverse();
}

// 리스너가 조용히 멈췄을 때 (12/29): Firestore 연결을 끊었다 다시 열면 모든 리스너가 새 연결로 다시 받는다 (첫 읽기만, 주기적 읽기 아님).
export async function resetNetwork() {
  await disableNetwork(db);
  await enableNetwork(db);
}

export function onMarket(handler, onError) {
  const subs = ['stock', 'brief', 'news'].map((k) =>
    onSnapshot(doc(db, MARKET_DOCS.col, MARKET_DOCS[k]), (snap) => handler(k, snap.exists() ? snap.data() : null), onError),
  );
  return () => subs.forEach((u) => u());
}

export function onPendingCommands(handler, onError) {
  return onSnapshot(
    query(collection(db, COLLECTIONS.commands), where('status', '==', 'pending')),
    (snap) => snap.docChanges().forEach((c) => c.type === 'added' && handler(c.doc.id, c.doc.data())),
    onError,
  );
}

// 명령을 '실행 중'으로 바꾸며 가져온다 (두 번 실행 방지)
export async function claimCommand(id) {
  const ref = doc(db, COLLECTIONS.commands, id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || snap.data().status !== 'pending') return null;
    tx.update(ref, { status: 'running', startedAt: Date.now(), worker: config.host });
    return snap.data();
  });
}

export const finishCommand = (id, fields) => setDoc(doc(db, COLLECTIONS.commands, id), clean({ ...fields, finishedAt: Date.now() }), { merge: true });
