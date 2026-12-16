// 시장 현황판 계산 (순수 함수, 외부 의존 없음). 숫자는 여기서 프로그램이 계산하고, AI 는 설명만 쓴다.
// 수집기와 사이트가 같이 쓴다. 테스트: npm run test:marketwatch

const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
const round = (x, d = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const num = (x) => {
  const n = typeof x === 'string' ? Number(x.replace(/,/g, '')) : Number(x);
  return Number.isFinite(n) ? n : null;
};

export function moodLabel(score) {
  if (score == null) return '모름';
  if (score < 25) return '매우 나쁨';
  if (score < 45) return '나쁨';
  if (score <= 55) return '보통';
  if (score <= 75) return '좋음';
  return '과열';
}

// 부분 점수들의 가중 평균. 없는 부분은 빼고 나머지로 다시 나눈다.
function blend(parts) {
  const have = parts.filter((p) => p.score != null);
  if (!have.length) return { score: null, label: moodLabel(null), parts };
  const w = have.reduce((s, p) => s + p.weight, 0);
  const score = Math.round(have.reduce((s, p) => s + p.score * p.weight, 0) / w);
  return { score, label: moodLabel(score), parts: parts.map((p) => ({ ...p, score: round(p.score, 0) })) };
}

// 코인 분위기 0~100: 공포탐욕 35%, BTC 24시간 변화 25%, 오른 코인 비율 25%, 전체 시총 변화 15%
export function coinMood({ fearGreed, btcChangePct, breadthPct, mcapChangePct }) {
  return blend([
    { key: 'fearGreed', label: '공포탐욕지수', weight: 35, value: fearGreed, score: fearGreed == null ? null : clamp(fearGreed) },
    { key: 'btc', label: 'BTC 24시간', weight: 25, value: btcChangePct, score: btcChangePct == null ? null : clamp(50 + btcChangePct * 6) },
    { key: 'breadth', label: '오른 코인 비율', weight: 25, value: breadthPct, score: breadthPct == null ? null : clamp(breadthPct) },
    { key: 'mcap', label: '전체 시총 24시간', weight: 15, value: mcapChangePct, score: mcapChangePct == null ? null : clamp(50 + mcapChangePct * 8) },
  ]);
}

// 주식 분위기 0~100: 지수 변화 35%, 오른 종목 비율 35%, 외국인+기관 순매수 30%
// indexChangePct = 코스피·코스닥 평균, netBuyKrw = 두 시장 외국인+기관 순매수 합 (1조 = +10점)
// version 2 (2026-12-16): 수급 기준 1,000억 = 10점 → 1조 = 10점. 외국인이 조 단위로 사고팔면 수급 점수가 늘 0·100 으로 붙어서
//   하루 종일 분위기가 45 미만이던 문제 (12/15). 매매 모듈이 읽는 칸(mood.score)은 그대로.
export const STOCK_MOOD_VERSION = 2;
export const STOCK_FLOW_KRW_PER_10 = 1e12;
export function stockMood({ indexChangePct, breadthPct, netBuyKrw }) {
  return { ...stockMoodBlend({ indexChangePct, breadthPct, netBuyKrw }), version: STOCK_MOOD_VERSION };
}
function stockMoodBlend({ indexChangePct, breadthPct, netBuyKrw }) {
  return blend([
    { key: 'index', label: '지수 변화', weight: 35, value: indexChangePct, score: indexChangePct == null ? null : clamp(50 + indexChangePct * 12) },
    { key: 'breadth', label: '오른 종목 비율', weight: 35, value: breadthPct, score: breadthPct == null ? null : clamp(breadthPct) },
    { key: 'flow', label: '외국인+기관 순매수', weight: 30, value: netBuyKrw, score: netBuyKrw == null ? null : clamp(50 + (netBuyKrw / STOCK_FLOW_KRW_PER_10) * 10) },
  ]);
}

// ---------------------------------------------------------------- 코인

const STABLES = new Set(['USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'BUSD', 'USDE', 'PYUSD', 'EUR', 'AEUR', 'EURI', 'XUSD', 'USD1', 'BFUSD', 'RLUSD']);
const LEVERAGED = /(UP|DOWN|BULL|BEAR)$/;

// 바이낸스 24hr 티커 → USDT 마켓 정리 (스테이블·레버리지 토큰 제외), 거래대금 순
export function coinUniverse(tickers, { minQuoteVolumeUsdt = 0 } = {}) {
  const rows = [];
  for (const t of tickers || []) {
    const sym = String(t.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const base = sym.slice(0, -4);
    if (!base || STABLES.has(base) || LEVERAGED.test(base)) continue;
    const quoteVolume = num(t.quoteVolume);
    const last = num(t.lastPrice);
    if (!quoteVolume || !last) continue;
    rows.push({
      symbol: `${base}/USDT`,
      pair: sym, // 바이낸스·매매 프로그램 형식 (예: SOLUSDT)
      base,
      price: last,
      changePct: round(num(t.priceChangePercent), 2),
      quoteVolume,
      high: num(t.highPrice),
      low: num(t.lowPrice),
      trades: num(t.count),
    });
  }
  rows.sort((a, b) => b.quoteVolume - a.quoteVolume);
  return { all: rows, liquid: rows.filter((r) => r.quoteVolume >= minQuoteVolumeUsdt) };
}

export function breadth(rows, key = 'changePct') {
  const have = (rows || []).filter((r) => r[key] != null);
  if (!have.length) return null;
  return round((have.filter((r) => r[key] > 0).length / have.length) * 100, 1);
}

// 거래대금 상위 N 안에서 급등·급락 (작은 코인 펌핑은 거래대금 기준에서 걸러진다)
export function coinMovers(liquid, topN = 30, n = 10) {
  const pool = (liquid || []).slice(0, Math.max(topN, n));
  const byChange = [...pool].filter((r) => r.changePct != null).sort((a, b) => b.changePct - a.changePct);
  return { gainers: byChange.slice(0, n), losers: byChange.slice(-n).reverse() };
}

// 김치프리미엄 % = 업비트 BTC 원화 / (바이낸스 BTC USDT × 업비트 USDT 원화) - 1
export function kimchiPremium(upbitBtcKrw, binanceBtcUsdt, upbitUsdtKrw) {
  if (!upbitBtcKrw || !binanceBtcUsdt || !upbitUsdtKrw) return null;
  return round((upbitBtcKrw / (binanceBtcUsdt * upbitUsdtKrw) - 1) * 100, 2);
}

// 코인 후보: 거래대금 상위 안에서 오른 코인, 변화율·거래대금 순위로 점수
export function coinCandidates(liquid, topN = 30, n = 8) {
  const pool = (liquid || []).slice(0, topN);
  return pool
    .map((r, i) => ({ ...r, volumeRank: i + 1 }))
    .filter((r) => r.changePct != null && r.changePct > 0)
    .map((r) => ({ ...r, score: round(r.changePct * 2 + (topN - r.volumeRank) * 0.5, 1) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}

// ---------------------------------------------------------------- 주식

// 후보 = 하루 상승률 상위 ∩ 실시간 거래대금 상위 (돈이 몰리면서 오르는 종목). 유의사항 있으면 표시.
export function stockCandidates(rankings, warnings = {}, topN = 30, n = 10) {
  if (!rankings) return [];
  const amount = (rankings.amount || []).slice(0, topN * 2);
  const amountRank = new Map(amount.map((r, i) => [r.symbol, i + 1]));
  const out = [];
  for (const g of (rankings.gainers || []).slice(0, topN)) {
    const ar = amountRank.get(g.symbol);
    if (!ar) continue;
    const a = amount[ar - 1];
    out.push({
      symbol: g.symbol,
      name: g.name || a.name,
      market: g.market || a.market,
      price: a.price ?? g.price,
      changePct: a.changePct ?? g.changePct,
      tradingAmount: a.tradingAmount,
      amountRank: ar,
      gainRank: g.rank,
      warnings: warnings[g.symbol] || [],
      score: round((a.changePct ?? g.changePct ?? 0) + (topN * 2 - ar) * 0.4, 1),
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, n);
}

// 토스 스냅샷 → 분위기 재료
export function stockMoodInputs(snap) {
  const idx = (snap?.indices || []).map((i) => i.changePct).filter((x) => x != null);
  const indexChangePct = idx.length ? round(idx.reduce((s, x) => s + x, 0) / idx.length, 2) : null;
  let breadthPct = null;
  if (snap?.krx?.total) breadthPct = round((snap.krx.up / snap.krx.total) * 100, 1);
  else if (snap?.rankings?.amount?.length) breadthPct = breadth(snap.rankings.amount);
  let netBuyKrw = null;
  for (const days of Object.values(snap?.investors || {})) {
    const d = days?.[0];
    if (!d) continue;
    const v = (d.foreignerNet || 0) + (d.institutionNet || 0);
    netBuyKrw = (netBuyKrw || 0) + v;
  }
  return { indexChangePct, breadthPct, netBuyKrw };
}

// ---------------------------------------------------------------- 시간표 (한국 시간)

const KST = 9 * 3600_000;
const STOCK_SLOTS = [
  [8, 30],
  [9, 10],
  [10, 10],
  [11, 10],
  [12, 10],
  [13, 10],
  [14, 10],
  [15, 10],
  [16, 0],
];

// 다음 실행 시각 (ms). coin = 매시 5분, stock = 평일 STOCK_SLOTS (휴장일은 실행해서 장 운영일이 아니면 가볍게 끝낸다)
export function nextRunAt(kind, nowMs = Date.now()) {
  const k = new Date(nowMs + KST);
  if (kind === 'coin') {
    const t = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), k.getUTCHours(), 5) - KST;
    return t > nowMs ? t : t + 3600_000;
  }
  for (let add = 0; add < 8; add += 1) {
    const day = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + add));
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    for (const [h, m] of STOCK_SLOTS) {
      const t = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m) - KST;
      if (t > nowMs) return t;
    }
  }
  return nowMs + 3600_000;
}

// ---------------------------------------------------------------- 글 정리

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&[a-z]+;|&#39;/gi, (e) => ENTITIES[e.toLowerCase()] ?? e);
}

export function stripTags(s) {
  return decodeEntities(
    String(s || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

// 기사 HTML → 본문 글 (네이버 뉴스 본문 영역을 먼저 찾고, 없으면 <article>, 없으면 <p> 들)
export function extractArticleText(html, maxChars = 1500) {
  const src = String(html || '');
  const pick = [
    /<article[^>]*id=["']dic_area["'][^>]*>([\s\S]*?)<\/article>/i,
    /<div[^>]*id=["']dic_area["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i,
    /<div[^>]*id=["']newsct_article["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i,
    /<div[^>]*id=["']articleBodyContents["'][^>]*>([\s\S]*?)<\/div>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
  ];
  let text = '';
  for (const re of pick) {
    const m = src.match(re);
    if (m) {
      text = stripTags(m[1]);
      if (text.length > 120) break;
    }
  }
  if (text.length <= 120) {
    const ps = [...src.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripTags(m[1])).filter((t) => t.length > 30);
    text = ps.join('\n');
  }
  return text.replace(/\n{2,}/g, '\n').slice(0, maxChars);
}

// RSS → [{title, link, pubAt}]
export function parseRss(xml, limit = 20) {
  const items = [];
  for (const m of String(xml || '').matchAll(/<item\b[\s\S]*?<\/item>/gi)) {
    const block = m[0];
    const get = (tag) => {
      const r = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
      return r ? stripTags(r[1]) : '';
    };
    const title = get('title');
    const link = get('link') || (block.match(/<link[^>]*href=["']([^"']+)/i) || [])[1] || '';
    const pub = Date.parse(get('pubDate'));
    if (title) items.push({ title: title.slice(0, 200), link, pubAt: Number.isFinite(pub) ? pub : null });
    if (items.length >= limit) break;
  }
  return items;
}

// 네이버 뉴스 검색 결과 정리 (공식 API 와 k-skill 프록시 둘 다)
export function normalizeNews(items, query) {
  return (items || []).map((it) => {
    const pub = Date.parse(it.pubDate || it.pub_date || it.pub_date_iso || '');
    return {
      query,
      title: stripTags(it.title).slice(0, 200),
      desc: stripTags(it.description).slice(0, 300),
      link: it.link || '',
      originalLink: it.originallink || it.original_link || '',
      pubAt: Number.isFinite(pub) ? pub : null,
    };
  });
}

// 같은 기사(같은 링크·같은 제목) 합치기
export function dedupeNews(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const key = (it.originalLink || it.link || '') + '|' + it.title.replace(/\s+/g, '').slice(0, 40);
    const t = it.title.replace(/\s+/g, '').slice(0, 40);
    if (seen.has(key) || seen.has(t)) continue;
    seen.add(key);
    seen.add(t);
    out.push(it);
  }
  return out;
}

export { round, num };
