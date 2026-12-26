// 오늘 오른 코인과 이유 (외부 연결 없음)
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { caughtBy, explain, mentions, pickMovers } from '../movers.mjs';
import { runMovers } from '../worker/src/movers-cli.js';

const H = 3600e3; const D = 24 * H; const Q = 15 * 60e3;
const DAY0 = Date.UTC(2026, 11, 26);
const NOW = DAY0 + 8 * H;
const t = (coin, rate, value = 5e9, price = 110) => ({ market: `KRW-${coin}`, signed_change_rate: rate, trade_price: price, high_price: 120, acc_trade_price_24h: value });
const mk = (coin, english, caution = {}) => ({ market: `KRW-${coin}`, korean_name: `${coin}코인`, english_name: english, market_event: { warning: false, caution } });

test('고르기: 5% 넘고 거래대금 10억 넘는 것만, 내린 것·작은 것·테더 제외', () => {
  const r = pickMovers([t('BTC', 0.01), t('AAA', 0.2), t('BBB', 0.06), t('LOW', 0.5, 1e8), t('DWN', -0.3), t('USDT', 0.09)], [mk('AAA', 'Triple', { TRADING_VOLUME_SOARING: true })]);
  assert.deepEqual(r.movers.map((m) => m.coin), ['AAA', 'BBB']);
  assert.deepEqual([r.btc, r.up, r.total], [1, 5, 6]);
  assert.deepEqual(r.movers[0].caution, ['거래량 급증']);
  assert.throws(() => pickMovers({ error: 1 }, []), /형식/);
});

test('기사 찾기: 다른 낱말과 헷갈리지 않는다', () => {
  assert.equal(mentions('NEAR Protocol jumps', { coin: 'NEAR', english: 'NEAR Protocol' }), true);
  assert.equal(mentions('Bitcoin near record', { coin: 'NEAR', english: 'NEAR Protocol' }), false);
  assert.equal(mentions('Zcash surges 25%', { coin: 'ZEC', english: 'Zcash' }), true);
  assert.equal(mentions('Do not miss this', { coin: 'T', english: 'T' }), false);
});

const bars = (from, n, f) => Array.from({ length: n }, (_, i) => ({ time: from + i * Q, open: 100, high: 101, low: 99, close: 100, volume: 10, ...f(i, from + i * Q) }));
const at = DAY0 + 4 * H; // 이때부터 1시간 급등
const rise = (_, time) => (time < at ? {} : time < at + H ? { open: 100 + ((time - at) / Q) * 2.5, close: 102.5 + ((time - at) / Q) * 2.5, volume: 60 } : { open: 110, close: 110 });
const m = { ...pickMovers([t('AAA', 0.1)], [mk('AAA', 'Triple')]).movers[0] };
const ctx = (o) => ({ candles: bars(NOW - 3 * D, 3 * 96, rise), world: null, market: { median: 0.5 }, articles: [], now: NOW, since: NOW - 3 * D, ...o });
const kinds = (r) => r.why.map((w) => w.kind);

test('이유: 급등한 1시간·거래대금 배수, 세계 같이/국내만/시장 전체', () => {
  const w = (pct) => bars(DAY0, 32, (_, time) => ({ open: 100, close: time < at ? 100 : 100 + pct, qv: 100, tbq: 60 }));
  const a = explain(m, ctx({ world: w(9) }));
  assert.equal(a.surge.at, at); assert.equal(a.surge.pct, 10); assert.ok(a.surge.volX > 5);
  assert.deepEqual(kinds(a), ['world', 'volume', 'buyers', 'burst']);
  assert.equal(a.known, false, '어떻게 올랐는지만 알고 원인은 모른다');
  assert.ok(kinds(explain(m, ctx({ world: w(1) }))).includes('korea'));
  assert.equal(explain(m, ctx({})).worldPct, null);
  assert.equal(explain(m, ctx({ market: { median: 6 } })).known, true);
});

test('이유: 기사·신규 상장', () => {
  const r = explain(m, ctx({ articles: [{ title: 'Triple partners with bank', url: 'https://x', source: 's', published: NOW - H }, { title: 'Triple old', url: 'u', source: 's', published: NOW - 5 * D }] }));
  assert.equal(r.articles.length, 1); assert.equal(r.known, true);
  assert.ok(kinds(explain(m, ctx({ candles: bars(DAY0, 32, rise) }))).includes('new'));
  assert.ok(!kinds(explain(m, ctx({}))).includes('new'));
});

test('우리 전략이 잡았나', () => {
  const members = [{ active: true, rules: { coins: ['AAA', 'BBB'] } }];
  const paper = { members: [{ name: '가', open: [{ coin: 'KRW-AAA' }], recent: [] }, { name: '나', open: [], recent: [{ coin: 'KRW-BBB', exitAt: DAY0 - H }] }] };
  assert.deepEqual(caughtBy('AAA', members, paper, NOW), { watching: true, names: ['가'] });
  assert.deepEqual(caughtBy('BBB', members, paper, NOW), { watching: true, names: [] });
  assert.deepEqual(caughtBy('CCC', members, null, NOW), { watching: false, names: [] });
});

test('실행 전체: 바이낸스에 없는 코인도 되고, 날짜별 기록이 남는다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mov-'));
  mkdirSync(join(dataDir, 'news')); writeFileSync(join(dataDir, 'news', 'coin.json'), JSON.stringify({ read: [{ title: 'Triple news', url: 'https://x', source: 's', published: NOW - H }] }));
  const all = bars(NOW - 4 * D, 4 * 96, rise);
  const getUpbitJson = async (url) => {
    if (url.includes('ticker')) return [t('AAA', 0.1), t('BTC', 0.01)];
    if (url.includes('market/all')) return [mk('AAA', 'Triple'), mk('BTC', 'Bitcoin')];
    const to = Date.parse(new URL(url).searchParams.get('to'));
    return all.filter((c) => c.time < to).slice(-200).reverse().map((c) => ({ candle_date_time_utc: new Date(c.time).toISOString().slice(0, 19), opening_price: c.open, high_price: c.high, low_price: c.low, trade_price: c.close, candle_acc_trade_volume: c.volume }));
  };
  const r = await runMovers({ now: NOW, dataDir, getUpbitJson, getBinance: async () => { throw new Error('HTTP 400'); }, sleepMs: 0 });
  assert.match(r.message, /1개/);
  const out = JSON.parse(readFileSync(join(dataDir, 'movers.json'), 'utf8'));
  assert.equal(out.movers[0].articles.length, 1); assert.equal(out.movers[0].worldPct, null); assert.equal(out.movers[0].caught.watching, false);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dataDir, 'movers-history.json'), 'utf8'))), ['2026-12-26']);
});
