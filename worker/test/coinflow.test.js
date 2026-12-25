// 자본 유입·큰손·뉴스 자료와 직원 운영 (외부 연결 없음)
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { simulate } from '../src/backtest.js';
import { validateRules } from '../src/capabilities.js';
import { derivRows, fetchDerivs, fetchFlow, needsList, parseMetrics, unzipOne } from '../src/coinData.js';
import { FEATURES, addFeatures, asOf, needsOf, rollingZ, trimToFeatures, validateCoinRules } from '../src/coinFeatures.js';
import { FLOW_PRESETS } from '../src/coinFlowPresets.js';
import { addNews, classifyTitle, parseFeed } from '../src/coinNews.js';
import { runNews } from '../src/coinnews-cli.js';
import { eligiblePresets, paperVerdict } from '../src/coinPaper.js';
import { runPaper } from '../src/coinpaper-cli.js';
import { COIN_PRESETS, daysOf } from '../src/coinPresets.js';

const H = 3600e3; const D = 24 * H; const T0 = Date.UTC(2026, 0, 1);
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
function market(n, tf = H, t0 = T0) {
  let p = 100; const c = []; const flow = new Map(); const derivs = []; const funding = []; const usdt = new Map();
  for (let i = 0; i < n; i += 1) {
    const open = p; p *= 1 + (rnd() - 0.49) * 0.02; const time = t0 + i * tf;
    c.push({ time, open, close: p, high: Math.max(open, p) * 1.003, low: Math.min(open, p) * 0.997, volume: 1 });
    const qv = 1000 * (0.5 + rnd()) * (i % 29 === 0 ? 4 : 1);
    flow.set(time, { qv, tbq: qv * (0.4 + rnd() * 0.2), close: p / 1400 });
    usdt.set(time, 1400 * (1 + (rnd() - 0.5) * 0.02));
    derivs.push({ at: time + 5 * 60e3, top: 1 + rnd(), all: 1 + rnd(), oi: 100 + 20 * rnd() });
    funding.push({ at: time, rate: (rnd() - 0.5) * 0.001 });
  }
  return { c, data: { flow, derivs, funding, usdt } };
}
const cut = (d, end) => ({ ...d, flow: new Map([...d.flow].filter(([t]) => t < end)), usdt: new Map([...d.usdt].filter(([t]) => t < end)), derivs: d.derivs.filter((r) => r.at <= end), funding: d.funding.filter((r) => r.at <= end), news: d.news?.filter((r) => r.at <= end), btc: d.btc?.filter((r) => r.time + D <= end) });

test('자료는 미래를 안 본다: 그 봉까지만 주고 계산해도 같은 값', () => {
  const { c, data } = market(900);
  data.news = [{ at: T0 + 400 * H + 60e3, good: true }, { at: T0 + 410 * H, good: false }];
  data.btc = Array.from({ length: 260 }, (_, i) => ({ time: T0 - 230 * D + i * D, close: 100 + i }));
  const full = addFeatures(c, '1h', data);
  const seen = new Set();
  for (const t of [30, 360, 401, 405, 415, 700, 899]) {
    const part = addFeatures(c.slice(0, t + 1), '1h', cut(data, c[t].time + H));
    assert.deepEqual(part[t].x, full[t].x, `t=${t}`);
    for (const [k, v] of Object.entries(full[t].x)) if (v != null) seen.add(k);
  }
  assert.deepEqual([...seen].sort(), Object.keys(FEATURES).sort(), '모든 자료가 실제로 계산됨');
  assert.equal(full[401].x.news_good_min, 119);
  assert.equal(full[415].x.news_good_min, null, '뒤에 악재가 나오면 신호 아님');
});

