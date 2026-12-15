// 뉴스: 네이버 뉴스 검색 (키가 있으면 공식 API, 없으면 k-skill 무료 프록시) + 기사 본문 일부 읽기.
// 검색어 = 조사 설정의 검색어 + 이번에 급등한 종목·코인 이름 (프로그램이 자동으로 만든다).

import { dedupeNews, extractArticleText, normalizeNews } from '../../compute.mjs';
import { config } from './config.js';
import { getJson, getText, sleep } from './http.js';

const PROXY_MAX_QUERIES = 12; // 남의 무료 서버라 한 번에 너무 많이 부르지 않는다

export function newsMode() {
  const { clientId, clientSecret, legacy } = config.naver;
  if (clientId && clientSecret) return legacy ? 'naver-legacy' : 'naver-hub';
  return 'kskill-proxy';
}

async function search(query, display) {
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

async function readBody(item) {
  // 네이버 뉴스 주소가 있으면 그것(모양이 일정), 없으면 언론사 원문 주소 (무료 프록시 결과는 대부분 원문 주소만 준다)
  const links = [item.link, item.originalLink].filter((u) => /^https:\/\//.test(u || ''));
  const url = links.find((u) => /^https:\/\/n\.news\.naver\.com\//.test(u)) || links[0];
  if (!url) return null;
  const html = await getText(url, { timeoutMs: 10000 });
  const text = extractArticleText(html, 1500);
  return text.length > 80 ? text : null;
}

// subjects: [{ query, about }] — about = 종목코드·코인 심볼 (AI 분석이 어느 후보의 뉴스인지 안다)
export async function collectNews({ keywords, subjects, perQuery, bodyFetch }, errors) {
  const mode = newsMode();
  let queries = [...subjects.map((s) => ({ query: s.query, about: s.about })), ...keywords.map((k) => ({ query: k, about: null }))];
  if (mode === 'kskill-proxy') queries = queries.slice(0, PROXY_MAX_QUERIES);

  const all = [];
  for (const q of queries) {
    try {
      const items = normalizeNews(await search(q.query, perQuery), q.query).map((it) => ({ ...it, about: q.about }));
      all.push(...items);
    } catch (err) {
      errors.push({ where: `news:${q.query}`, message: String(err.message).slice(0, 200) });
    }
    await sleep(250);
  }
  const items = dedupeNews(all).sort((a, b) => (b.pubAt || 0) - (a.pubAt || 0));

  // 본문: 후보 관련 기사 먼저, 검색어마다 최신 1~2건
  const picks = [];
  const perQ = new Map();
  for (const it of [...items.filter((i) => i.about), ...items.filter((i) => !i.about)]) {
    if (picks.length >= bodyFetch) break;
    const n = perQ.get(it.query) || 0;
    if (n >= (it.about ? 2 : 1)) continue;
    perQ.set(it.query, n + 1);
    picks.push(it);
  }
  for (const it of picks) {
    try {
      it.body = await readBody(it);
    } catch (err) {
      errors.push({ where: 'news:body', message: String(err.message).slice(0, 160) });
    }
    await sleep(300);
  }
  return { mode, queries: queries.map((q) => q.query), items: items.slice(0, 120) };
}
