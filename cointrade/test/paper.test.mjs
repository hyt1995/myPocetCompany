// 코인 모의 직원 ('앞으로 시험') 테스트 (외부 연결 없음)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runBacktest, simulate } from '../backtest.mjs';
import { PAPER_MIN_DAYS, WARMUP_BARS, paperMember, paperVerdict, staleMembers, syncRoster } from '../paper.mjs';
import { missingMembers } from '../presets.mjs';
import { rulesKeyOf } from '../rules.mjs';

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

const rsi = missingMembers([], 0).find((p) => p.id === 'coin_rsi_rebound');
const bt = (m, verdict) => ({ kind: 'coin', strategies: { [m.id]: { rules_key: rulesKeyOf(m.rules), verdict: { verdict } } } });

test('simulate = runBacktest (기본), startAt 앞에서는 안 사고, 끝에 들고 있는 것을 돌려준다', () => {
  const c = fake(900, 3);
  assert.deepEqual(simulate(rsi.rules, c).trades, runBacktest(rsi.rules, c));
  const startAt = c[500].time;
  const r = simulate(rsi.rules, c, { startAt, symbol: 'BTC' });
  assert.ok(r.trades.length > 0, '뒤쪽에도 거래가 있어야 시험이 됨');
  assert.ok(r.trades.every((t) => t.entryAt >= startAt));
  if (r.open) {
    assert.equal(r.open.symbol, 'BTC');
    assert.equal(r.open.last, c.at(-1).close);
    assert.ok(r.open.entryAt >= startAt);
  }
});

test('명부: 과거 시험을 기다렸다가 시작, 탈락이면 안 함, 시작한 뒤에는 판정까지 그대로', () => {
  const t1 = T0 + 10 * D;
  const go = (st, m, sum, now = t1) => { const r = syncRoster(st, [m], sum, now); return [r.status[m.id], r.state.members[m.id]?.startAt, r]; };
  assert.equal(go({}, rsi, null)[0], 'waiting');
  assert.equal(go({}, rsi, bt(rsi, '탈락'))[0], 'rejected');
  assert.equal(go({}, { ...rsi, control: true }, bt(rsi, '탈락'))[0], 'running', '비교용은 시작');
  const a = go({}, rsi, bt(rsi, '보류'));
  assert.deepEqual(a.slice(0, 2), ['running', t1]);
  assert.deepEqual(go(a[2].state, rsi, bt(rsi, '탈락'), t1 + D).slice(0, 2), ['running', t1]);
});

test('사이트에서 고치면: 과거 시험부터 다시, 모의는 새 시작 시각. 껐다 켜도 새로', () => {
  const t1 = T0 + 10 * D;
  const a = syncRoster({}, [rsi], bt(rsi, '통과'), t1).state;
  const m2 = { ...rsi, rulesVersion: 2, rules: { ...rsi.rules, exit: { ...rsi.rules.exit, stopLossPct: 2.5 } } };
  assert.deepEqual(staleMembers([rsi, m2], bt(rsi, '통과')).map((m) => m.rulesVersion), [2]);
  const w = syncRoster(a, [m2], bt(rsi, '통과'), t1 + D);
  assert.equal(w.status[rsi.id], 'waiting', '예전 규칙표의 과거 시험으로 시작하지 않는다');
  assert.equal(syncRoster(w.state, [m2], bt(m2, '통과'), t1 + 2 * D).state.members[rsi.id].startAt, t1 + 2 * D);
  const off = syncRoster(a, [{ ...rsi, active: false }], bt(rsi, '통과'), t1 + D);
  assert.equal(off.status[rsi.id], 'off');
  assert.equal(syncRoster(off.state, [{ ...rsi, activatedAt: t1 + 2 * D }], bt(rsi, '통과'), t1 + 2 * D).state.members[rsi.id].startAt, t1 + 2 * D);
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
  const series = { BTC: fake(900, 3), ETH: fake(900, 5) };
  const startAt = series.BTC[WARMUP_BARS].time;
  const now = series.BTC.at(-1).time + H;
  const r = paperMember(rsi.rules, series, { startAt, now });
  const expect = ['BTC', 'ETH'].flatMap((s) => simulate(rsi.rules, series[s], { startAt, symbol: s }).trades);
  assert.equal(r.n, expect.length);
  assert.ok(r.n > 0);
  assert.equal(r.missing.length, rsi.rules.coins.length - 2);
  assert.ok(r.missing.includes('KRW-XRP'));
  assert.ok(r.recent.length <= 8 && r.recent.every((t) => t.coin.startsWith('KRW-')));
  assert.equal(r.won_sum, Math.round((r.sum / 100) * 1_000_000));
  assert.ok(['pending', 'pass', 'fail', 'plus'].includes(r.verdict.state));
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
  const series = { BTC: fake(900, 3) };
  const o = { startAt: series.BTC[WARMUP_BARS].time, now: series.BTC.at(-1).time + H };
  assert.equal(typeof paperMember(rsi.rules, series, { ...o, holdHours: 10 }).base_mean, 'number');
  assert.equal(paperMember(rsi.rules, series, o).base_mean, null);
});
