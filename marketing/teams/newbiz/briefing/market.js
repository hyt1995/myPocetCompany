// 시장 숫자 계산 (외부 의존 없음 → marketing/test 에서 테스트).
// 숫자는 이 프로그램이 공개 데이터에서 계산한다. AI 는 숫자를 만들지 않고 해석만 한다.

const DAY_MS = 86_400_000;

export const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const pct = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? round(((a - b) / b) * 100, 2) : null);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

// series: [{ date:'YYYY-MM-DD', close, high?, low? }] (순서 무관)
// 기간 [from, to] 의 주간 종가·등락·고점·저점과, 4주 전 대비 등락.
export function periodStats(series, { from, to }) {
  const s = [...(series || [])].filter((p) => Number.isFinite(p.close)).sort((a, b) => a.date.localeCompare(b.date));
  const inRange = s.filter((p) => p.date >= from && p.date <= to);
  const before = s.filter((p) => p.date < from);
  const monthBase = s.filter((p) => p.date <= addDays(to, -28));
  if (!inRange.length) return null;
  const last = inRange[inRange.length - 1];
  const prev = before[before.length - 1];
  const highs = inRange.map((p) => (Number.isFinite(p.high) ? p.high : p.close));
  const lows = inRange.map((p) => (Number.isFinite(p.low) ? p.low : p.close));
  return {
    asOf: last.date,
    close: last.close,
    prevClose: prev ? prev.close : null,
    changePct: prev ? pct(last.close, prev.close) : null,
    high: Math.max(...highs),
    low: Math.min(...lows),
    monthChangePct: monthBase.length ? pct(last.close, monthBase[monthBase.length - 1].close) : null,
  };
}

// Frankfurter (유럽중앙은행 기준환율) 기간 응답 → 원화 기준 환율 시계열
// { base:'USD', rates: { '2026-11-02': { KRW, JPY, CNY, THB } } }
export const FX_PAIRS = [
  { id: 'usdkrw', label: '원/달러', calc: (r) => r.KRW },
  { id: 'jpykrw', label: '원/100엔', calc: (r) => (r.KRW && r.JPY ? (r.KRW / r.JPY) * 100 : null) },
  { id: 'cnykrw', label: '원/위안', calc: (r) => (r.KRW && r.CNY ? r.KRW / r.CNY : null) },
  { id: 'thbkrw', label: '원/바트', calc: (r) => (r.KRW && r.THB ? r.KRW / r.THB : null) },
];

export function fxSeries(json) {
  const out = Object.fromEntries(FX_PAIRS.map((p) => [p.id, []]));
  for (const [date, r] of Object.entries(json?.rates || {})) {
    for (const p of FX_PAIRS) {
      const v = p.calc(r || {});
      if (Number.isFinite(v)) out[p.id].push({ date, close: round(v, 2) });
    }
  }
  return out;
}

// 업비트 일봉 (최신이 앞) → 시계열. 업비트 일봉은 한국 시간 09:00 에 시작한다.
export function upbitSeries(candles) {
  return (Array.isArray(candles) ? candles : [])
    .map((c) => ({
      date: String(c.candle_date_time_kst || '').slice(0, 10),
      close: c.trade_price,
      high: c.high_price,
      low: c.low_price,
    }))
    .filter((p) => p.date && Number.isFinite(p.close));
}

// 코인게코 market_chart { prices: [[ms, price]] } → 한국 날짜별 마지막 값
export function geckoSeries(json) {
  const byDate = new Map();
  for (const [ms, price] of json?.prices || []) {
    if (!Number.isFinite(ms) || !Number.isFinite(price)) continue;
    byDate.set(new Date(ms + 9 * 3600_000).toISOString().slice(0, 10), price);
  }
  return [...byDate.entries()].map(([date, close]) => ({ date, close: round(close, 2) }));
}

