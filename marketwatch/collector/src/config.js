// 수집기 설정 (.env). 키가 없으면 그 부분만 건너뛴다.

import { hostname } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const has = (k) => Boolean((env[k] || '').trim());

export const config = {
  version: '1.1.0',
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
