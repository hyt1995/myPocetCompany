// Firestore 읽기·쓰기. 주기적으로 읽지 않는다: 직원·명령·시장 현황판은 리스너, 장부·보유는 켤 때 한 번만 읽는다.

import { initializeApp } from 'firebase/app';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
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
// 장중 하루 기록 (판단마다 덮어씀, 쓰기 1번/5분). 다시 켤 때 오늘 것을 한 번 읽어 이어서 쓴다.
export const saveDay = (rec) => setDoc(doc(db, COLLECTIONS.days, rec.day), clean({ ...rec, updatedAt: Date.now() }));
export async function loadDay(date) {
  const s = await getDoc(doc(db, COLLECTIONS.days, date));
  return s.exists() ? s.data() : null;
}
export const addTrade = (t) => addDoc(collection(db, COLLECTIONS.trades), clean(t));
export const saveAccount = (data) => setDoc(doc(db, COLLECTIONS.account, 'live'), clean({ ...data, at: Date.now() }));
export const saveStatus = (fields) =>
  setDoc(doc(db, COLLECTIONS.status, 'worker'), clean({ ...fields, lastSeenAt: Date.now(), host: config.host, version: config.version }), { merge: true });

export function onMembers(handler, onError) {
  return onSnapshot(collection(db, COLLECTIONS.members), (snap) => handler(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), onError);
}

export function onMarket(handler, onError) {
  const subs = ['stock', 'brief'].map((k) =>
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
