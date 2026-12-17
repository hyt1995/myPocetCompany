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
// indexChangePct = 코스피·코스닥 평균, netBuyKrw = 두 시장 외국인+기관 순매수 합 (1,000억 = +10점)
export function stockMood({ indexChangePct, breadthPct, netBuyKrw }) {
  return blend([
    { key: 'index', label: '지수 변화', weight: 35, value: indexChangePct, score: indexChangePct == null ? null : clamp(50 + indexChangePct * 12) },
    { key: 'breadth', label: '오른 종목 비율', weight: 35, value: breadthPct, score: breadthPct == null ? null : clamp(breadthPct) },
    { key: 'flow', label: '외국인+기관 순매수', weight: 30, value: netBuyKrw, score: netBuyKrw == null ? null : clamp(50 + (netBuyKrw / 1e11) * 10) },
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

// 장중 빠른 갱신 (AI 없음): 09:00 기준 everyMin 분마다 09:10~15:20, 전체 갱신 슬롯과 겹치면 전체 갱신이 한다.
const FAST_FIRST = 9 * 60 + 10;
const FAST_LAST = 15 * 60 + 20;
const FULL_MINUTES = new Set(STOCK_SLOTS.map(([h, m]) => h * 60 + m));

export function fastSlotsOfDay(everyMin) {
  const every = Math.round(Number(everyMin) || 0);
  if (every < 5) return [];
  const out = [];
  for (let m = 9 * 60 + every; m <= FAST_LAST; m += every) if (m >= FAST_FIRST && !FULL_MINUTES.has(m)) out.push(m);
  return out;
}

// 다음 주식 실행: { at, mode: 'full' | 'fast' }. everyMin 0 이면 전체 갱신만 (예전과 같음)
export function nextStockRun(nowMs = Date.now(), everyMin = 0) {
  const full = nextRunAt('stock', nowMs);
  const slots = fastSlotsOfDay(everyMin);
  if (!slots.length) return { at: full, mode: 'full' };
  const k = new Date(nowMs + KST);
  for (let add = 0; add < 8; add += 1) {
    const day = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + add));
    const wd = day.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    for (const m of slots) {
      const t = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, m) - KST;
      if (t > nowMs) return t < full ? { at: t, mode: 'fast' } : { at: full, mode: 'full' };
    }
  }
  return { at: full, mode: 'full' };
}

