// 외국 코인 뉴스 읽기 (노트북, mpc-improve 가 3분마다 띄움). 기록: worker/data/news/coin.json → 뉴스 직원이 쓴다.
// 키·주문·Firestore·AI 없음. 한 곳이 실패해도 나머지는 계속. 실패는 기록 파일의 feeds 칸에.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from './backtest-cli.js';
import { readJson, writeJson } from './coinData.js';
import { NEWS_FEEDS, addNews, parseFeed } from './coinNews.js';

export const newsPath = (dataDir) => resolve(dataDir, 'news', 'coin.json');

async function getText(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; mpc-news/1.0)', accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export async function runNews({ now = Date.now(), dataDir = DATA_DIR, getTextFn = getText } = {}) {
  const path = newsPath(dataDir);
  const log = readJson(path, {});
  const feeds = { ...(log.feeds || {}) };
  const got = await Promise.all(NEWS_FEEDS.map(async (f) => {
    try {
      const items = parseFeed(await getTextFn(f.url));
      if (!items.length) throw new Error('기사 0개');
      feeds[f.source] = { ok: true, at: now, items: items.length };
      return items.map((x) => ({ ...x, source: f.source }));
    } catch (e) {
      feeds[f.source] = { ...(feeds[f.source] || {}), ok: false, error: String(e.message).slice(0, 120), failedAt: now };
      return [];
    }
  }));
  const r = addNews(log, got.flat(), now);
  writeJson(path, { ...r.log, feeds, at: now });
  const bad = NEWS_FEEDS.filter((f) => !feeds[f.source].ok).map((f) => f.source);
  if (bad.length === NEWS_FEEDS.length) throw new Error('외국 뉴스를 한 곳도 못 읽었어요');
  return { fresh: r.fresh, message: `새 신호 ${r.fresh.length}개${bad.length ? ` · 못 읽음 ${bad.join(', ')}` : ''}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runNews().then((r) => console.log(r.message)).catch((e) => { console.error('외국 뉴스 실패:', e.message); process.exit(1); });
}