test('계산: 고점 돌파·매수 비중·거래대금 배수·z', () => {
  const c = Array.from({ length: 40 }, (_, i) => ({ time: T0 + i * H, open: 10, high: 11, low: 9, close: i === 39 ? 12.1 : 10, volume: 1 }));
  const flow = new Map(c.map((k, i) => [k.time, { qv: i === 39 ? 300 : 100, tbq: i === 39 ? 240 : 50, close: 1 }]));
  const x = addFeatures(c, '1h', { flow })[39].x;
  assert.ok(Math.abs(x.breakout - 10) < 1e-9);
  assert.equal(x.vol_x, 3);
  assert.ok(Math.abs(x.buy_ratio - 68) < 1e-9);
  assert.equal(x.whale_gap, null);
  const z = rollingZ([...Array.from({ length: 10 }, (_, i) => i % 2), 2.5], 10);
  assert.ok(Math.abs(z[10] - 4) < 1e-9);
  const at = asOf([{ at: 5 }, { at: 9 }], 3);
  assert.equal(at(4), null); assert.equal(at(7).at, 5); assert.equal(at(20), null);
});

test('규칙표: 새 후보 모두 검사 통과, 사이트·바이낸스 검사는 새 자료를 거절', () => {
  for (const p of FLOW_PRESETS) {
    assert.deepEqual(validateCoinRules(p.rules), [], p.id);
    assert.ok(validateRules(p.rules).length > 0, p.id);
  }
  const bad = { ...FLOW_PRESETS[0].rules, entry: { logic: 'all', conditions: [{ indicator: 'x:nope', op: '>', value: 1 }] } };
  assert.ok(validateCoinRules(bad).length);
  assert.ok(COIN_PRESETS.every((p) => p.group ? true : needsOf(p.rules).length === 0));
  assert.equal(daysOf(FLOW_PRESETS.find((p) => p.id === 'coin_whale_gap_4h')), 365);
});

test('따라가는 손절: 앞 봉까지의 고가 기준, 같은 봉 고가는 안 씀', () => {
  const k = (i, o, h, l, c) => ({ time: T0 + i * H, open: o, high: h, low: l, close: c, volume: 1 });
  const rules = { timeframe: '1h', entry: { logic: 'all', conditions: [{ indicator: 'price', op: '>', value: 0 }] }, exit: { stopLossPct: 5, trailingStopPct: 10 } };
  const t = simulate(rules, [k(0, 100, 100, 100, 100), k(1, 100, 150, 96, 149), k(2, 149, 160, 136, 150), k(3, 150, 151, 140, 141), k(4, 141, 141, 141, 141)]).trades;
  assert.equal(t.length, 1);
  assert.equal(t[0].exit, 144); // 160 × 0.9, 3번째 봉에서
  assert.equal(t[0].reason, '따라가는 손절');
});

test('자료가 없는 앞쪽은 시험하지 않는다', () => {
  const { c, data } = market(600);
  const r = FLOW_PRESETS.find((p) => p.id === 'coin_flow_break_1h').rules;
  const cs = addFeatures(c, '1h', { ...data, flow: new Map([...data.flow].filter(([t]) => t >= T0 + 100 * H)) });
  const cutC = trimToFeatures(cs, r);
  assert.ok(cutC.length > 0 && cutC[0].time > T0 + 300 * H);
  assert.deepEqual(trimToFeatures(addFeatures(c, '1h', {}), r), []);
});

function zip(name, text) {
  const body = deflateRawSync(Buffer.from(text)); const n = Buffer.from(name);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(body.length, 18); lh.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(body.length, 20); cd.writeUInt16LE(n.length, 28);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt32LE(30 + n.length + body.length, 16);
  return Buffer.concat([lh, n, body, cd, n, e]);
}
const HEAD = 'create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio';

