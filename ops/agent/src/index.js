// 노트북 관리 프로그램 (pm2 이름: mpc-ops). 매매 프로그램과 따로 돈다.
//
// 사이트 버튼 → Firestore mpc_ops_commands (서명된 명령) → 여기서 리스너로 받음 → 정해진 동작만 실행 → 결과를 같은 문서에 기록
// 5분마다 mpc_ops_status/agent 에 연결 신호 + 프로그램 상태. 그 외에는 DB 를 읽지 않는다 (폴링 없음).

import * as fs from 'node:fs';
import { initializeApp } from 'firebase/app';
import {
  collection,
  doc,
  getFirestore,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { checkRequest, clip, COLLECTIONS, maskSecrets } from '../../protocol.mjs';
import { verify } from '../../signing.mjs';
import { createRunner } from './actions.js';
import { checkConfig, config } from './config.js';
import { run } from './exec.js';
import { secretValues } from './plan.js';

const log = (...a) => console.log(new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }), ...a);

function loadSecrets() {
  const values = [config.secret, config.firebase.apiKey];
  for (const f of config.secretFiles) {
    try {
      values.push(...secretValues(fs.readFileSync(`${config.repoDir}/${f}`, 'utf8')));
    } catch {
      // 없는 파일은 건너뜀
    }
  }
  return values.filter(Boolean);
}

const problems = checkConfig();
if (!config.firebase.apiKey || !config.firebase.appId) {
  console.error(problems.join('\n'));
  process.exit(1);
}

const db = getFirestore(initializeApp(config.firebase));
const runner = createRunner({ config, exec: run, fs });
const statusRef = doc(db, COLLECTIONS.status, 'agent');
let busy = Promise.resolve();
let stopping = false;

async function heartbeat(extra = {}) {
  try {
    await setDoc(
      statusRef,
      {
        lastSeenAt: Date.now(),
        host: process.env.WORKER_NAME || (await import('node:os')).hostname(),
        ...(await runner.info()),
        apps: await runner.appsSummary(),
        managed: config.apps.map((a) => a.name),
        selfName: config.selfName,
        signingReady: Boolean(config.secret),
        ...extra,
      },
      { merge: true },
    );
  } catch (e) {
    log('연결 신호 실패:', e.message);
  }
}

async function claim(id) {
  const ref = doc(db, COLLECTIONS.commands, id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || snap.data().status !== 'pending') return null;
    tx.update(ref, { status: 'running', startedAt: Date.now() });
    return snap.data();
  });
}

async function finish(id, status, result) {
  const secrets = loadSecrets();
  await updateDoc(doc(db, COLLECTIONS.commands, id), {
    status,
    finishedAt: Date.now(),
    result: {
      ok: Boolean(result.ok),
      summary: maskSecrets(String(result.summary || ''), secrets).slice(0, 300),
      output: clip(maskSecrets(result.output || '', secrets)),
    },
  });
}

async function handle(id) {
  const command = await claim(id);
  if (!command) return;
  const reject = (summary) => finish(id, 'rejected', { ok: false, summary });

  if (!config.secret) return reject('노트북 ops/agent/.env 에 서명키(COMMAND_SIGNING_SECRET)가 없어요.');
  if (!verify(command, id, config.secret)) return reject('서명이 맞지 않아요. 사이트와 노트북의 서명키가 같은지 확인하세요.');
  if (!command.expiresAt || Date.now() > command.expiresAt) return reject('5분이 지난 명령이라 실행하지 않았어요.');
  const bad = checkRequest(command.action, command.args || {});
  if (bad) return reject(bad);

  log(`실행: ${command.action} ${command.args?.app || ''}`);
  const result = await runner.run(command.action, command.args || {});
  await finish(id, result.ok ? 'done' : 'failed', result);
  log(`끝: ${command.action} → ${result.summary}`);
  await heartbeat({ lastCommandAt: Date.now() });

  if (result.selfRestart) {
    log('새 코드로 스스로 재시작합니다 (pm2 가 다시 켜요).');
    setTimeout(() => process.exit(0), 1000);
  }
}

function enqueue(id) {
  busy = busy.then(() => (stopping ? null : handle(id))).catch((e) => log('명령 처리 오류:', e.message));
}

const pending = query(collection(db, COLLECTIONS.commands), where('status', '==', 'pending'));
const unsubscribe = onSnapshot(
  pending,
  (snap) => {
    for (const change of snap.docChanges()) {
      if (change.type === 'added') enqueue(change.doc.id);
    }
  },
  (e) => log('명령 리스너 오류:', e.message),
);

if (problems.length) log('설정 확인 필요:', problems.join(' / '));
log(`노트북 관리 프로그램 시작 · 저장소 ${config.repoDir} · 관리 대상 ${config.apps.map((a) => a.name).join(', ')}`);
busy = busy
  .then(() => runner.retire())
  .then((gone) => gone.length && log(`없앤 프로그램 정리: ${gone.join(', ')}`))
  .catch((e) => log('없앤 프로그램 정리 실패:', e.message))
  .then(() => heartbeat({ startedAt: Date.now() }));
const timer = setInterval(() => heartbeat(), config.heartbeatMs);

function shutdown() {
  stopping = true;
  clearInterval(timer);
  unsubscribe();
  busy.finally(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