// 김치 프리미엄(%) = 업비트 원화 가격 ÷ (해외 달러 가격 × 원/달러) − 1
export function kimchiPremium(krwPrice, usdPrice, usdkrw) {
  if (![krwPrice, usdPrice, usdkrw].every((v) => Number.isFinite(v) && v > 0)) return null;
  return round((krwPrice / (usdPrice * usdkrw) - 1) * 100, 2);
}

// ── 구글 트렌드 (한국 급상승 검색어 RSS) ─────────────────────

const decode = (s) =>
  String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};

// '200+', '5,000+', '2K+', '1만+', '2천+' → 숫자
export function parseTraffic(label) {
  const s = String(label || '').replace(/[,+\s]/g, '');
  const m = s.match(/^([\d.]+)(k|m|천|만)?$/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const mult = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, 천: 1e3, 만: 1e4 }[m[2]] || 1;
  return Math.round(n * mult);
}

export function parseTrendsRss(xml) {
  const items = [];
  for (const block of String(xml || '').match(/<item>[\s\S]*?<\/item>/g) || []) {
    const title = tag(block, 'title');
    if (!title) continue;
    const trafficLabel = tag(block, 'ht:approx_traffic');
    const news = (block.match(/<ht:news_item>[\s\S]*?<\/ht:news_item>/g) || [])
      .map((n) => ({
        title: tag(n, 'ht:news_item_title'),
        url: tag(n, 'ht:news_item_url'),
        source: tag(n, 'ht:news_item_source'),
      }))
      .filter((n) => /^https?:\/\//.test(n.url))
      .slice(0, 3);
    items.push({ title, trafficLabel, traffic: parseTraffic(trafficLabel), pubDate: tag(block, 'pubDate'), news });
  }
  return items;
}

export function trendKey(title) {
  const s = String(title || '').toLowerCase().replace(/\s+/g, '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `k${h.toString(16)}`;
}

// 하루 문서(items 맵)에 스냅샷 하나를 합친다. 같은 검색어는 검색량 최댓값·등장 횟수·기사를 모은다.
export function mergeTrendSnapshot(dayItems = {}, items = [], at = Date.now()) {
  const out = { ...dayItems };
  for (const it of items) {
    const key = trendKey(it.title);
    const prev = out[key];
    const news = [...(prev?.news || [])];
    for (const n of it.news || []) if (!news.some((x) => x.url === n.url) && news.length < 3) news.push(n);
    out[key] = {
      title: prev?.title || it.title,
      traffic: Math.max(prev?.traffic || 0, it.traffic || 0),
      trafficLabel: ((it.traffic || 0) >= (prev?.traffic || 0) ? it.trafficLabel : prev.trafficLabel) || '',
      count: (prev?.count || 0) + 1,
      firstSeen: prev?.firstSeen || at,
      lastSeen: at,
      news,
    };
  }
  return out;
}

// 여러 날 문서 → 주간 TOP N. 검색량 최댓값 → 등장한 날 수 → 등장 횟수 순.
export function weeklyTopTrends(dayDocs = [], n = 20) {
  const merged = new Map();
  for (const day of dayDocs) {
    for (const [key, it] of Object.entries(day?.items || {})) {
      const prev = merged.get(key);
      const news = [...(prev?.news || [])];
      for (const x of it.news || []) if (!news.some((y) => y.url === x.url) && news.length < 3) news.push(x);
      merged.set(key, {
        title: prev?.title || it.title,
        traffic: Math.max(prev?.traffic || 0, it.traffic || 0),
        trafficLabel: ((it.traffic || 0) >= (prev?.traffic || 0) ? it.trafficLabel : prev.trafficLabel) || '',
        days: (prev?.days || 0) + 1,
        count: (prev?.count || 0) + (it.count || 1),
        news,
      });
    }
  }
  return [...merged.values()]
    .sort((a, b) => b.traffic - a.traffic || b.days - a.days || b.count - a.count)
    .slice(0, n)
    .map((it, i) => ({ rank: i + 1, ...it }));
}
