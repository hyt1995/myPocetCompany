// 거래대금이 갑자기 늘어난 코인 찾기 (노트북, mpc-coin 이 5분마다 띄움). 기록: data/surge.json. 키·주문·Firestore·AI 없음.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TICKER_URL } from '../../movers.mjs';
import { scanSurge } from '../../surge.mjs';
import { getJson } from './candles.js';
import { readJson, writeJson } from './data.js';
import { DATA_DIR } from './paths.js';

export const surgePath = (dataDir) => resolve(dataDir, 'surge.json');

export async function runSurge({ now = null, dataDir = DATA_DIR, getUpbitJson = getJson } = {}) {
  const tickers = await getUpbitJson(TICKER_URL);
  const r = scanSurge(readJson(surgePath(dataDir), {}), tickers, now ?? Date.now()); // 받은 뒤의 시각 = 알게 된 시각
  writeJson(surgePath(dataDir), r.log);
  return { fresh: r.fresh, message: !r.compared ? `코인 ${r.total}개 시세를 모으는 중 (5분 뒤부터 비교)` : `코인 ${r.total}개 중 새로 급증 ${r.fresh.length}개${r.fresh.length ? `: ${r.fresh.map((s) => s.coin).join(', ')}` : ''}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSurge().then((r) => console.log(r.message)).catch((e) => { console.error('급증 코인 찾기 실패:', e.message); process.exit(1); });
}
