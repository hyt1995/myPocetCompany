// 수집기 설정 (.env). 키가 없으면 그 부분만 건너뛴다.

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
const has = (k) => Boolean((env[k] || '').trim());

export const config = {
  version: '1.1.0',
  code: gitHead(resolve(ROOT, '../..')), // 켤 때의 git 커밋 (상태 문서 → 디지스트 '노트북 코드')
  host: env.COLLECTOR_NAME || hostname(),
  root: ROOT,
  dataDir: resolve(ROOT, 'data'),
  python: env.PYTHON_BIN || 'python3',
  firebase: {
    apiKey: env.FIREBASE_API_KEY,
    appId: env.FIREBASE_APPID,
    projectId: env.FIREBASE_PROJECT_ID || 'focus-app-76679',
  },
  naver: {
    clientId: (env.NAVER_CLIENT_ID || '').trim(),
    clientSecret: (env.NAVER_CLIENT_SECRET || '').trim(),
    legacy: ['1', 'true', 'yes'].includes(String(env.NAVER_API_LEGACY || '').toLowerCase()),
  },
  proxyBase: env.KSKILL_PROXY_BASE_URL || 'https://k-skill-proxy.nomadamas.org',
  heartbeatMs: 5 * 60_000,
};

// 화면에 보여 줄 키 상태 (값은 절대 내보내지 않는다)
export function keyStatus() {
  return {
    toss: has('TOSS_CLIENT_ID') && has('TOSS_CLIENT_SECRET'),
    dart: has('DART_API_KEY'),
    krx: has('KRX_API_KEY'),
    naver: has('NAVER_CLIENT_ID') && has('NAVER_CLIENT_SECRET'),
  };
}

export function checkConfig() {
  const problems = [];
  if (!config.firebase.apiKey || !config.firebase.appId) problems.push('FIREBASE_API_KEY, FIREBASE_APPID 가 없어요.');
  return problems;
}
