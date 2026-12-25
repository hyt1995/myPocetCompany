// Firestore 쓰기. 읽기는 설정·갱신 요청 리스너 둘뿐 (주기적으로 읽지 않는다).

import { initializeApp } from 'firebase/app';
import { addDoc, collection, doc, getFirestore, onSnapshot, setDoc } from 'firebase/firestore';
import { COLLECTIONS } from '../../protocol.mjs';
import { config } from './config.js';

let db;

export function initDb() {
  const { apiKey, appId, projectId } = config.firebase;
  db = getFirestore(initializeApp({ apiKey, appId, projectId, authDomain: `${projectId}.firebaseapp.com` }));
}

// Firestore 는 undefined 를 못 받는다 → JSON 으로 한 번 정리
const clean = (v) => JSON.parse(JSON.stringify(v));

export function saveLatest(kind, data) {
  return setDoc(doc(db, COLLECTIONS.latest, kind), clean({ ...data, at: Date.now() }));
}

// 기록은 가볍게: 분위기·후보·상위 몇 개만 (나중에 손실 원인 분석에서 그때 상태를 본다)
export function saveSnapshot(kind, data) {
  const slim =
    kind === 'coin'
      ? { mood: data.mood, moodInputs: data.moodInputs, btc: data.btc, kimchiPremiumPct: data.kimchiPremiumPct, candidates: data.candidates, movers: data.movers }
      : { mode: data.mode || 'full', mood: data.mood, moodInputs: data.moodInputs, indices: data.indices, candidates: data.candidates, dartHot: data.mode === 'fast' ? [] : (data.dart?.hot || []).slice(0, 10) };
  return addDoc(collection(db, COLLECTIONS.snapshots), clean({ kind, at: Date.now(), ...slim }));
}

export function saveStatus(fields) {
  return setDoc(doc(db, COLLECTIONS.status, 'collector'), clean({ ...fields, lastSeenAt: Date.now(), host: config.host, version: config.version, code: config.code }), { merge: true });
}

export function onSettings(handler, onError) {
  return onSnapshot(doc(db, COLLECTIONS.settings, 'current'), (snap) => handler(snap.exists() ? snap.data() : null), onError);
}

export function onRefreshRequest(handler, onError) {
  return onSnapshot(doc(db, COLLECTIONS.status, 'request'), (snap) => handler(snap.exists() ? snap.data() : {}), onError);
}
