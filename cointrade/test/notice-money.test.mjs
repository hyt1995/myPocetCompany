// 거래소 경고·들어오는 돈·변동성 돌파 (외부 연결 없음)
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { simulate } from '../backtest.mjs';
import { addFeatures } from '../features.mjs';
import { etfRows, stableRows } from '../money.mjs';
import { activeBlocks, addNotices, delistCoins, parseBinance, parseUpbit } from '../notices.mjs';
import { PRESETS } from '../presets.mjs';
import { validateRules } from '../rules.mjs';
import { loadMoney } from '../worker/src/money-data.js';
import { runNews } from '../worker/src/news-cli.js';

const M = 60e3; const H = 3600e3; const D = 24 * H;
const T0 = Date.UTC(2026, 11, 1);
const mk = (coin, warning) => ({ market: `KRW-${coin}`, market_event: { warning, caution: {} } });

test('바이낸스 공지: 코인 상장폐지만, 거래쌍 제거는 아님', () => {
  assert.deepEqual(delistCoins('Binance Will Delist ACA, CHESS, DATA and 1MBL on 2026-02-13'), ['ACA', 'CHESS', 'DATA', '1MBL']);
  assert.deepEqual(delistCoins('Notice of Removal of Spot Trading Pairs - 2026-02-13'), []);
  assert.deepEqual(delistCoins('Binance Futures Will Delist USDⓈ-M ACAUSDT Perpetual Contract (2026-02-13)'), []);
  const a = parseBinance({ data: { catalogs: [{ articles: [{ code: 'abc', title: 'Binance Will Delist ADA on 2026-02-13', releaseDate: 5 }, { code: 'x', title: '기타', releaseDate: 5 }] }] } });
  assert.deepEqual(a.map((x) => x.url), ['https://www.binance.com/en/support/announcement/abc']);
  assert.throws(() => parseBinance({ data: null }), /형식/);
  assert.throws(() => parseUpbit([{ market: 'KRW-BTC' }]), /형식/, '경고 칸이 사라지면 조용히 통과하지 않는다');
});

test('업비트 유의종목: 처음엔 기록만, 새로 지정되면 악재, 풀리면 끝', () => {
  const a = addNotices({}, { upbit: parseUpbit([mk('BTC', false), mk('OLD', true)]) }, T0);
  assert.equal(a.fresh.length, 0);
  assert.deepEqual(activeBlocks(a.log.blocks, T0).map((b) => b.coin), ['OLD']);
  const b = addNotices(a.log, { upbit: parseUpbit([mk('BTC', true), mk('OLD', false)]) }, T0 + H);
  assert.deepEqual(b.fresh.map((s) => [s.coin, s.good]), [['BTC', false]]);
  assert.deepEqual(activeBlocks(b.log.blocks, T0 + H).map((x) => x.coin), ['BTC']);
  const c = addNotices(b.log, { upbit: null }, T0 + 2 * H);
  assert.deepEqual(activeBlocks(c.log.blocks, T0 + 2 * H).map((x) => x.coin), ['BTC'], '못 읽었을 때 경고를 풀지 않는다');
});

test('바이낸스 상장폐지: 업비트에 있는 코인만, 한 번만, 일주일 지난 것은 무시', () => {
  const ann = (t, at) => [{ title: `Binance Will Delist ${t} on 2026-12-20`, at, url: `u${t}` }];
  const log = { krw: ['ADA'] };
  const a = addNotices(log, { binance: ann('ADA, ZZZ', T0 - H) }, T0);
  assert.deepEqual(a.fresh.map((s) => s.coin), ['ADA']);
  assert.equal(addNotices(a.log, { binance: ann('ADA, ZZZ', T0 - H) }, T0 + H).fresh.length, 0);
  assert.equal(addNotices(log, { binance: ann('ADA', T0 - 8 * D) }, T0).fresh.length, 0);
});

const flat = (n, tf = 15 * M) => Array.from({ length: n }, (_, i) => ({ time: T0 + i * tf, open: 100, high: 101, low: 99, close: 100, volume: 1 }));

