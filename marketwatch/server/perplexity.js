// 퍼플렉시티 Search API (검색 결과 + 페이지 본문 일부). 요청 1번에 검색어 5개까지 = $0.005.
// 비용은 회사 AI 장부·하루 한도에 같이 들어간다. 키: Vercel 환경변수 PERPLEXITY_API_KEY

import { doc, increment, setDoc } from 'firebase/firestore';
import { COLLECTIONS } from '../protocol.mjs';
import { chargeExternal, checkAiBudget, PERPLEXITY_SEARCH_USD, requireDb } from '../core/server';

// 퍼플렉시티 크레딧 장부 (충전 기록·쓴 돈 합계): mpc_mw_status/perplexity
export const PPLX_DOC = 'perplexity';

async function countSpend(units) {
  try {
    await setDoc(
      doc(requireDb(), COLLECTIONS.status, PPLX_DOC),
      { spentUsd: increment(PERPLEXITY_SEARCH_USD), requests: increment(1), queries: increment(units), lastAt: Date.now() },
      { merge: true },
    );
  } catch (err) {
    console.error('[perplexity] 쓴 돈 기록 실패:', err.message);
  }
}

const URL = 'https://api.perplexity.ai/search';
const PER_REQUEST = 5;

export function hasPerplexity() {
  return Boolean((process.env.PERPLEXITY_API_KEY || '').trim());
}

// queries: 문자열 배열. 반환: [{ query, results: [{ title, url, snippet, date }] }]
export async function searchPerplexity(queries, { maxResults = 4, maxTokensPerPage = 600, recency = 'day', country = 'KR', purpose = 'market' } = {}) {
  const key = (process.env.PERPLEXITY_API_KEY || '').trim();
  if (!key || !queries.length) return { groups: [], requests: 0, costUsd: 0, error: key ? null : 'PERPLEXITY_API_KEY 가 없어요.' };
  const groups = [];
  let requests = 0;
  let error = null;
  for (let i = 0; i < queries.length; i += PER_REQUEST) {
    const batch = queries.slice(i, i + PER_REQUEST);
    await checkAiBudget();
    try {
      const res = await fetch(URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: batch.length === 1 ? batch[0] : batch,
          max_results: maxResults,
          max_tokens_per_page: maxTokensPerPage,
          search_recency_filter: recency,
          country,
        }),
        signal: AbortSignal.timeout(30000),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message || data?.detail || `HTTP ${res.status}`);
      requests += 1;
      await chargeExternal({ department: 'investment', purpose, provider: 'perplexity-search', costUsd: PERPLEXITY_SEARCH_USD, units: batch.length });
      await countSpend(batch.length);
      // 검색어가 여러 개면 results 가 검색어별 배열로 온다
      const raw = data?.results || [];
      const perQuery = batch.length === 1 ? [raw] : Array.isArray(raw[0]) ? raw : batch.map(() => raw);
      batch.forEach((q, j) =>
        groups.push({
          query: q,
          results: (perQuery[j] || []).map((r) => ({ title: r.title || r.url, url: r.url, snippet: String(r.snippet || '').slice(0, 2500), date: r.date || null })),
        }),
      );
    } catch (err) {
      error = `퍼플렉시티 검색 실패: ${err.message}`;
      if (err.status === 429 || /한도/.test(err.message)) throw err;
    }
  }
  return { groups, requests, costUsd: requests * PERPLEXITY_SEARCH_USD, error };
}
