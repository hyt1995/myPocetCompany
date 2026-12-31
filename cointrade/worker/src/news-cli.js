// 외국 코인 뉴스 + 거래소 경고 읽기 (노트북, mpc-coin 이 3분마다 띄움). 기록: data/news/coin.json → 뉴스 직원이 쓴다.
// 키·주문·Firestore·AI 없음. 한 곳이 실패해도 나머지는 계속. 실패는 기록 파일의 feeds 칸에.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEWS_FEEDS, addNews, feedDue, parseFeed, refusedWaitMin } from '../../news.mjs';
import { BINANCE_URL, UPBIT_URL, addNotices, parseBinance, parseUpbit } from '../../notices.mjs';
import { readJson, writeJson } from './data.js';
import { DATA_DIR } from './paths.js';

export const newsPath = (dataDir) => resolve(dataDir, 'news', 'coin.json');

// prev = 지난번 { etag, lastModified } → 바뀐 것이 없으면 사이트가 304 로 짧게 답한다 (요청 한도를 덜 씀).
// 돌려줌: 글자 또는 { text, etag, lastModified, notModified }. 거절이면 오류에 retryAfterSec (Retry-After 머리말).
async function getText(url, prev = {}) {
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; mpc-news/1.0)', accept: 'application/rss+xml, application/xml, text/xml, application/json', ...(prev.etag ? { 'if-none-match': prev.etag } : {}), ...(prev.lastModified ? { 'if-modified-since': prev.lastModified } : {}), ...(url.includes('binance.com') ? { clienttype: 'web', lang: 'en' } : {}) }, signal: AbortSignal.timeout(12_000) });
  if (res.status === 304) return { text: '', notModified: true, etag: prev.etag, lastModified: prev.lastModified };
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status}`);
    const ra = Number(res.headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) e.retryAfterSec = ra;
    throw e;
  }
  return { text: await res.text(), etag: res.headers.get('etag') || undefined, lastModified: res.headers.get('last-modified') || undefined };
}

export async function runNews({ now = Date.now(), dataDir = DATA_DIR, getTextFn = getText } = {}) {
  const path = newsPath(dataDir);
  const log = readJson(path, {});
  const feeds = { ...(log.feeds || {}) };
  for (const k of Object.keys(feeds)) if (![...NEWS_FEEDS.map((f) => f.source), '업비트 유의종목', '바이낸스 공지'].includes(k)) delete feeds[k];
  const due = NEWS_FEEDS.filter((f) => feedDue(f, feeds[f.source], now));
  const got = await Promise.all(due.map(async (f) => {
    const prev = feeds[f.source] || {};
    try {
      const got = await getTextFn(f.url, { etag: prev.etag, lastModified: prev.lastModified });
      const r = typeof got === 'string' ? { text: got } : got;
      const keep = { ...(r.etag ? { etag: r.etag } : {}), ...(r.lastModified ? { lastModified: r.lastModified } : {}) };
      if (r.notModified) { feeds[f.source] = { ok: true, at: now, tried: now, items: prev.items || 0, ...keep }; return []; } // 새 글 없음
      const items = parseFeed(r.text);
      if (!items.length) throw new Error('기사 0개');
      feeds[f.source] = { ok: true, at: now, tried: now, items: items.length, ...keep };
      return items.map((x) => ({ ...x, title: f.dropSuffix && x.title.endsWith(f.dropSuffix) ? x.title.slice(0, -f.dropSuffix.length) : x.title, source: f.source }));
    } catch (e) {
      const refused = /HTTP 4\d\d/.test(e.message);
      const next = { ...prev, ok: false, failedAt: now, tried: now, fails: refused && prev.ok === false ? (prev.fails || 1) + 1 : 1, retryAfterSec: e.retryAfterSec };
      const msg = String(e.message).slice(0, 100);
      feeds[f.source] = { ...next, error: refused ? `${msg} · ${refusedWaitMin(next)}분 쉬고 다시` : msg };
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
