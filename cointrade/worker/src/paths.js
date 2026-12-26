// 노트북 파일 위치. 전부 cointrade/worker/data/ (GitHub 에 안 올라감).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_DIR = resolve(WORKER_DIR, '../..');
export const DATA_DIR = resolve(WORKER_DIR, 'data');
export const files = (dataDir = DATA_DIR) => ({
  members: resolve(dataDir, 'members.json'), // 사이트에서 고친 전략의 사본 (mpc-coin 이 씀)
  backtest: resolve(dataDir, 'backtest', 'coin_summary.json'),
  paperState: resolve(dataDir, 'coinpaper', 'state.json'),
  paper: resolve(dataDir, 'coinpaper', 'summary.json'),
  runs: resolve(dataDir, 'runs.json'), // 마지막 실행 결과·코드 버전 (디지스트가 읽음)
  journal: resolve(dataDir, 'upbit', 'journal.json'), // 실제 주문 장부
});
