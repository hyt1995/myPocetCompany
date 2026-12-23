// 뉴스: 네이버 뉴스 검색 (키가 있으면 공식 API, 없으면 k-skill 무료 프록시) + 기사 본문 일부 읽기.
// 검색어 = 조사 설정의 검색어 + 이번에 급등한 종목·코인 이름 (프로그램이 자동으로 만든다).
// 같은 날 검색·본문은 newsbook.js 장부로 되풀이하지 않는다.

import { decodeHtml, extractArticleText, newsHost } from '../../compute.mjs';
import { config } from './config.js';
import { getHtml, getJson, sleep } from './http.js';
import { NewsBook } from './newsbook.js';

const PROXY_MAX_QUERIES = 12; // 남의 무료 서버라 한 번에 너무 많이 부르지 않는다

export function newsMode() {
  const { clientId, clientSecret, legacy } = config.naver;
  if (clientId && clientSecret) return legacy ? 'naver-legacy' : 'naver-hub';
  return 'kskill-proxy';
}

export async function search(query, display) {
  const mode = newsMode();
  const q = encodeURIComponent(query);
  if (mode === 'naver-legacy') {
    const d = await getJson(`https://openapi.naver.com/v1/search/news.json?query=${q}&display=${display}&sort=date`, {
      headers: { 'X-Naver-Client-Id': config.naver.clientId, 'X-Naver-Client-Secret': config.naver.clientSecret },
    });
    return d.items || [];
  }
  if (mode === 'naver-hub') {
    try {
      const d = await getJson(`https://naverapihub.apigw.ntruss.com/search/v1/news?query=${q}&display=${display}&sort=date`, {
        headers: { 'X-NCP-APIGW-API-KEY-ID': config.naver.clientId, 'X-NCP-APIGW-API-KEY': config.naver.clientSecret },
      });
      return d.items || [];
    } catch (err) {
      // HUB 뉴스 주소가 다르거나 막히면 프록시로 대신 (다음 갱신 때 다시 시도)
      if (!/HTTP (401|403)/.test(err.message)) {
        const d = await getJson(`${config.proxyBase}/v1/naver-news/search?q=${q}&display=${display}&sort=date`);
        return d.items || [];
      }
      throw err;
    }
  }
  const d = await getJson(`${config.proxyBase}/v1/naver-news/search?q=${q}&display=${display}&sort=date`);
  return d.items || [];
}

// 본문 읽기: 네이버 뉴스 주소 먼저(모양이 일정), 실패하면 언론사 원문 주소. 결과 { text, reason, host } — 언론사별 기록용.
export async function readBody(item) {
  const links = [...new Set([item.link, item.originalLink].filter((u) => /^https?:\/\//.test(u || '')))];
  links.sort((a, b) => Number(/^https:\/\/n\.news\.naver\.com\//.test(b)) - Number(/^https:\/\/n\.news\.naver\.com\//.test(a)));
  if (!links.length) return { text: null, reason: 'no-link', host: null };
  let last = { text: null, reason: 'error', host: newsHost(links[0]) };
  for (const url of links) {
    const host = newsHost(url);
    try {
      const { bytes, contentType } = await getHtml(url, { timeoutMs: 10000 });
      const text = extractArticleText(decodeHtml(bytes, contentType), 1500);
      if (text.length > 80) return { text, reason: 'ok', host };
      last = { text: null, reason: 'short', host };
    } catch (err) {
      last = { text: null, reason: err.reason || 'error', host };
    }
  }
  return last;
}

// 종류(coin·stock)마다 하루 장부 하나. 무료 프록시는 남의 서버라 한 번에 검색 12번까지.
const books = {};
export function newsBook(kind) {
  if (!books[kind]) books[kind] = new NewsBook({ search, readBody, sleep, maxQueries: newsMode() === 'kskill-proxy' ? PROXY_MAX_QUERIES : Infinity });
  books[kind].maxQueries = newsMode() === 'kskill-proxy' ? PROXY_MAX_QUERIES : Infinity;
  return books[kind];
}

// plan: { keywords, subjects: [{ query, about }], perQuery, bodyFetch, refreshMs, includeKeywords } — about = 종목코드·코인 심볼
export async function collectNews(kind, plan, errors) {
  const r = await newsBook(kind).collect(plan, errors);
  return { mode: newsMode(), ...r };
}
