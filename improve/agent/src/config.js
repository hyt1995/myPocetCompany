// 매일 개선 루프 노트북 프로그램 설정 (.env). 키는 Firebase 두 개뿐. 서명·토큰 없음 (돈·코드를 움직이지 않는다).

import { hostname } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewDir } from '../../core/laptop.mjs';
import { gitHead } from './plan.js';

const AGENT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = resolve(AGENT_DIR, '../..');
const env = process.env;

export const config = {
  version: '1.0.0',
  code: gitHead(REPO_DIR), // 켤 때의 git 커밋 (디지스트 맨 위 '노트북 코드')
  host: env.IMPROVE_AGENT_NAME || hostname(),
  reviewDir: env.REVIEW_DIR ? resolve(env.REVIEW_DIR) : reviewDir(REPO_DIR), // 원자료 (노트북 mpc-stock 이 씀)
  strategiesSummary: env.STRATEGIES_SUMMARY_PATH ? resolve(env.STRATEGIES_SUMMARY_PATH) : resolve(REPO_DIR, 'stocklab', 'data', 'report', 'strategies_summary.json'), // stocklab 직원 규칙 과거 시험 (읽기만)
  dailyBtSummary: env.DAILYBT_SUMMARY_PATH ? resolve(env.DAILYBT_SUMMARY_PATH) : resolve(REPO_DIR, 'stocklab', 'data', 'report', 'dailybt_summary.json'), // 주식 하루봉 과거 시험 (mpc-stock 이 자동 실행, 읽기만)
  coinDataDir: env.COIN_DATA_DIR ? resolve(env.COIN_DATA_DIR) : resolve(REPO_DIR, 'cointrade', 'worker', 'data'), // 코인 과거 시험·모의 결과 (노트북 mpc-coin 이 씀, 읽기만)
  q2Summary: env.Q2_SUMMARY_PATH ? resolve(env.Q2_SUMMARY_PATH) : resolve(REPO_DIR, 'stocklab', 'data', 'report', 'q2_summary.json'), // stocklab report 가 만든 숫자 요약 (읽기만)
  statePath: resolve(AGENT_DIR, 'data', 'state.json'), // 마지막으로 처리한 요청 시각 (다시 켤 때 같은 요청을 또 하지 않게)
  firebase: {
    apiKey: env.FIREBASE_API_KEY,
    appId: env.FIREBASE_APPID,
    projectId: env.FIREBASE_PROJECT_ID || 'focus-app-76679',
  },
};

export function checkConfig() {
  const problems = [];
  if (!config.firebase.apiKey || !config.firebase.appId) problems.push('FIREBASE_API_KEY, FIREBASE_APPID 가 없어요.');
  return problems;
}

// 디지스트에 섞이면 안 되는 값 (가린다)
export const secretValues = () => [env.FIREBASE_API_KEY, env.FIREBASE_APPID].filter(Boolean);
