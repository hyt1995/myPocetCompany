// 노트북 관리 프로그램 설정 (.env). 이 프로그램은 매매 프로그램과 따로 돈다.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signingSecret } from '../../signing.mjs';
import { managedApps } from './plan.js';

const AGENT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

export const config = {
  agentDir: AGENT_DIR,
  repoDir: resolve(env.REPO_DIR || resolve(AGENT_DIR, '../..')),
  // 관리할 프로그램: 코인 매매·시장 현황판·주식 매매·매일 개선 루프는 항상. .env MANAGED_APPS("pm2이름:저장소안폴더", 쉼표)로 더할 수 있다.
  apps: managedApps(env.MANAGED_APPS),
  selfName: env.OPS_APP_NAME || 'mpc-ops',
  secret: signingSecret(env),
  firebase: {
    apiKey: env.FIREBASE_API_KEY,
    appId: env.FIREBASE_APPID,
    projectId: env.FIREBASE_PROJECT_ID || 'focus-app-76679',
  },
  bins: { git: env.GIT_BIN || 'git', npm: env.NPM_BIN || 'npm', pm2: env.PM2_BIN || 'pm2', node: process.execPath },
  // 로그에서 가릴 비밀 값을 읽어 올 .env 파일들 (저장소 기준)
  secretFiles: (env.SECRET_FILES || 'worker/.env,ops/agent/.env,marketwatch/collector/.env,stocktrade/worker/.env,improve/agent/.env,cointrade/worker/.env').split(',').map((s) => s.trim()).filter(Boolean),
  heartbeatMs: 5 * 60 * 1000,
  statePath: resolve(AGENT_DIR, '.state.json'),
};

export function checkConfig(c = config) {
  const problems = [];
  if (!c.firebase.apiKey || !c.firebase.appId) problems.push('FIREBASE_API_KEY, FIREBASE_APPID 가 없어요.');
  if (!c.secret) problems.push('COMMAND_SIGNING_SECRET 이 없어요 (사이트 Vercel 값과 같아야 해요). 실제 주문과 같은 키 하나로 노트북 명령에도 서명해요.');
  return problems;
}
