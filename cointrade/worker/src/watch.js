// 보유 중 손절·익절 1분 확인 (노트북 mpc-coin 안에서 1분마다). 계산은 ../../watch.mjs, 여기는 파일·업비트만.
//   모의 계산(paper-cli.js)이 남긴 data/coinpaper/watch.json 의 보유분마다 업비트 '지금 도는 봉' 1개를 받아 (코인·봉 묶음당 요청 1번)
//   손절·익절에 닿았으면 data/coinpaper/exits.json 에 기록 → 모의 계산을 한 번 더 부른다. 공개 시세만, 키·주문·Firestore 없음.

import { resolve } from 'node:path';
import { TIMEFRAME_MS } from '../../rules.mjs';
import { checkWatch, exitKey, pruneExits } from '../../watch.mjs';
import { getJson, upbitRowsToCandles } from './candles.js';
import { readJson, writeJson } from './store-json.js';
import { DATA_DIR } from './paths.js';

const UPBIT_PATH = { '5m': 'minutes/5', '15m': 'minutes/15', '1h': 'minutes/60', '4h': 'minutes/240', '1d': 'days' };

export const watchPaths = (dataDir = DATA_DIR) => ({
  items: resolve(dataDir, 'coinpaper', 'watch.json'),
  exits: resolve(dataDir, 'coinpaper', 'exits.json'),
});

// 1번 확인. 돌려주는 것: { checked 본 보유분, fired 새로 판 것 [], problems }
export async function runWatch({ dataDir = DATA_DIR, now = Date.now(), getJsonFn = getJson, sleepMs = 120 } = {}) {
  const p = watchPaths(dataDir);
  const items = readJson(p.items, {}).items || [];
  if (!items.length) return { checked: 0, fired: [], problems: [] };
  const old = readJson(p.exits, {}).events || [];
  const done = new Set(old.map(exitKey));
  const todo = items.filter((it) => !done.has(exitKey(it)) && UPBIT_PATH[it.timeframe]);
  const pairs = [...new Set(todo.map((it) => `${it.symbol}|${it.timeframe}`))];
  const bars = {};
  const problems = [];
  for (const [k, pair] of pairs.entries()) {
    const [symbol, tf] = pair.split('|');
    try {
      const rows = await getJsonFn(`https://api.upbit.com/v1/candles/${UPBIT_PATH[tf]}?market=KRW-${encodeURIComponent(symbol)}&count=1`);
      const bar = upbitRowsToCandles(rows).at(-1);
      if (bar) bars[pair] = bar;
    } catch (e) { problems.push(`${symbol}: ${e.message}`); }
    if (sleepMs && k < pairs.length - 1) await new Promise((r) => setTimeout(r, sleepMs)); // 업비트 요청 한도(초당 10번) 아래로
  }
  const fired = checkWatch(todo, bars, { now, tfMs: TIMEFRAME_MS, done });
  if (fired.length) writeJson(p.exits, { events: pruneExits([...old, ...fired], now) });
  return { checked: todo.length, fired, problems };
}
