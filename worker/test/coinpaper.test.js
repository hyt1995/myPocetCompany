// 코인 모의 직원 ('앞으로 시험') 테스트 (외부 연결 없음)
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runBacktest, simulate } from '../src/backtest.js';
import { mergeCandles, runPaper } from '../src/coinpaper-cli.js';
import { PAPER_MIN_DAYS, WARMUP_BARS, candleNeeds, paperMember, paperVerdict, passedPresets, rulesKeyOf, syncRoster } from '../src/coinPaper.js';
import { COIN_PRESETS } from '../src/coinPresets.js';

const H = 3600e3;
const D = 86400e3;
const T0 = Date.UTC(2026, 0, 1);

function fake(n, seed = 1, t0 = T0) {
  let x = seed;
  const rnd = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  const out = [];
  let p = 100;
  for (let i = 0; i < n; i += 1) {
    const open = p;
    p = Math.max(1, p * (1 + Math.sin(i / 9) * 0.01 + (rnd() - 0.5) * 0.02));
    out.push({ time: t0 + i * H, open, high: Math.max(open, p) * (1 + rnd() * 0.005), low: Math.min(open, p) * (1 - rnd() * 0.005), close: p, volume: 100 + rnd() * 300 + (i % 37 === 0 ? 2000 : 0) });
  }
  return out;
}

const rsi = COIN_PRESETS.find((p) => p.id === 'coin_rsi_rebound');
const summaryWith = (verdicts) => ({ kind: 'coin', made_at: '2026-12-26 05:22', strategies: Object.fromEntries(Object.entries(verdicts).map(([id, v]) => [id, { verdict: { verdict: v } }])) });

test('simulate = runBacktest (기본), startAt 앞에서는 안 사고, 끝에 들고 있는 것을 돌려준다', () => {
  const c = fake(900, 3);
  assert.deepEqual(simulate(rsi.rules, c).trades, runBacktest(rsi.rules, c));
  const startAt = c[500].time;
  const r = simulate(rsi.rules, c, { startAt, symbol: 'BTCUSDT' });
  assert.ok(r.trades.length > 0, '뒤쪽에도 거래가 있어야 시험이 됨');
  assert.ok(r.trades.every((t) => t.entryAt >= startAt));
  if (r.open) {
    assert.equal(r.open.symbol, 'BTCUSDT');
    assert.equal(r.open.last, c.at(-1).close);
    assert.ok(r.open.entryAt >= startAt);
  }
});

test('과거 시험 "통과"만 직원 후보 — 결과 없음·보류·탈락은 아님', () => {
  assert.deepEqual(passedPresets(COIN_PRESETS, null), []);
  assert.deepEqual(passedPresets(COIN_PRESETS, { kind: 'stock', strategies: { coin_rsi_rebound: { verdict: { verdict: '통과' } } } }), []);
  const picks = passedPresets(COIN_PRESETS, summaryWith({ coin_rsi_rebound: '통과', coin_bb_rebound: '탈락', coin_ema_cross: '보류' }));
  assert.deepEqual(picks.map((p) => p.id), ['coin_rsi_rebound']);
});

test('명부: 처음 통과 = 시작 시각, 통과가 풀려도 판정까지 그대로, 규칙표가 바뀌면 새 버전으로 다시 시작', () => {
  const t1 = T0 + 10 * D;
  const a = syncRoster({}, { presets: COIN_PRESETS, passed: [rsi], btMadeAt: 'x', now: t1 });
  assert.deepEqual(a.started, ['coin_rsi_rebound']);
  assert.equal(a.state.members.coin_rsi_rebound.startAt, t1);
  assert.equal(a.state.members.coin_rsi_rebound.version, 1);
  // 다음 날 과거 시험이 탈락으로 바뀜 → 멈추지 않음, 시작 시각 그대로
  const b = syncRoster(a.state, { presets: COIN_PRESETS, passed: [], now: t1 + D });
  assert.deepEqual(b.started, []);
  assert.equal(b.state.members.coin_rsi_rebound.startAt, t1);
  // 같은 규칙표로 다시 통과 → 그대로
  assert.deepEqual(syncRoster(b.state, { presets: COIN_PRESETS, passed: [rsi], now: t1 + 2 * D }).started, []);
  // 규칙표 숫자를 고침 → 새 버전, 새 시작
  const changed = { ...rsi, rules: { ...rsi.rules, exit: { ...rsi.rules.exit, stopLossPct: 2 } } };
  const c = syncRoster(b.state, { presets: [changed], passed: [changed], now: t1 + 3 * D });
  assert.equal(c.state.members.coin_rsi_rebound.version, 2);
  assert.equal(c.state.members.coin_rsi_rebound.startAt, t1 + 3 * D);
  assert.equal(c.state.members.coin_rsi_rebound.rulesKey, rulesKeyOf(changed.rules));
  // 코드에서 사라진 후보 → gone (계산 안 함)
  const g = syncRoster(a.state, { presets: [], passed: [], now: t1 + D });
  assert.equal(g.state.members.coin_rsi_rebound.gone, true);
  assert.deepEqual(candleNeeds([], g.state.members), []);
});

