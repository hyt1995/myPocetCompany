// 외국 코인 뉴스 + 거래소 경고 읽기 (노트북, mpc-coin 이 3분마다 띄움). 기록: data/news/coin.json → 뉴스 직원이 쓴다.
// 키·주문·Firestore·AI 없음. 한 곳이 실패해도 나머지는 계속. 실패는 기록 파일의 feeds 칸에.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEWS_FEEDS, addNews, feedDue, parseFeed } from '../../news.mjs';
import { BINANCE_URL, UPBIT_URL, addNotices, parseBinance, parseUpbit } from '../../notices.mjs';
import { readJson, writeJson } from './data.js';
import { DATA_DIR } from './paths.js';

export const newsPath = (dataDir) => resolve(dataDir, 'news', 'coin.json');

async function getText(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; mpc-news/1.0)', accept: 'application/rss+xml, application/xml, text/xml, application/json', ...(url.includes('binance.com') ? { clienttype: 'web', lang: 'en' } : {}) }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export async function runNews({ now = Date.now(), dataDir = DATA_DIR, getTextFn = getText } = {}) {
  const path = newsPath(dataDir);
  const log = readJson(path, {});
  const feeds = { ...(log.feeds || {}) };
  for (const k of Object.keys(feeds)) if (![...NEWS_FEEDS.map((f) => f.source), '업비트 유의종목', '바이낸스 공지'].includes(k)) delete feeds[k];
  const due = NEWS_FEEDS.filter((f) => feedDue(f, feeds[f.source], now));
  const got = await Promise.all(due.map(async (f) => {
    try {
      const items = parseFeed(await getTextFn(f.url));
      if (!items.length) throw new Error('기사 0개');
      feeds[f.source] = { ok: true, at: now, tried: now, items: items.length };
      return items.map((x) => ({ ...x, source: f.source }));
    } catch (e) {
      feeds[f.source] = { ...(feeds[f.source] || {}), ok: false, error: String(e.message).slice(0, 120), failedAt: now, tried: now };
      return [];
    }
  }));
  // 거래소 경고 (업비트 유의종목·바이낸스 상장폐지 공지)
  const notice = {};
  for (const [key, source, url, parse] of [['upbit', '업비트 유의종목', UPBIT_URL, parseUpbit], ['binance', '바이낸스 공지', BINANCE_URL, parseBinance]]) {
    try { notice[key] = parse(JSON.parse(await getTextFn(url))); feeds[source] = { ok: true, at: now }; }
    catch (e) { feeds[source] = { ...(feeds[source] || {}), ok: false, error: String(e.message).slice(0, 120), failedAt: now }; }
  }
  const n = addNotices(log, notice, now);
  const r = addNews(n.log, got.flat(), now);
  r.fresh.push(...n.fresh);
  writeJson(path, { ...r.log, feeds, at: now });
  const bad = Object.keys(feeds).filter((k) => !feeds[k].ok);
  if (NEWS_FEEDS.every((f) => !feeds[f.source]?.ok)) throw new Error('외국 뉴스를 한 곳도 못 읽었어요');
  return { fresh: r.fresh, message: `새 신호 ${r.fresh.length}개${bad.length ? ` · 못 읽음 ${bad.join(', ')}` : ''}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runNews().then((r) => console.log(r.message)).catch((e) => { console.error('외국 뉴스 실패:', e.message); process.exit(1); });
}
