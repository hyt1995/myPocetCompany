// 오늘 많이 오른 코인과 이유 (숫자로 가른 것). 순수 로직. 실행은 worker/src/movers-cli.js (1시간마다).
// '오늘' = 업비트 일봉과 같은 한국 시간 09:00 부터. 여기서는 확인된 숫자만 말하고, 원인 추측은 하지 않는다 (웹에서 찾는 것은 server/why.js).

import { usesSurge } from './rules.mjs';

const H = 3600e3; const DAY = 24 * H; const Q = 15 * 60e3;
export const TICKER_URL = 'https://api.upbit.com/v1/ticker/all?quote_currencies=KRW';
export const MIN_RISE_PCT = 5;
export const MIN_VALUE_KRW = 1e9; // 24시간 거래대금 10억 원 아래는 뺀다 (작은 돈에도 튀는 코인)
export const MAX_MOVERS = 8;
const CAUTION = {
  PRICE_FLUCTUATIONS: '가격이 급하게 움직임', TRADING_VOLUME_SOARING: '거래량 급증', DEPOSIT_AMOUNT_SOARING: '입금량 급증',
  GLOBAL_PRICE_DIFFERENCES: '해외와 가격 차이 큼', CONCENTRATION_OF_SMALL_ACCOUNTS: '소수 계정에 거래 몰림',
};
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };

export function pickMovers(tickers, markets) {
  const info = new Map((markets || []).map((m) => [m.market, m]));
  const rows = (Array.isArray(tickers) ? tickers : []).filter((t) => /^KRW-/.test(t?.market) && Number.isFinite(t.signed_change_rate) && t.trade_price > 0)
    .map((t) => {
      const m = info.get(t.market) || {};
      return {
        coin: t.market.slice(4), name: String(m.korean_name || t.market.slice(4)), english: String(m.english_name || ''),
        pct: t.signed_change_rate * 100, price: t.trade_price, high: t.high_price || null, value: t.acc_trade_price_24h || 0,
        caution: Object.entries(m.market_event?.caution || {}).filter(([, v]) => v === true).map(([k]) => CAUTION[k] || k), warning: m.market_event?.warning === true,
      };
    });
  if (!rows.length) throw new Error('업비트 현재가 형식이 달라요');
  return {
    total: rows.length, up: rows.filter((r) => r.pct > 0).length, median: r2(median(rows.map((r) => r.pct))), btc: r2(rows.find((r) => r.coin === 'BTC')?.pct),
    movers: rows.filter((r) => r.pct >= MIN_RISE_PCT && r.value >= MIN_VALUE_KRW && !['USDT', 'USDC'].includes(r.coin)).sort((a, b) => b.pct - a.pct).slice(0, MAX_MOVERS),
  };
}

// 제목에 그 코인이 나오나. 흔한 영어 단어와 겹치는 짧은 이름은 대문자 기호나 두 글자 넘는 정식 이름으로만
export function mentions(title, { coin, english }) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (coin.length >= 3 && new RegExp(`(?<![A-Za-z0-9])${esc(coin)}(?![A-Za-z0-9])`).test(title)) return true;
  return english.length >= 4 && new RegExp(`(?<![A-Za-z0-9])${esc(english)}(?![A-Za-z0-9])`, english.includes(' ') ? 'i' : '').test(title);
}