test('큰손·개미: 지난 파일(zip) + 최근 API, 받은 날은 다시 안 받고 API 가 막혀도 파일은 살린다', async () => {
  const csv = (d) => `${HEAD}\n${d} 00:05:00,BTCUSDT,10,1,9,1.5,2.5,1\n${d} 00:10:00,BTCUSDT,11,1,9,1.6,2.6,1\n${d} 01:00:00,BTCUSDT,12,1,9,1.7,2.7,1\n`;
  assert.equal(unzipOne(zip('a.csv', csv('2026-01-01'))), csv('2026-01-01'));
  assert.deepEqual(parseMetrics(csv('2026-01-01')), [[T0 + 10 * 60e3, 1.5, 2.5, 10], [T0 + H + 5 * 60e3, 1.7, 2.7, 12]]);
  const now = T0 + 10 * D + 2 * H; const asked = [];
  const getBuffer = async (u) => { const d = u.slice(-14, -4); asked.push(d); return d === '2026-01-03' ? null : zip('a', csv(d)); };
  const t = now - 2 * H;
  const getJson = async (u) => [u.includes('openInterest') ? { timestamp: t, sumOpenInterest: '5' } : { timestamp: t, longShortRatio: u.includes('top') ? '2' : '1' }];
  const st = await fetchDerivs('BTCUSDT', { since: T0, now, getJson, getBuffer });
  assert.equal(asked.length, 10); assert.equal(st.missing, 0);
  assert.deepEqual(derivRows(st).at(-1), { at: t + H, top: 2, all: 1, oi: 5 });
  asked.length = 0;
  const st2 = await fetchDerivs('BTCUSDT', { since: T0, now: now + 2 * H, store: st, getJson: async () => { throw new Error('막힘'); }, getBuffer });
  assert.equal(asked.length, 0); assert.equal(st2.apiError, '막힘'); assert.equal(st2.rows.length, st.rows.length);
});

test('시장가 매수: 끝난 봉만, 있는 건 다시 안 받음', async () => {
  const now = T0 + 5 * H + 60e3; let calls = 0;
  const getJson = async (u) => { calls += 1; const s = Number(/startTime=(\d+)/.exec(u)[1]); const out = []; for (let t = s; t <= now; t += H) out.push([t, '1', '1', '1', '2', '3', t + H - 1, '100', 5, '1', '60', '0']); return out; };
  const a = await fetchFlow('BTCUSDT', '1h', { since: T0, now, getJson });
  assert.equal(a.length, 5); assert.deepEqual(a[0], [T0, 2, 100, 60]);
  await fetchFlow('BTCUSDT', '1h', { since: T0, now, have: a, getJson });
  assert.equal(calls, 1);
});

test('자료마다 그걸 쓰는 직원의 기간만 받는다', () => {
  const now = T0 + 2000 * D;
  const n = needsList(COIN_PRESETS.filter((p) => !p.noBacktest), (p) => now - daysOf(p) * D, needsOf).find((x) => x.timeframe === '4h' && x.symbol === 'BTCUSDT');
  assert.equal(n.since, now - 1095 * D); assert.equal(n.uses.derivs, now - 365 * D); assert.equal(n.uses.flow, now - 1095 * D);
});

test('뉴스 제목 분류', () => {
  const g = (t) => classifyTitle(t);
  assert.deepEqual(g('SEC approves spot Solana ETF'), { coins: ['SOL'], good: true });
  assert.deepEqual(g('Ripple partners with major bank on XRP settlement'), { coins: ['XRP'], good: true });
  assert.deepEqual(g('Bitcoin Cash developers hacked'), { coins: ['BCH'], good: false });
  assert.deepEqual(g('Bitcoin ETFs see $1B outflows'), { coins: ['BTC'], good: false });
  for (const t of ['Bitcoin surges past $100K after ETF approval', 'Could Solana ETF win approval?', 'Analyst says Ethereum adoption will grow', 'Fed holds rates', 'Bitcoin trades flat', 'BTC, ETH, SOL, XRP win approval']) assert.equal(g(t), null, t);
});

