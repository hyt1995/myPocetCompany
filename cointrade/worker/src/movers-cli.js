// 오늘 많이 오른 코인 분석 (노트북, mpc-coin 이 1시간마다 띄움). 결과: data/movers.json (최근 60일 기록은 data/movers-history.json).
// 키·주문·Firestore·AI 없음.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TICKER_URL, caughtBy, explain, pickMovers } from '../../movers.mjs';
import { UPBIT_URL } from '../../notices.mjs';
import { fetchUpbitCandles, getJson } from './candles.js';
import { httpJson, readJson, writeJson } from './data.js';
import { loadMembers } from './members.js';
import { newsPath } from './news-cli.js';
import { DATA_DIR, files } from './paths.js';
import { surgePath } from './surge-cli.js';

const DAY = 86400e3;
export const moversPath = (dataDir) => resolve(dataDir, 'movers.json');

export async function runMovers({ now = Date.now(), dataDir = DATA_DIR, getUpbitJson = getJson, getBinance = httpJson, sleepMs = 120 } = {}) {
  const [tickers, markets] = [await getUpbitJson(TICKER_URL), await getUpbitJson(UPBIT_URL)];
  const market = pickMovers(tickers, markets);
  const articles = readJson(newsPath(dataDir), {}).read || [];
  const members = loadMembers(dataDir);
  const paper = readJson(files(dataDir).paper, null);
  const surges = readJson(surgePath(dataDir), {}).signals || [];
  const since = now - 3 * DAY;
  const day0 = Math.floor(now / DAY) * DAY;
  const list = [];
  for (const m of market.movers) {
    const candles = await fetchUpbitCandles(`KRW-${m.coin}`, '15m', { since, until: now, getJson: getUpbitJson, sleepMs });
    const world = await getBinance(`https://api.binance.com/api/v3/klines?symbol=${m.coin}USDT&interval=15m&startTime=${day0}&limit=100`)
      .then((ks) => ks.map((k) => ({ time: k[0], open: Number(k[1]), close: Number(k[4]), qv: Number(k[7]), tbq: Number(k[10]) }))).catch(() => null); // 바이낸스에 없는 코인
    list.push({ ...explain(m, { candles, world, market, articles, now, since }), caught: caughtBy(m.coin, members, paper, now, surges) });
  }
  const date = new Date(now).toISOString().slice(0, 10); // 09시~09시 하루 = UTC 날짜
  const out = { at: now, date, total: market.total, up: market.up, median: market.median, btc: market.btc, movers: list };
  writeJson(moversPath(dataDir), out);
  const hp = resolve(dataDir, 'movers-history.json');
  const hist = readJson(hp, {});
  hist[date] = out;
  writeJson(hp, Object.fromEntries(Object.entries(hist).sort().slice(-60)));
  return { message: `5% 넘게 오른 코인 ${list.length}개 (전체 ${market.total}개 중 ${market.up}개 상승)` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMovers().then((r) => console.log(r.message)).catch((e) => { console.error('오른 코인 분석 실패:', e.message); process.exit(1); });
}
