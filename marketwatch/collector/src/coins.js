// 코인 자료 (키 없는 공개 API). 1시간마다.

import { coinCandidates, coinMood, coinMovers, coinUniverse, breadth, kimchiPremium, parseRss, round } from '../../compute.mjs';
import { attempt, getJson, getText } from './http.js';

const RSS = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
];

async function upbitKrw() {
  const markets = (await getJson('https://api.upbit.com/v1/market/all?isDetails=false'))
    .map((m) => m.market)
    .filter((m) => m.startsWith('KRW-'));
  const rows = [];
  for (let i = 0; i < markets.length; i += 100) {
    const part = await getJson(`https://api.upbit.com/v1/ticker?markets=${markets.slice(i, i + 100).join(',')}`);
    rows.push(...part);
  }
  return rows
    .map((t) => ({
      market: t.market,
      base: t.market.slice(4),
      price: t.trade_price,
      changePct: round((t.signed_change_rate || 0) * 100, 2),
      volumeKrw: t.acc_trade_price_24h,
    }))
    .sort((a, b) => (b.volumeKrw || 0) - (a.volumeKrw || 0));
}

export async function collectCoin(settings) {
  const s = settings.coin;
  const errors = [];
  const [tickers, upbit, fng, global, ...feeds] = await Promise.all([
    attempt('binance', () => getJson('https://api.binance.com/api/v3/ticker/24hr'), errors),
    attempt('upbit', upbitKrw, errors),
    attempt('fearGreed', () => getJson('https://api.alternative.me/fng/?limit=2'), errors),
    attempt('coingecko', () => getJson('https://api.coingecko.com/api/v3/global'), errors),
    ...RSS.map((f) => attempt(`rss:${f.source}`, async () => parseRss(await getText(f.url), 15).map((it) => ({ ...it, source: f.source })), errors)),
  ]);

  const uni = coinUniverse(tickers || [], { minQuoteVolumeUsdt: s.minQuoteVolumeUsdt });
  const top = uni.liquid.slice(0, s.topN);
  const btc = uni.all.find((r) => r.base === 'BTC') || null;
  const fg = fng?.data?.[0] ? { value: Number(fng.data[0].value), label: fng.data[0].value_classification, prev: fng.data[1] ? Number(fng.data[1].value) : null } : null;
  const g = global?.data || null;
  const upBtc = upbit?.find((r) => r.base === 'BTC');
  const upUsdt = upbit?.find((r) => r.base === 'USDT');

  const moodInputs = {
    fearGreed: fg?.value ?? null,
    btcChangePct: btc?.changePct ?? null,
    breadthPct: breadth(top),
    mcapChangePct: g ? round(g.market_cap_change_percentage_24h_usd, 2) : null,
  };

  return {
    kind: 'coin',
    mood: coinMood(moodInputs),
    moodInputs,
    btc: btc ? { price: btc.price, changePct: btc.changePct } : null,
    fearGreed: fg,
    btcDominance: g ? round(g.market_cap_percentage?.btc, 2) : null,
    kimchiPremiumPct: kimchiPremium(upBtc?.price, btc?.price, upUsdt?.price),
    usdtKrw: upUsdt?.price ?? null,
    top: top.map(({ symbol, pair, base, price, changePct, quoteVolume }) => ({ symbol, pair, base, price, changePct, quoteVolume })),
    movers: coinMovers(uni.liquid, s.topN, 8),
    candidates: coinCandidates(uni.liquid, s.topN, 8),
    upbitTop: (upbit || []).slice(0, 15),
    rss: feeds.flat().filter(Boolean).slice(0, 25),
    errors,
  };
}
