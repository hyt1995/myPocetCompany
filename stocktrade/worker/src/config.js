// 주식 매매 프로그램 설정 (.env)

import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

// 켤 때의 코드 버전 = 저장소 git 커밋 앞 7자리 (git 명령 없이 .git 파일만 읽음, 실패하면 null). 상태 문서 → 디지스트 '노트북 코드' (2026-12-26)
export function gitHead(repoDir) {
  const hex = (v) => (/^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : null);
  try {
    const head = readFileSync(join(repoDir, '.git', 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return hex(head);
    const ref = head.slice(4).trim();
    if (!/^refs\/[\w./-]+$/.test(ref) || ref.includes('..')) return null;
    try {
      return hex(readFileSync(join(repoDir, '.git', ref), 'utf8').trim());
    } catch {
      const line = readFileSync(join(repoDir, '.git', 'packed-refs'), 'utf8').split('\n').find((l) => l.trim().endsWith(` ${ref}`));
      return line ? hex(line.trim().split(' ')[0]) : null;
    }
  } catch {
    return null;
  }
}
const yes = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').trim().toLowerCase());

export const config = {
  version: '1.0.0',
  code: gitHead(resolve(ROOT, '../..')), // 켤 때의 git 커밋 (상태 문서 → 디지스트 '노트북 코드')
  host: env.STOCK_WORKER_NAME || hostname(),
  dataDir: resolve(ROOT, 'data'),
  firebase: {
    apiKey: env.FIREBASE_API_KEY,
    appId: env.FIREBASE_APPID,
    projectId: env.FIREBASE_PROJECT_ID || 'focus-app-76679',
  },
  toss: {
    clientId: (env.TOSS_CLIENT_ID || '').trim(),
    clientSecret: (env.TOSS_CLIENT_SECRET || '').trim(),
  },
  live: {
    enabled: yes(env.TOSS_LIVE_ENABLED),
    maxOrderKrw: Math.max(0, Number(env.TOSS_LIVE_MAX_ORDER_KRW || 500000) || 0),
    secret: (env.COMMAND_SIGNING_SECRET || '').trim(),
  },
  heartbeatMs: 5 * 60_000,
};

export function checkConfig() {
  const problems = [];
  if (!config.firebase.apiKey || !config.firebase.appId) problems.push('FIREBASE_API_KEY, FIREBASE_APPID 가 없어요.');
  if (!config.toss.clientId || !config.toss.clientSecret) problems.push('TOSS_CLIENT_ID, TOSS_CLIENT_SECRET 이 없어요 (토스 시세 없이는 매매 판단을 못 해요).');
  if (config.live.enabled && !config.live.secret) problems.push('실제 주문을 켰는데 COMMAND_SIGNING_SECRET 이 없어요.');
  return problems;
}