test('경고가 붙으면 모든 전략이 다음 봉에 팔고, 경고 동안 안 산다', () => {
  const rules = { coins: ['ADA'], timeframe: '15m', entry: { logic: 'all', conditions: [{ indicator: 'price', op: '>', value: 0 }] }, exit: { stopLossPct: 20, maxHoldHours: 1000 } };
  const blocks = [{ coin: 'ADA', from: T0 + 100 * M, to: T0 + 200 * M, why: 'upbit' }];
  const r = simulate(rules, flat(20), { symbol: 'ADA', blocks });
  assert.deepEqual(r.trades.map((t) => [(t.exitAt - T0) / M, t.reason]), [[105, '거래소 경고']]);
  assert.equal((r.open.entryAt - T0) / M, 210);
  assert.equal(simulate(rules, flat(20), { symbol: 'BTC', blocks }).trades.length, 0);
});

test('변동성 돌파: 어제 폭의 절반을 넘으면 사고 다음 날 9시 시가에 판다. 첫날은 어제가 없어 안 산다', () => {
  const c = flat(96 * 3 + 4);
  for (let i = 96 + 40; i < c.length; i += 1) c[i] = { ...c[i], open: 102, high: 102.5, low: 101.5, close: 102 };
  c[96 * 2] = { ...c[96 * 2], open: 103 };
  const r = simulate(PRESETS.find((p) => p.id === 'coin_volbreak_15m').rules, addFeatures(c, '15m'), { symbol: 'BTC' });
  assert.deepEqual([r.trades[0].entryAt, r.trades[0].exitAt, r.trades[0].exit, r.trades[0].reason], [c[96 + 41].time, c[96 * 2].time, 103, '청산 조건']);
  assert.equal(r.trades[0].entryAt - T0 > D, true);
  assert.equal(validateRules({ ...PRESETS.find((p) => p.id === 'coin_volbreak_15m').rules, timeframe: '1d' }).ok, false);
});

test('들어오는 돈: 합계·변화율과 늦게 안다고 보는 시각', () => {
  const days = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-0${i + 1}`, netFlowUsd: (i + 1) * 1e6 }));
  const e = etfRows({ days: [...days, { date: '2026-12-07', netFlowUsd: null }] });
  assert.deepEqual(e.map((r) => [r.date, r.v]), [['2026-12-05', 15], ['2026-12-06', 20]]);
  assert.equal(e[0].at, Date.UTC(2026, 11, 6, 13));
  const s = stableRows(Array.from({ length: 9 }, (_, i) => ({ date: String((T0 + i * D) / 1000), totalCirculatingUSD: { peggedUSD: i === 8 ? 220 : 200 } })));
  assert.deepEqual(s.map((r) => Math.round(r.v)), [0, 10]);
  const x = addFeatures(flat(4, H), '1h', { etf: [{ at: T0 + 2 * H, v: 7 }], stable: [{ at: T0 - 5 * D, v: 1 }] });
  assert.deepEqual(x.map((k) => k.x.etf_5d), [null, 7, 7, 7]);
  assert.equal(x[3].x.stable_7d, null, '너무 오래된 숫자는 안 쓴다');
});

test('자금 자료: 3시간에 한 번만 받고, 실패하면 전 것을 쓰며 이유를 알린다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'money-'));
  let n = 0; let down = false;
  const etf = { days: Array.from({ length: 40 }, (_, i) => ({ date: new Date(T0 + i * D).toISOString().slice(0, 10), netFlowUsd: 1e6 })) };
  const st = Array.from({ length: 40 }, (_, i) => ({ date: String((T0 + i * D) / 1000), totalCirculatingUSD: { peggedUSD: 100 + i } }));
  const getJson = async (url) => { n += 1; if (down) throw new Error('HTTP 500'); return url.includes('tftc') ? etf : st; };
  assert.equal((await loadMoney({ dataDir, now: T0, getJson })).etf.length, 36);
  await loadMoney({ dataDir, now: T0 + H, getJson });
  assert.equal(n, 2);
  down = true;
  const r = await loadMoney({ dataDir, now: T0 + 4 * H, getJson });
  assert.equal(r.etf.length, 36); assert.equal(r.problems.length, 2);
});

test('뉴스 읽기: 공지 쪽이 막혀도 기사는 읽고, 막힌 곳을 알린다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'notice-'));
  const rss = `<item><title>SEC approves spot Solana ETF</title><link>https://x/1</link><pubDate>${new Date(T0 - M).toUTCString()}</pubDate></item>`;
  const getTextFn = async (url) => { if (url.includes('binance.com')) throw new Error('HTTP 403'); return url.includes('upbit') ? JSON.stringify([mk('SOL', false)]) : rss; };
  const r = await runNews({ now: T0, dataDir, getTextFn });
  assert.equal(r.fresh.length, 1);
  assert.match(r.message, /못 읽음 바이낸스 공지/);
});
