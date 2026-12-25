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
  coinSummary: env.COIN_SUMMARY_PATH ? resolve(env.COIN_SUMMARY_PATH) : resolve(REPO_DIR, 'worker', 'data', 'backtest', 'coin_summary.json'), // 코인 규칙표 과거 시험 (worker npm run backtest, 읽기만)
  coinBacktestCli: resolve(REPO_DIR, 'worker', 'src', 'backtest-cli.js'), // 코인 과거 시험 프로그램 (매일 05:20 자식 프로세스로 띄움, 가져오지 않음)
  coinPaperCli: resolve(REPO_DIR, 'worker', 'src', 'coinpaper-cli.js'), // 코인 모의 직원 (매시간 :03 자식 프로세스, 가져오지 않음)
  coinNewsCli: resolve(REPO_DIR, 'worker', 'src', 'coinnews-cli.js'), // 외국 코인 뉴스 RSS (3분마다 자식 프로세스)
  coinPaperSummary: env.COIN_PAPER_SUMMARY_PATH ? resolve(env.COIN_PAPER_SUMMARY_PATH) : resolve(REPO_DIR, 'worker', 'data', 'coinpaper', 'summary.json'), // 코인 모의 직원 결과 (읽기만)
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
