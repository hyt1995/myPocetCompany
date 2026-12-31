// 외국 뉴스: 호재에 사고 악재에 판다 (외부 연결 없음)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulate } from '../backtest.mjs';
import { addFeatures } from '../features.mjs';
import { addNews, classifyTitle, feedDue, ignoredWhy, refusedWaitMin } from '../news.mjs';
import { PRESETS, missingMembers, presetUpgrades } from '../presets.mjs';
import { strategyView } from '../protocol.mjs';
import { hasBacktest, validateRules } from '../rules.mjs';

const M = 60e3;
const T0 = Date.UTC(2026, 11, 1);
const kind = (t) => { const c = classifyTitle(t); return c ? `${c.coins.join(',')}:${c.good ? '호재' : c.weak ? '약한악재' : '악재'}` : '무시'; };

test('제목 분류', () => {
  for (const [title, want] of [
    ['SEC approves spot Solana ETF', 'SOL:호재'],
    ['Judge dismisses lawsuit against Ripple', 'XRP:호재'],
    ['SEC drops lawsuit against Ripple', 'XRP:호재'],
    ['SEC sues Ripple over XRP sales', 'XRP:악재'],
    ['Solana network suffers outage', 'SOL:악재'],
    ['SEC delays decision on Dogecoin ETF', 'DOGE:악재'],
    ['Bitcoin plunges below $60,000', 'BTC:악재'],
    ['Bitcoin slips to $80,000', 'BTC:약한악재'],
    ['Could Bitcoin crash to $40K?', 'BTC:약한악재'],
    ['Analyst warns Ethereum may plunge', 'ETH:약한악재'],
    ['Bybit hacked for $1.4 billion', 'ALL:악재'],
    ['Upbit halts Solana withdrawals after hack', 'ALL:악재'],
    ['Binance resumes withdrawals', '무시'],
    ['China bans crypto trading', 'ALL:악재'],
    ['China lifts ban on crypto trading', '무시'],
    ['Crypto market crash wipes out $500B', 'ALL:악재'],
    ['Crypto user loses $2M in phishing scam', '무시'],
    ['Coinbase launches new wallet', '무시'],
    ['Bitcoin surges past $100,000', '무시'],
    // 아래는 2026년 9~12월 실제 제목
    ['Wall Street giant Fidelity files for NEAR and Hyperliquid ETFs', 'NEAR:호재'],
    ["Bitcoin ETFs shed $716 million as volume spikes amid 'largest capitulation day ever'", 'BTC:악재'],
    ['Twenty One Capital leapfrogs Metaplanet as second-largest bitcoin treasury as BTC sinks to $48,000', 'BTC:악재'],
    ['XRP spot ETFs near record monthly outflows at $31.12 million, CoinDesk reports', 'XRP:악재'],
    ["Ripple CEO says firm 'moving faster' to make XRP 'quantum-safe' as crypto scrambles to upgrade security", '무시'],
    ['CryptoQuant says bitcoin price could fall toward $50,000 if demand stays weak', 'BTC:약한악재'],
    ['Crypto.com will delist Wrapped Bitcoin (WBTC) at 10 p.m. ET on December 17', '무시'],
    ['Whitehats move 52 bitcoin from the Coldcard hack to a recovery trust', 'BTC:약한악재'],
    ['European central banks push to expand stablecoin yield ban to crypto lending and staking', '무시'],
    ['Bitcoin ETFs draw $282M on Christmas Eve, reversing weekly outflows', 'BTC:호재'],
    ["Tom Lee's Bitmine Hits 5% of Ethereum Supply With Latest ETH Purchase", 'ETH:호재'],
    ['The Year in Bitcoin 2026: War and Cryptography Threats Scare Investors', '무시'],
    ['Binance hack accounted for 65% of crypto theft losses this year', '무시'],
  ]) assert.equal(kind(title), want, title);
});

test('약한 악재는 기록에 표시된다', () => {
  const it = (title, i) => ({ title, url: `https://x/${i}`, published: T0, source: 's' });
  const r = addNews({}, [it('Bitcoin slips to $80,000', 1), it('Bybit hacked for $1.4 billion', 2)], T0 + M);
  assert.deepEqual(r.fresh.map((s) => [s.coin, s.good, Boolean(s.weak)]), [['BTC', false, true], ['ALL', false, false]]);
});

const candles = Array.from({ length: 60 }, (_, i) => ({ time: T0 + i * 5 * M, open: 100, high: 100.1, low: 99.9, close: 100, volume: 1 }));
const rules = (id) => PRESETS.find((p) => p.id === id).rules;
const run = (id, news) => simulate(rules(id), addFeatures(candles, '5m', { news }));

test('호재에 사고, 악재를 본 봉이 끝나면 바로 판다. 비교용은 안 판다', () => {
  const news = [{ at: T0 + 52 * M, good: true }, { at: T0 + 121 * M, good: false }];
  const { trades, open } = run('coin_news_fast_5m', news);
  assert.equal(open, null);
  assert.deepEqual(trades.map((t) => [(t.entryAt - T0) / M, (t.exitAt - T0) / M, t.reason]), [[55, 125, '악재 기사']]);
  const keep = { ...rules('coin_news_fast_5m'), exit: { ...rules('coin_news_keep_5m').exit } };
  assert.ok(simulate(keep, addFeatures(candles, '5m', { news })).open);
});

