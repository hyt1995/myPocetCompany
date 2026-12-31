// 코인 모의 직원 ('앞으로 시험') 테스트 (외부 연결 없음)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runBacktest, simulate } from '../backtest.mjs';
import { BACKTEST_GATE, BT_VERSION, PAPER_MIN_DAYS, gateOf, WARMUP_BARS, paperMember, paperVerdict, staleMembers, syncRoster } from '../paper.mjs';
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
const bt = (m, verdict) => ({ kind: 'coin', strategies: { [m.id]: { rules_key: rulesKeyOf(m.rules), bt_v: BT_VERSION, verdict: { verdict } } } });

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

test('명부: 켜져 있으면 바로 시작하고 판정까지 시작 시각 그대로. 고치거나 껐다 켜면 새로', () => {
  const t1 = T0 + 10 * D;
  const start = (r) => r.state.members[rsi.id]?.startAt;
  const a = syncRoster({}, [rsi], t1);
  assert.deepEqual([a.status[rsi.id], start(a), a.started], ['running', t1, [rsi.id]], '과거 시험 결과가 없어도 시작');
  const same = syncRoster(a.state, [rsi], t1 + D);
  assert.deepEqual([start(same), same.started], [t1, []]);
  const m2 = { ...rsi, rulesVersion: 2, rules: { ...rsi.rules, exit: { ...rsi.rules.exit, stopLossPct: 2.5 } } };
  assert.equal(start(syncRoster(a.state, [m2], t1 + D)), t1 + D);
  assert.deepEqual(staleMembers([rsi, m2], bt(rsi, '통과')).map((m) => m.rulesVersion), [2], '과거 시험은 고친 전략만 다시');
  const off = syncRoster(a.state, [{ ...rsi, active: false }], t1 + D);
  assert.equal(off.status[rsi.id], 'off');
  assert.equal(start(syncRoster(off.state, [{ ...rsi, activatedAt: t1 + 2 * D }], t1 + 2 * D)), t1 + 2 * D);
  assert.equal(syncRoster({ members: { [rsi.id]: { ...a.state.members[rsi.id], ended: 1 } } }, [rsi], t1 + D).status[rsi.id], 'ended');
});

test('관문: 과거 시험 통과한 것만 산다. 뉴스·급증은 바로, 예전 기준 결과는 다시 시험 (관문을 켰을 때)', () => {
  // 12/31 사장님: 지금은 관문을 끔 → 누구나 삼
  assert.equal(BACKTEST_GATE, false); assert.equal(gateOf(bt(rsi, '탈락'), rsi), 'ok'); assert.equal(gateOf(null, rsi), 'ok');
  assert.equal(gateOf(null, rsi, true), 'wait'); assert.equal(gateOf(bt(rsi, '통과'), rsi, true), 'ok');
  for (const v of ['탈락', '보류']) assert.equal(gateOf(bt(rsi, v), rsi, true), 'fail');
  const old = bt(rsi, '통과'); delete old.strategies[rsi.id].bt_v;
  assert.equal(gateOf(old, rsi, true), 'wait');
  for (const id of ['coin_news_fast_5m', 'coin_surge_now_5m']) {
    const m = missingMembers([], 0).find((p) => p.id === id);
    assert.equal(gateOf(null, m, true), 'ok'); assert.equal(gateOf(bt(m, '보류'), m, true), 'ok');
    const row = bt(m, '탈락'); delete row.strategies[id].bt_v;
    assert.equal(gateOf(row, m, true), 'fail', '급증 과거 시험 줄이 생기면 탈락일 때 멈춘다');
  }
});

test('명부: 통과 전에는 시작 안 하고, 도중에 탈락하면 새로 안 사는 구간을 남긴다', () => {
  let g = 'wait'; const gate = () => g; const id = rsi.id;
  const a = syncRoster({}, [rsi], T0, gate);
  assert.deepEqual([a.status[id], a.state.members[id]], ['waiting', undefined]);
  g = 'ok'; const b = syncRoster(a.state, [rsi], T0 + H, gate);
  assert.deepEqual([b.status[id], b.state.members[id].startAt], ['running', T0 + H]);
  g = 'fail'; const c = syncRoster(b.state, [rsi], T0 + 2 * H, gate); const c2 = syncRoster(c.state, [rsi], T0 + 3 * H, gate);
  assert.equal(c2.status[id], 'blocked'); assert.deepEqual(c2.state.members[id].noBuy, [{ from: T0 + 2 * H, to: null }]);
  c2.state.members[id].settled = true;
  g = 'ok'; const d = syncRoster(c2.state, [rsi], T0 + 5 * H, gate);
  assert.equal(d.status[id], 'running'); assert.deepEqual(d.state.members[id].noBuy, [{ from: T0 + 2 * H, to: T0 + 5 * H }]); assert.equal(d.state.members[id].settled, undefined);
});