test('모의 판정: 거래 20번 또는 시작 뒤 2주, 통과는 평균·앞·뒤 절반 모두 플러스 + 20번', () => {
  const s0 = { startAt: T0, now: T0 + 3 * D };
  assert.equal(paperVerdict({ n: 0 }, s0).state, 'none');
  assert.equal(paperVerdict({ n: 5, net_mean: 1, first_half: 1, second_half: 1 }, s0).label, '판정 전 (거래 5/20 · 3/14일)');
  assert.equal(paperVerdict({ n: 20, net_mean: 0.3, first_half: 0.1, second_half: 0.5 }, s0).state, 'pass');
  assert.equal(paperVerdict({ n: 20, net_mean: 0.3, first_half: -0.1, second_half: 0.5 }, s0).state, 'fail');
  assert.equal(paperVerdict({ n: 6, net_mean: 0.3, first_half: 0.1, second_half: 0.5 }, { startAt: T0, now: T0 + PAPER_MIN_DAYS * D }).state, 'plus');
});

test('직원 1명 계산: 시작 뒤 거래만, 보유 중·최근 거래·빠진 코인, 앞·뒤 절반은 시작~지금', () => {
  const series = { BTCUSDT: fake(900, 3), ETHUSDT: fake(900, 5) };
  const startAt = series.BTCUSDT[WARMUP_BARS].time;
  const now = series.BTCUSDT.at(-1).time + H;
  const r = paperMember(rsi, series, { startAt, now });
  const expect = ['BTCUSDT', 'ETHUSDT'].flatMap((s) => simulate(rsi.rules, series[s], { startAt, symbol: s }).trades);
  assert.equal(r.n, expect.length);
  assert.ok(r.n > 0);
  assert.equal(r.missing.length, rsi.rules.symbols.length - 2);
  assert.ok(r.missing.includes('KRW-XRP'));
  assert.ok(r.recent.length <= 8 && r.recent.every((t) => t.coin.startsWith('KRW-')));
  assert.equal(r.won_sum, Math.round((r.sum / 100) * 1_000_000));
  assert.ok(['pending', 'pass', 'fail', 'plus'].includes(r.verdict.state));
});

test('캔들 필요 범위: 시작 시각 앞 WARMUP_BARS 봉부터, 봉·종목별로 가장 이른 것', () => {
  const members = { coin_rsi_rebound: { startAt: T0 + 100 * D }, coin_macd_trend_4h: { startAt: T0 + 100 * D } };
  const needs = candleNeeds(COIN_PRESETS, members);
  const btc1h = needs.find((n) => n.timeframe === '1h' && n.symbol === 'BTCUSDT');
  const btc4h = needs.find((n) => n.timeframe === '4h' && n.symbol === 'BTCUSDT');
  assert.equal(btc1h.since, T0 + 100 * D - WARMUP_BARS * H);
  assert.equal(btc4h.since, T0 + 100 * D - WARMUP_BARS * 4 * H);
  assert.equal(needs.length, 16);
  assert.deepEqual(mergeCandles([{ time: 1, close: 1 }, { time: 2, close: 2 }], [{ time: 2, close: 3 }, { time: 3, close: 4 }]).map((c) => c.close), [1, 3, 4]);
});

// 업비트 응답 모양의 가짜 서버 (최신이 앞, to 이전 200개)
function fakeUpbit(series) {
  return async (url) => {
    const u = new URL(url);
    const sym = `${u.searchParams.get('market').slice(4)}USDT`;
    const to = Date.parse(u.searchParams.get('to'));
    const rows = (series[sym] || []).filter((c) => c.time < to).slice(-200).reverse();
    return rows.map((c) => ({ candle_date_time_utc: new Date(c.time).toISOString().slice(0, 19), opening_price: c.open, high_price: c.high, low_price: c.low, trade_price: c.close, candle_acc_trade_volume: c.volume }));
  };
}