// 후보가 오늘 처음 후보가 된 시각 (수집기 메모리, 날이 바뀌면 새로). 단계 E '뉴스 → 종목' 과 stocklab Q2 비교 재료.
// 장중(09:00~15:30, 장 운영일)에만 센다. 장 전 08:30 후보는 어제 순위라 firstSeenAt 이 null.
export function markFirstSeen(book, candidates, nowMs = Date.now(), openDay = true) {
  const k = new Date(nowMs + KST);
  const date = k.toISOString().slice(0, 10);
  const minutes = k.getUTCHours() * 60 + k.getUTCMinutes();
  const seen = book?.date === date ? { ...book.seen } : {};
  if (!openDay || minutes < 9 * 60 || minutes > 15 * 60 + 30) {
    return { book: { date, seen }, candidates: (candidates || []).map((c) => ({ ...c, firstSeenAt: seen[c.symbol] || null })) };
  }
  const out = (candidates || []).map((c) => {
    if (!seen[c.symbol]) seen[c.symbol] = nowMs;
    return { ...c, firstSeenAt: seen[c.symbol] };
  });
  return { book: { date, seen }, candidates: out };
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

// 여는 태그(openRe 가 찾은 곳)부터 짝이 맞는 닫는 태그까지의 안쪽 HTML (div 안에 div 가 있어도 끝까지)
export function innerOfTag(src, openRe) {
  const m = openRe.exec(src);
  if (!m) return null;
  const tag = (m[0].match(/^<([a-z0-9]+)/i) || [])[1]?.toLowerCase();
  if (!tag) return null;
  const start = m.index + m[0].length;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 1;
  let t;
  while ((t = re.exec(src))) {
    depth += t[1] ? -1 : 1;
    if (depth === 0) return src.slice(start, t.index);
  }
  return src.slice(start);
}

// 본문 영역 후보 (네이버 뉴스 → 많이 쓰는 언론사 CMS → <article>). 위에서부터 120자 넘는 첫 영역.
const BODY_AREAS = [
  /<(?:article|div)[^>]*\bid=["']dic_area["'][^>]*>/i, // 네이버 뉴스
  /<div[^>]*\bid=["']newsct_article["'][^>]*>/i,
  /<div[^>]*\bid=["']newsEndContents["'][^>]*>/i, // 네이버 스포츠·연예
  /<div[^>]*\bid=["']articleBodyContents["'][^>]*>/i,
  /<[a-z]+[^>]*\bitemprop=["']articleBody["'][^>]*>/i, // 표준 표시 (많은 언론사)
  /<div[^>]*\bid=["']article-view-content-div["'][^>]*>/i, // 엔디소프트 CMS (지역·전문지 다수)
  /<div[^>]*\bid=["'](?:articleBody|article_body|articeBody|newsView|news_body_area|textBody|articleText|CmAdContent)["'][^>]*>/i,
  /<div[^>]*\bclass=["'][^"']*\b(?:article_body|article-body|articleBody|art_body|news_body|news_text|view_con|article_txt|story-news|article_view|news_cnt_detail_wrap|text_area)\b[^"']*["'][^>]*>/i,
  /<article[^>]*>/i,
];

// 기사 HTML → 본문 글 (위 영역 → 없으면 <p> 들)
export function extractArticleText(html, maxChars = 1500) {
  const src = String(html || '').replace(/<(figcaption|figure|aside|nav|header|footer|button|select)\b[\s\S]*?<\/\1>/gi, ' ');
  let text = '';
  for (const re of BODY_AREAS) {
    const inner = innerOfTag(src, new RegExp(re.source, re.flags));
    if (inner == null) continue;
    text = stripTags(inner);
    if (text.length > 120) break;
  }
  if (text.length <= 120) {
    const ps = [...src.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripTags(m[1])).filter((t) => t.length > 30);
    if (ps.join('\n').length > text.length) text = ps.join('\n');
  }
  return text.replace(/\n{2,}/g, '\n').slice(0, maxChars);
}

// 언론사 주소 → 호스트 (www. 뺌). 본문 읽기 성공·실패를 언론사별로 센다.
export function newsHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

// 글자 인코딩: 응답 머리(content-type) → 문서 앞쪽 <meta charset> → utf-8. 국내 언론사는 EUC-KR 이 아직 많다.
export function charsetOf(contentType, headAscii = '') {
  const pick = (s) => (String(s || '').match(/charset\s*=\s*["']?([a-z0-9_\-]+)/i) || [])[1];
  const raw = (pick(contentType) || pick(headAscii) || 'utf-8').toLowerCase();
  if (['euc-kr', 'euc_kr', 'euckr', 'ks_c_5601-1987', 'ksc5601', 'cp949', 'ms949', 'x-windows-949', 'uhc'].includes(raw)) return 'euc-kr';
  return raw === 'utf8' ? 'utf-8' : raw;
}

// 바이트 → 글 (모르는 인코딩이면 utf-8)
export function decodeHtml(bytes, contentType = '') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  let head = '';
  for (let i = 0; i < Math.min(u8.length, 4096); i += 1) head += u8[i] < 128 ? String.fromCharCode(u8[i]) : ' ';
  const cs = charsetOf(contentType, head);
  try {
    return new TextDecoder(cs).decode(u8);
  } catch {
    return new TextDecoder('utf-8').decode(u8);
  }
}

// 언론사별 본문 읽기 기록에 한 번 더하기 (reason: 'ok' | 'http 403' | 'timeout' | 'short' | 'error')
export function tallyBody(stats, host, reason, nowMs = Date.now()) {
  const date = new Date(nowMs + KST).toISOString().slice(0, 10);
  const s = stats?.date === date ? stats : { date, tried: 0, ok: 0, hosts: {} };
  const h = s.hosts[host || '?'] || { tried: 0, ok: 0, reasons: {} };
  h.tried += 1;
  s.tried += 1;
  if (reason === 'ok') {
    h.ok += 1;
    s.ok += 1;
  } else h.reasons[reason] = (h.reasons[reason] || 0) + 1;
  s.hosts[host || '?'] = h;
  return s;
}

// 화면·디지스트용 요약: 실패 많은 언론사 순 (상위 n)
export function bodyStatsSummary(stats, n = 12) {
  if (!stats) return null;
  const hosts = Object.entries(stats.hosts || {})
    .map(([host, h]) => ({ host, tried: h.tried, ok: h.ok, fail: h.tried - h.ok, reasons: h.reasons }))
    .sort((a, b) => b.fail - a.fail || b.tried - a.tried)
    .slice(0, n);
  return { date: stats.date, tried: stats.tried, ok: stats.ok, hosts };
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
