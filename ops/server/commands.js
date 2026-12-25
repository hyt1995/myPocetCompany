// 사이트 쪽: 서명된 명령 만들기, 결과·노트북 상태 읽기.
// Firestore: mpc_ops_commands (명령), mpc_ops_status/agent (노트북 관리 프로그램 상태). ops 모듈만 쓴다.

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { httpError, requireDb } from '../core/server';
import { AGENT_ONLINE_MS, checkRequest, COLLECTIONS, COMMAND_TTL_MS } from '../protocol.mjs';
import { sign, signingSecret } from '../signing.mjs';

export function signingReady() {
  return Boolean(signingSecret());
}

export async function createCommand(action, args = {}) {
  const bad = checkRequest(action, args);
  if (bad) throw httpError(400, bad);
  const secret = signingSecret();
  if (!secret) throw httpError(503, '서명키(COMMAND_SIGNING_SECRET)가 Vercel 에 없어서 버튼을 쓸 수 없어요.');

  const db = requireDb();
  const ref = doc(collection(db, COLLECTIONS.commands));
  const now = Date.now();
  const command = {
    action,
    args: cleanArgs(args),
    status: 'pending',
    createdAt: now,
    expiresAt: now + COMMAND_TTL_MS,
    result: null,
  };
  command.signature = sign(command, ref.id, secret);
  await setDoc(ref, command);
  return toView(ref.id, command);
}

function cleanArgs(args) {
  return args.app ? { app: String(args.app) } : {};
}

export async function getCommand(id) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(String(id))) throw httpError(400, '잘못된 명령 id 예요.');
  const snap = await getDoc(doc(requireDb(), COLLECTIONS.commands, id));
  if (!snap.exists()) throw httpError(404, '없는 명령이에요.');
  return toView(snap.id, snap.data());
}

// 화면을 열 때 한 번: 노트북 상태 + 최근 명령 5개
export async function getOverview() {
  const db = requireDb();
  const [statusSnap, recentSnap] = await Promise.all([
    getDoc(doc(db, COLLECTIONS.status, 'agent')),
    getDocs(query(collection(db, COLLECTIONS.commands), orderBy('createdAt', 'desc'), limit(5))),
  ]);
  const agent = statusSnap.exists() ? statusSnap.data() : null;
  return {
    signingReady: signingReady(),
    // 사이트(Vercel)가 배포한 커밋. 운영 사이트(main)일 때만 노트북 버전과 비교한다 (미리보기는 다른 브랜치라 비교 안 함)
    site: { commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null, production: process.env.VERCEL_ENV === 'production' },
    agent: agent && {
      online: Boolean(agent.lastSeenAt && Date.now() - agent.lastSeenAt < AGENT_ONLINE_MS),
      lastSeenAt: agent.lastSeenAt || null,
      host: agent.host || null,
      branch: agent.branch || null,
      commit: agent.commit || null,
      apps: Array.isArray(agent.apps) ? agent.apps : [],
      managed: Array.isArray(agent.managed) ? agent.managed : [],
      selfName: agent.selfName || null,
      signingReady: Boolean(agent.signingReady),
    },
    recent: recentSnap.docs.map((d) => toView(d.id, d.data())),
  };
}

function toView(id, c) {
  return {
    id,
    action: c.action,
    args: c.args || {},
    status: c.status,
    createdAt: c.createdAt,
    finishedAt: c.finishedAt || null,
    result: c.result || null,
  };
}