test('약한 악재: 들고 있는 것은 안 팔고, 새로 사지는 않는다. 진짜 악재 뒤 1시간은 호재가 와도 안 산다', () => {
  assert.ok(run('coin_news_fast_5m', [{ at: T0 + 52 * M, good: true }, { at: T0 + 121 * M, good: false, weak: true }]).open);
  const none = run('coin_news_fast_5m', [{ at: T0 + 51 * M, good: true }, { at: T0 + 52 * M, good: false, weak: true }]);
  assert.equal(none.trades.length + (none.open ? 1 : 0), 0);
  const soon = run('coin_news_fast_5m', [{ at: T0 + 20 * M, good: false }, { at: T0 + 52 * M, good: true }]);
  assert.equal(soon.trades.length + (soon.open ? 1 : 0), 0);
});

test('규칙 검사: 악재 매도는 봉 길이 이상, 호재로 팔기는 안 됨, 추세 전략에 악재 매도만 더하면 과거 시험은 그대로', () => {
  const macd = rules('coin_macd_trend_4h');
  const add = (c, logic = 'any') => ({ ...macd, exit: { ...macd.exit, logic, conditions: [...macd.exit.conditions, c] } });
  assert.equal(validateRules(add({ indicator: 'news_bad_min', op: '<=', value: 15 })).ok, false);
  const good = add({ indicator: 'news_bad_min', op: '<=', value: 240 });
  assert.equal(validateRules(good).ok, true);
  assert.equal(hasBacktest(good), true);
  assert.equal(hasBacktest(add({ indicator: 'news_bad_min', op: '<=', value: 240 }, 'all')), false);
  assert.equal(validateRules(add({ indicator: 'news_good_min', op: '<=', value: 240 })).ok, false);
  assert.equal(hasBacktest(rules('coin_news_vol_5m')), false);
});

test('이미 있는 뉴스 직원만 새 버전으로, 사장님이 고친 것은 그대로', () => {
  const now = missingMembers([], 0);
  assert.deepEqual(presetUpgrades(now), []);
  const old = now.map((m) => (m.id.startsWith('coin_news_') ? { ...m, rules: { ...m.rules, exit: { stopLossPct: 3, maxHoldHours: 24 } } } : m));
  assert.deepEqual(presetUpgrades(old).map((u) => u.id).sort(), ['coin_news_fast_5m', 'coin_news_flow_5m', 'coin_news_vol_5m']);
  assert.deepEqual(presetUpgrades(old.map((m) => ({ ...m, rulesVersion: 2 }))), []);
});

test('화면용 기사 목록: 기사 1개로 묶고, 이상한 주소는 뺀다', () => {
  const v = strategyView({ backtest: null, paper: null, news: [
    { at: 1, coin: 'BTC', good: true, title: 'a', source: 's', url: 'https://x/1' }, { at: 1, coin: 'ETH', good: true, title: 'a', source: 's', url: 'https://x/1' },
    { at: 2, coin: 'ALL', good: false, title: 'b', source: 's', url: 'javascript:alert(1)' }] });
  assert.deepEqual(v.news.map((a) => [a.coins.join(), a.url]), [['ALL', ''], ['BTC,ETH', 'https://x/1']]);
});

test('읽는 간격: 곳마다 다르게, 거절당하면 30분 쉰다', () => {
  const f = { everyMin: 3 };
  assert.equal(feedDue(f, undefined, T0), true);
  assert.equal(feedDue(f, { ok: true, tried: T0 }, T0 + 3 * M), true);
  assert.equal(feedDue({ everyMin: 10 }, { ok: true, tried: T0 }, T0 + 3 * M), false);
  assert.equal(feedDue(f, { ok: false, error: 'HTTP 429', tried: T0 }, T0 + 15 * M), false);
  assert.equal(feedDue(f, { ok: false, error: 'HTTP 429', tried: T0 }, T0 + 30 * M), true);
  assert.equal(feedDue(f, { ok: false, error: 'HTTP 502', tried: T0 }, T0 + 3 * M), true);
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((fails) => refusedWaitMin({ fails })), [30, 60, 120, 240, 360, 360], '연속 거절이면 두 배씩, 최대 6시간');
  assert.equal(refusedWaitMin({ fails: 1, retryAfterSec: 5400 }), 90, 'Retry-After 가 더 길면 그만큼');
  assert.equal(feedDue(f, { ok: false, error: 'HTTP 429 · 60분 쉬고 다시', fails: 2, tried: T0 }, T0 + 45 * M), false);
});

test('안 쓴 기사도 이유와 함께 남긴다', () => {
  const it = (title, i, min) => ({ title, url: `https://x/${i}`, published: T0 - min * M, source: 's' });
  const { log } = addNews({}, [it('SEC approves XRP ETF', 1, 1), it('SEC approves XRP fund', 2, 90), it('Bitcoin holds steady', 3, 2), it('Bank adds crypto desk', 4, 3)], T0);
  assert.deepEqual(log.read.map((r) => r.why), ['나온 지 30분 넘음', '우리가 보는 코인 이름이 없음', '호재·악재 말이 없음', '']);
  assert.equal(ignoredWhy('Could Bitcoin fall?'), '예상·의견·정리 글');
});

test('같은 기사는 제목으로 한 번만 (구글 뉴스 " - CoinDesk" 꼬리 떼고)', async () => {
  const { titleKey } = await import('../news.mjs');
  assert.equal(titleKey('SEC Approves XRP ETF - CoinDesk'), titleKey('SEC approves XRP ETF'));
  const it = (url, source) => ({ title: 'SEC approves XRP ETF', url, published: T0 - M, source });
  const { fresh, log } = addNews({}, [it('https://a/1', 'Blockworks'), it('https://news.google.com/x', 'CoinDesk (구글 뉴스)')], T0);
  assert.equal(fresh.length, 1); assert.equal(fresh[0].source, 'Blockworks');
  assert.equal(addNews(log, [it('https://c/1', 'DL News')], T0 + M).fresh.length, 0);
});