test('실행: 통과 없음이면 업비트에 안 묻고 끝, 통과하면 직원 시작 → 다음 실행에서 시작 뒤 봉으로 계산', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coinpaper-'));
  let calls = 0;
  const btc = fake(1400, 3);
  const getJsonFn = async (url) => { calls += 1; return fakeUpbit({ BTCUSDT: btc })(url); };
  const quiet = () => {};
  const trend = COIN_PRESETS.filter((p) => !p.group);

  const r0 = await runPaper({ now: btc[700].time, getJsonFn, dataDir: dir, log: quiet, sleepMs: 0, presets: trend });
  assert.equal(r0.members, 0);
  assert.equal(calls, 0, '과거 시험 결과 없음 → 업비트 안 부름');
  assert.match(JSON.parse(readFileSync(join(dir, 'coinpaper', 'summary.json'), 'utf8')).note, /과거 시험 결과가 아직 없어요/);

  mkdirSync(join(dir, 'backtest'), { recursive: true });
  writeFileSync(join(dir, 'backtest', 'coin_summary.json'), JSON.stringify(summaryWith({ coin_rsi_rebound: '통과', coin_bb_rebound: '탈락' })));
  const start = btc[700].time + 1;
  const r1 = await runPaper({ now: start, getJsonFn, dataDir: dir, log: quiet, sleepMs: 0, presets: trend });
  assert.equal(r1.members, 1);
  assert.ok(calls > 0);
  const st = JSON.parse(readFileSync(join(dir, 'coinpaper', 'state.json'), 'utf8'));
  assert.equal(st.members.coin_rsi_rebound.startAt, start);

  const later = btc.at(-1).time + 2 * H;
  const r2 = await runPaper({ now: later, getJsonFn, dataDir: dir, log: quiet, sleepMs: 0, presets: trend });
  assert.equal(r2.members, 1);
  const sum = JSON.parse(readFileSync(join(dir, 'coinpaper', 'summary.json'), 'utf8'));
  assert.equal(sum.kind, 'coin_paper');
  const m = sum.members[0];
  assert.equal(m.id, 'coin_rsi_rebound');
  assert.equal(m.bt_verdict, '통과');
  assert.equal(m.start_at, start);
  const expect = simulate(rsi.rules, btc.filter((c) => c.time >= start - WARMUP_BARS * H), { startAt: start, symbol: 'BTCUSDT' }).trades.length;
  assert.equal(m.n, expect);
  assert.ok(m.n > 0);
  assert.ok(m.missing.includes('KRW-ETH'), 'BTC 만 준 가짜 서버 → 나머지는 빠진 코인');
  // 저장 파일은 줄이지 않는다
  const cached = JSON.parse(readFileSync(join(dir, 'candles', 'KRW-BTC_1h.json'), 'utf8'));
  assert.ok(cached.length >= WARMUP_BARS);
});

test('2주 판정은 보유분까지, 한쪽 절반이 비면 보류, 대조군보다 못하면 실전 후보 아님', () => {
  const late = { startAt: T0, now: T0 + 15 * D };
  const losers = { n: 3, net_mean: -2, first_half: -2, second_half: -2 };
  assert.equal(paperVerdict(losers, late).state, 'fail');
  assert.equal(paperVerdict(losers, { ...late, withOpen: { n: 6, net_mean: 1, first_half: 1, second_half: 1 } }).state, 'plus', '들고 있는 이익까지 본다');
  assert.equal(paperVerdict({ n: 0 }, { ...late, withOpen: { n: 1, net_mean: 2, first_half: 2, second_half: null } }).state, 'pending');
  const good = { n: 25, net_mean: 0.5, first_half: 0.4, second_half: 0.6 };
  assert.equal(paperVerdict(good, { ...late, baseMean: 0.2 }).state, 'pass');
  assert.equal(paperVerdict(good, { ...late, baseMean: 0.8 }).state, 'plus');
  assert.equal(paperVerdict(good, { ...late, withOpen: { n: 26, net_mean: -1, first_half: 1, second_half: -1 } }).state, 'pass', '20번 넘으면 판 거래로');
});

test('직원 계산에 대조군·보유분 포함 평균 (보유시간을 모르면 대조군 없음)', () => {
  const series = { BTCUSDT: fake(900, 3) };
  const o = { startAt: series.BTCUSDT[WARMUP_BARS].time, now: series.BTCUSDT.at(-1).time + H };
  assert.equal(typeof paperMember(rsi, series, { ...o, holdHours: 10 }).base_mean, 'number');
  assert.equal(paperMember(rsi, series, o).base_mean, null);
});
