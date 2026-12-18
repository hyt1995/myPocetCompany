// Firestore 읽기·쓰기 (노트북 mpc-improve). 주기적으로 읽지 않는다: 하루 분석·디지스트 새로 만들기 때만 읽고, 요청은 리스너 1개.
// 쓰는 것은 improve 모듈 컬렉션(mpc_imp_)뿐. 다른 모듈(주식 직원·장부, 시장 현황판)은 읽기만.

import { initializeApp } from 'firebase/app';
import { collection, doc, getDoc, getDocs, getFirestore, limit, onSnapshot, orderBy, query, setDoc, where } from 'firebase/firestore';
import { MARKET_COLLECTIONS, STOCK_COLLECTIONS } from '../../core/laptop.mjs';
import { COLLECTIONS, DIGEST_DOC } from '../../protocol.mjs';
import { config } from './config.js';

let db;
const DAY = 86400_000;
const clean = (v) => JSON.parse(JSON.stringify(v ?? null));
const one = async (col, id) => {
  const s = await getDoc(doc(db, col, id));
  return s.exists() ? s.data() : null;
};
const all = async (col) => (await getDocs(collection(db, col))).docs.map((d) => ({ id: d.id, ...d.data() }));

// 읽기·쓰기 횟수 (하루 보고·테스트용)
export const usage = { reads: 0, writes: 0 };
const countReads = (n) => {
  usage.reads += n;
};

export function initDb() {
  const { apiKey, appId, projectId } = config.firebase;
  db = getFirestore(initializeApp({ apiKey, appId, projectId, authDomain: `${projectId}.firebaseapp.com` }));
}

// ---------------------------------------------------------------- 읽기 (다른 모듈은 읽기만)

export async function loadMembersAndLedgers() {
  const [members, ledgers] = await Promise.all([all(STOCK_COLLECTIONS.members), all(STOCK_COLLECTIONS.ledger)]);
  countReads(members.length + ledgers.length);
  return { members, ledgers };
}

export async function loadSettingsDoc() {
  countReads(1);
  return one(MARKET_COLLECTIONS.settings, 'current');
}

export async function loadStatuses() {
  const [worker, collector, brief] = await Promise.all([one(STOCK_COLLECTIONS.status, 'worker'), one(MARKET_COLLECTIONS.status, 'collector'), one(MARKET_COLLECTIONS.latest, 'brief')]);
  countReads(3);
  return { worker, collector, brief };
}

// 최근 카드 (30일, 많아야 200장) — 오늘 낼 카드의 중복·거절 비교와 디지스트에 같이 쓴다
export async function loadCards(days = 30) {
  const snap = await getDocs(query(collection(db, COLLECTIONS.cards), where('createdAt', '>=', Date.now() - days * DAY), orderBy('createdAt', 'desc'), limit(200)));
  countReads(Math.max(1, snap.size));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function loadLastRun() {
  const snap = await getDocs(query(collection(db, COLLECTIONS.runs), orderBy('at', 'desc'), limit(1)));
  countReads(1);
  return snap.docs[0]?.data() || null;
}

export async function loadLock() {
  countReads(1);
  return one(COLLECTIONS.status, 'run');
}

// ---------------------------------------------------------------- 쓰기 (improve 컬렉션만)

const write = (ref, data, opts) => {
  usage.writes += 1;
  return opts ? setDoc(ref, clean(data), opts) : setDoc(ref, clean(data));
};

export const saveLock = (fields) => write(doc(db, COLLECTIONS.status, 'run'), fields, { merge: true });
export const expireCard = (id, now) => write(doc(db, COLLECTIONS.cards, id), { status: 'expired', decidedAt: now }, { merge: true });
export async function addCard(card) {
  const ref = doc(collection(db, COLLECTIONS.cards));
  await write(ref, card);
  return ref.id;
}
export const saveRun = (record) => write(doc(db, COLLECTIONS.runs, record.day), record);
export const saveDigest = (d) => write(doc(db, COLLECTIONS.digest, DIGEST_DOC), d);
export const saveAgentStatus = (fields) => write(doc(db, COLLECTIONS.status, 'agent'), { ...fields, host: config.host, version: config.version, at: Date.now() }, { merge: true });

// /improve [지금 분석]·카드 결정 → mpc_imp_status/request (리스너 1개, 붙일 때 1번 + 바뀔 때마다 읽기)
export function onRequest(handler, onError) {
  return onSnapshot(
    doc(db, COLLECTIONS.status, 'request'),
    (snap) => {
      countReads(1);
      if (snap.exists()) handler(snap.data());
    },
    onError,
  );
}