// candles: 업비트 15분봉 (3일치), world: 바이낸스 15분봉 [{ time, open, close, qv, tbq }] 또는 null
export function explain(m, { candles, world, market, articles = [], now, since }) {
  const day0 = Math.floor(now / DAY) * DAY;
  const today = candles.filter((c) => c.time >= day0);
  const out = { coin: m.coin, name: m.name, english: m.english, pct: r2(m.pct), price: m.price, value: Math.round(m.value), caution: m.caution, warning: m.warning };
  out.fromHigh = m.high ? r2((m.price / m.high - 1) * 100) : null;
  // 가장 많이 오른 1시간
  let best = null;
  for (let i = 0; i < today.length; i += 1) { // 같은 폭이면 늦게 시작한 쪽 = 실제로 오르기 시작한 때
    const w = today.slice(i, i + 4);
    const g = (w.at(-1).close / w[0].open - 1) * 100;
    if (!best || g >= best.g) best = { g, from: w[0].time, to: w.at(-1).time + Q, w };
  }
  if (best && best.g > 0) {
    const value = (cs) => cs.reduce((s, c) => s + c.volume * c.close, 0);
    const before = candles.filter((c) => c.time < best.from && c.time >= best.from - DAY);
    const usual = before.length >= 48 ? value(before) / (before.length / 4) : null; // 앞 하루의 1시간 평균
    out.surge = { at: best.from, pct: r2(best.g), volX: usual ? r2(value(best.w) / (best.w.length / 4) / usual) : null };
  }
  const wd = (world || []).filter((c) => c.time >= day0);
  if (wd.length) {
    out.worldPct = r2((wd.at(-1).close / wd[0].open - 1) * 100);
    const sw = best ? wd.filter((c) => c.time >= best.from && c.time < best.to) : [];
    const qv = sw.reduce((s, c) => s + c.qv, 0);
    out.buyShare = qv > 0 ? r2((sw.reduce((s, c) => s + c.tbq, 0) / qv) * 100) : null;
  } else out.worldPct = null;
  out.newListing = candles.length > 0 && candles[0].time - since > DAY; // 3일치를 달라고 했는데 하루 넘게 비어 있음
  out.articles = articles.filter((a) => a.published >= now - 2 * DAY && mentions(a.title, m)).slice(-5).reverse().map((a) => ({ title: a.title, url: a.url, source: a.source, published: a.published }));

  const why = [];
  if (out.newListing) why.push(['new', '최근 며칠 안에 업비트에 새로 상장된 코인']);
  if (out.articles.length) why.push(['news', `최근 이틀 외국 기사 ${out.articles.length}개에 나옴`]);
  if (market.median != null && market.median >= out.pct * 0.5) why.push(['market', `시장 전체가 오르는 날 (가운데 코인 ${market.median > 0 ? '+' : ''}${market.median}%)`]);
  if (out.worldPct != null && out.worldPct >= out.pct * 0.7) why.push(['world', `세계에서 같이 오름 (바이낸스 +${out.worldPct}%)`]);
  else if (out.worldPct != null && out.worldPct < out.pct * 0.4) why.push(['korea', `국내에서만 크게 오름 (바이낸스 ${out.worldPct > 0 ? '+' : ''}${out.worldPct}%) — 금방 꺼지기 쉬움`]);
  if (out.surge?.volX >= 3) why.push(['volume', `가장 많이 오른 1시간에 거래대금이 평소의 ${Math.round(out.surge.volX)}배`]);
  if (out.buyShare >= 55) why.push(['buyers', `그때 바로 사는 주문이 더 많음 (${Math.round(out.buyShare)}%)`]);
  if (out.surge && out.surge.pct >= out.pct * 0.6) why.push(['burst', `오른 폭 대부분이 1시간 안에 나옴 (+${out.surge.pct}%)`]);
  out.why = why.map(([kind, text]) => ({ kind, text }));
  out.known = why.some(([k]) => ['new', 'news', 'market'].includes(k)); // 원인 후보가 있나 (나머지는 '어떻게' 올랐나)
  return out;
}

// 우리 모의 전략이 이 코인을 오늘 잡았나
export function caughtBy(coin, members, paper, now, surges = []) {
  const day0 = Math.floor(now / DAY) * DAY;
  const surged = surges.some((s) => s.coin === coin && s.at >= day0);
  const watching = (members || []).some((m) => m.active && ((m.rules?.coins || []).includes(coin) || (surged && usesSurge(m.rules))));
  const names = (paper?.members || []).filter((m) => (m.open || []).some((o) => o.coin === `KRW-${coin}`) || (m.recent || []).some((t) => t.coin === `KRW-${coin}` && t.exitAt >= day0)).map((m) => m.name);
  return { watching, names };
}