test('뉴스 기록: 처음 본 시각, 같은 기사 한 번, 늦게 본 기사는 신호 아님, 한 곳이 막혀도 계속', async () => {
  const now = T0 + D;
  const item = (title, url, min) => `<item><title><![CDATA[${title}]]></title><link>${url}</link><pubDate>${new Date(now - min * 60e3).toUTCString()}</pubDate></item>`;
  const xml = `<rss><channel>${item('SEC approves XRP &amp; more', 'https://a/1', 2)}${item('Chainlink partners with bank', 'https://a/2', 90)}</channel></rss>`;
  assert.equal(parseFeed(xml)[0].title, 'SEC approves XRP & more');
  const dataDir = mkdtempSync(join(tmpdir(), 'news-'));
  const getTextFn = async (u) => { if (u.includes('decrypt')) throw new Error('HTTP 403'); return u.includes('coindesk') ? xml : '<rss><item><title>x</title><link>https://b</link><pubDate>Thu, 01 Jan 2026 00:00:00 GMT</pubDate></item></rss>'; };
  const r = await runNews({ now, dataDir, getTextFn });
  assert.equal(r.fresh.length, 1); assert.equal(r.fresh[0].at, now); assert.match(r.message, /못 읽음 Decrypt/);
  assert.equal((await runNews({ now: now + 180e3, dataDir, getTextFn })).fresh.length, 0);
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'news', 'coin.json'), 'utf8')).signals.length, 1);
  assert.equal(addNews({}, [{ url: 'u', title: 'SEC approves XRP ETF', published: now + 3600e3 }], now).fresh.length, 0, '미래 시각 기사');
});

test('누가 시작하나: 통과·보류·뉴스형·비교용, 탈락은 안 함. 실전 후보는 과거 시험 통과까지', () => {
  const v = (x) => ({ verdict: { verdict: x } });
  const ps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd', noBacktest: true }, { id: 'e', control: true }, { id: 'f' }];
  const s = { kind: 'coin', strategies: { a: v('통과'), b: v('보류'), c: v('탈락'), e: v('탈락') } };
  assert.deepEqual(eligiblePresets(ps, s).map((p) => p.id), ['a', 'b', 'd', 'e']);
  assert.deepEqual(eligiblePresets(ps, null).map((p) => p.id), ['d']);
  const good = { n: 30, net_mean: 1, first_half: 1, second_half: 1 };
  assert.equal(paperVerdict(good, { startAt: 0, now: D, btOk: false }).state, 'plus');
  assert.equal(paperVerdict(good, { startAt: 0, now: D, btOk: true }).state, 'pass');
});

test('실행 전체: 뉴스 직원이 기사 뒤에만 사고, 진 직원은 성적을 남기고 꺼지며 다시 시작하지 않는다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'paper-'));
  const M5 = 300e3; const start = T0 + 3 * D; const end = start + 15 * D;
  const news = { id: 'news', noBacktest: true, name: '뉴스', rules: { ...FLOW_PRESETS.find((p) => p.id === 'coin_news_fast_5m').rules, symbols: ['BTCUSDT'] } };
  const px = (t) => 100 - (t - T0) / D; // 계속 내림 → 산 것은 진다
  const getJsonFn = async (url) => { const to = Date.parse(new URL(url).searchParams.get('to')); const out = []; for (let t = Math.ceil(to / M5) * M5 - M5; out.length < 200 && t >= T0; t -= M5) out.push({ candle_date_time_utc: new Date(t).toISOString().slice(0, 19), opening_price: px(t), high_price: px(t), low_price: px(t + M5), trade_price: px(t + M5), candle_acc_trade_volume: 1 }); return out; };
  const o = { getJsonFn, dataDir, presets: [news], log: () => {}, sleepMs: 0, getBinance: async () => { throw new Error('안 불러야 함'); } };
  await runPaper({ ...o, now: start });
  mkdirSync(join(dataDir, 'news'), { recursive: true });
  const sig = [2, 5, 12].map((d) => ({ at: start + d * D + 60e3, coin: 'BTC', good: true }));
  writeFileSync(join(dataDir, 'news', 'coin.json'), JSON.stringify({ signals: [{ at: start - H, coin: 'BTC', good: true }, ...sig] }));
  assert.equal((await runPaper({ ...o, now: end })).members, 1);
  const read = () => JSON.parse(readFileSync(join(dataDir, 'coinpaper', 'summary.json'), 'utf8'));
  const m = read().members[0];
  assert.equal(m.n, 3); assert.equal(m.verdict.state, 'fail'); assert.ok(m.recent.every((t) => sig.some((s) => t.entryAt >= s.at && t.entryAt - s.at <= 2 * M5)));
  assert.equal((await runPaper({ ...o, now: end + D })).members, 0, '꺼짐');
  assert.equal(read().members[0].n, 3); assert.ok(read().members[0].ended_at);
});