test('안 사는 구간: 새로 안 사지만 들고 있던 것은 규칙대로 판다', () => {
  const c = fake(900, 3); const all = simulate(rsi.rules, c).trades;
  const held = all.find((t) => t.exitAt - t.entryAt > 3 * H);
  const from = held.entryAt + H; const to = from + 200 * H;
  const r = simulate(rsi.rules, c, { noBuy: [{ from, to }] }).trades;
  assert.deepEqual(r.find((t) => t.entryAt === held.entryAt), held);
  assert.equal(r.filter((t) => t.entryAt >= from && t.entryAt < to).length, 0);
  assert.ok(r.some((t) => t.entryAt >= to));
});

test('모의 판정: 거래 20번 또는 시작 뒤 2주, 통과는 평균·앞·뒤 절반 모두 플러스 + 20번', () => {
  const s0 = { startAt: T0, now: T0 + 3 * D };
  assert.equal(paperVerdict({ n: 0 }, s0).state, 'none');
  assert.equal(paperVerdict({ n: 5, net_mean: 1, first_half: 1, second_half: 1 }, s0).label, '판정 전 (3/14일 · 거래 5번)');
  // 12/31: 2주 전에는 거래 20번이어도 판정 안 함
  assert.equal(paperVerdict({ n: 20, net_mean: -1, first_half: -1, second_half: -1 }, s0).state, 'pending');
  const s14 = { startAt: T0, now: T0 + PAPER_MIN_DAYS * D };
  assert.equal(paperVerdict({ n: 20, net_mean: 0.3, first_half: 0.1, second_half: 0.5 }, s14).state, 'pass');
  assert.equal(paperVerdict({ n: 20, net_mean: 0.3, first_half: -0.1, second_half: 0.5 }, s14).state, 'fail');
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

test('내보낼 직원: 과거 시험 탈락(보류 아님)·팀장 목록, 들고 있는 것이 없고 켜져 있을 때만', async () => {
  const { retireList } = await import('../paper.mjs');
  const { RETIRE, PRESETS } = await import('../presets.mjs');
  const all = missingMembers([], 0);
  const [a, b, c, d] = all;
  const summary = { kind: 'coin', strategies: Object.fromEntries([[a, '탈락'], [b, '탈락'], [c, '보류']].map(([m, v]) => [m.id, { rules_key: rulesKeyOf(m.rules), bt_v: BT_VERSION, verdict: { verdict: v, why: '평균 -1%' } }])) };
  const status = { [a.id]: 'blocked', [b.id]: 'blocked', [c.id]: 'blocked', [d.id]: 'running' };
  const state = { members: { [b.id]: { last: { open: [{ coin: 'KRW-BTC' }] } } } };
  const out = retireList({ members: [a, b, c, d, { ...a, id: 'x', active: false }], status, state, btSummary: summary, manual: [{ id: d.id, why: '상한' }] });
  assert.deepEqual(out.map((r) => r.id), [a.id, d.id], 'b 는 들고 있어서 나중에, c 는 보류');
  assert.match(out[0].why, /과거 시험 탈락: 평균 -1%/);
  // ifPassed: 새 직원(c)이 통과했을 때만 d 를 내보낸다
  const cond = [{ id: d.id, why: '상한', ifPassed: c.id }];
  assert.deepEqual(retireList({ members: [c, d], status, state, btSummary: summary, manual: cond }).map((r) => r.id), [], 'c 가 보류면 d 는 그대로');
  const passSum = { ...summary, strategies: { ...summary.strategies, [c.id]: { ...summary.strategies[c.id], verdict: { verdict: '통과', why: '' } } } };
  assert.deepEqual(retireList({ members: [c, d], status, state, btSummary: passSum, manual: cond }).map((r) => r.id), [d.id], 'c 가 통과하면 d 를 내보냄');
  assert.deepEqual(retireList({ members: [{ ...c, active: false }, d], status, state, btSummary: passSum, manual: cond }).map((r) => r.id), [], 'c 가 꺼져 있으면 그대로');
  // 같은 직원(d)을 두 새 직원 중 누가 통과하든 내보냄 (12/31: RSI(2) 줄 + MACD 쌍둥이 줄)
  const two = [{ id: d.id, why: '상한 1', ifPassed: b.id }, { id: d.id, why: '상한 2', ifPassed: c.id }];
  assert.deepEqual(retireList({ members: [b, c, d], status, state, btSummary: passSum, manual: two }).map((r) => [r.id, r.why]), [[d.id, '상한 2']], 'b 는 탈락, c 통과 → 두 번째 줄로');
  for (const r of RETIRE) assert.ok(PRESETS.some((p) => p.id === r.id) && (!r.ifPassed || PRESETS.some((p) => p.id === r.ifPassed)), `없는 직원: ${r.id}`);
});

test('코인팀 이번 달 손익: 한국 시간 이번 달에 판 거래만, 꺼진 직원 몫도 팀 돈', async () => {
  const { teamMonth, kstMonthStart, TEAM_GOAL_KRW } = await import('../paper.mjs');
  const now = Date.UTC(2026, 11, 31, 3); // 한국 12/31 12시
  assert.equal(kstMonthStart(now), Date.UTC(2026, 10, 30, 15), '한국 12/1 0시');
  const t = teamMonth([
    { id: 'a', name: 'A', last: { month: '2026-12', month_n: 3, won_month: 25000, open: [{}] } },
    { id: 'b', name: 'B', last: { month: '2026-12', month_n: 1, won_month: -8000, open: [] } },
    { id: 'c', name: 'C', last: { month: '2026-11', month_n: 5, won_month: 99999 } }, // 지난달 계산 = 안 셈
    { id: 'd', name: 'D' },
  ], now);
  assert.deepEqual([t.month, t.won, t.n, t.open, t.goal], ['2026-12', 17000, 4, 1, TEAM_GOAL_KRW]);
  assert.deepEqual(t.top.map((x) => x.id), ['a', 'b']);
});

test('다시 켜기: 팀장이 끈 직원만 한 번, 사장님이 끈 직원·켜진 직원은 그대로', async () => {
  const { reviveList } = await import('../paper.mjs');
  const { REVIVE, PRESETS, RETIRE } = await import('../presets.mjs');
  const list = [
    { id: 'a', name: 'A', active: false, retiredAt: 1 }, // 팀장이 끔 → 켬
    { id: 'b', name: 'B', active: false }, // 사장님이 끔 → 그대로
    { id: 'c', name: 'C', active: false, retiredAt: 1, revivedAt: 2 }, // 이미 한 번 켬 → 그대로
    { id: 'd', name: 'D', active: true, retiredAt: 1 },
  ];
  assert.deepEqual(reviveList(list, ['a', 'b', 'c', 'd', 'x'].map((id) => ({ id, why: 'w' }))).map((r) => r.id), ['a']);
  assert.deepEqual(reviveList([...list, { id: 'e', name: 'E', active: false, retiredAt: 1 }], [{ id: '*', why: '전부' }, { id: 'e', why: '따로' }]).map((r) => [r.id, r.why]), [['a', '전부'], ['e', '따로']], '* = 팀장이 끈 직원 전부');
  for (const r of REVIVE) assert.ok(r.id === '*' || PRESETS.some((p) => p.id === r.id), `없는 직원: ${r.id}`);
  assert.deepEqual(RETIRE, [], '상한 없음 (12/31)');
});

test('웹 전략 3가지 판: 규칙표 검사 통과, 묶음마다 원본(①)이 있음', async () => {
  const { PRESETS } = await import('../presets.mjs');
  const web = PRESETS.filter((p) => p.id.startsWith('coin_web_'));
  assert.ok(web.length >= 6);
  const { validateRules } = await import('../rules.mjs');
  for (const p of web) assert.ok(validateRules(p.rules).ok, p.id);
  for (const g of new Set(web.map((p) => p.group))) assert.ok(web.some((p) => p.group === g && p.name.startsWith('①')), g);
});
