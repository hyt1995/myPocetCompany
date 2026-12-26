// 코인 매매 프로그램 설정 (.env). 실제 주문 스위치·한도는 여기(노트북)에만 있고 사이트나 DB 에서 바꿀 수 없다.

import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { REPO_DIR } from './paths.js';

const env = process.env;
const yes = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').trim().toLowerCase());
// 한도(원): 없으면 기본값, 잘못 적었으면 0 = 막음 (기본값으로 돌아가지 않는다)
const krwLimit = (key, fallback) => {
  if (env[key] == null || env[key].trim() === '') return fallback;
  const v = Number(env[key]);
  return Number.isFinite(v) && v > 0 ? v : 0;
};

// 켤 때의 저장소 git 커밋 앞 7자리 (.git 파일만 읽음, 실패하면 null) → 디지스트 '노트북 코드'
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

export const config = {
  code: gitHead(REPO_DIR),
  host: env.COIN_WORKER_NAME || hostname(),
  firebase: { apiKey: env.FIREBASE_API_KEY, appId: env.FIREBASE_APPID, projectId: env.FIREBASE_PROJECT_ID || 'focus-app-76679' },
  upbit: { accessKey: (env.UPBIT_ACCESS_KEY || '').trim(), secretKey: (env.UPBIT_SECRET_KEY || '').trim() },
  live: {
    enabled: yes(env.UPBIT_LIVE_ENABLED), // 기본: 실제 주문 꺼짐
    hasKeys: Boolean((env.UPBIT_ACCESS_KEY || '').trim() && (env.UPBIT_SECRET_KEY || '').trim()),
    secret: (env.COMMAND_SIGNING_SECRET || '').trim(),
    maxOrderKrw: krwLimit('UPBIT_LIVE_MAX_ORDER_KRW', 50_000),
    maxDailyKrw: krwLimit('UPBIT_LIVE_MAX_DAILY_KRW', 200_000),
  },
  heartbeatMs: 5 * 60_000,
};

export const configProblems = () => (config.firebase.apiKey && config.firebase.appId ? [] : ['FIREBASE_API_KEY, FIREBASE_APPID 가 없어요.']);
