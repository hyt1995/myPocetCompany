// 급증 전략 과거 시험 (외부 연결 없음, 가짜 업비트)
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SURGE_COST, netPct } from '../backtest.mjs';
import { PRESETS } from '../presets.mjs';
import { SURGE, describeRules, hasBacktest, surgeBacktestable, validateRules } from '../rules.mjs';
import { scanSurge } from '../surge.mjs';
import { mergeSurgeSummary, reactionOf, reactionSummary, runSurgeCoin, surgeCalcDue, surgeSignalsFromCandles } from '../surgebt.mjs';
import { keptRows } from '../worker/src/backtest-cli.js';
import { readJson } from '../worker/src/data.js';
import { files } from '../worker/src/paths.js';
import { calcSurge, fetchSurgeCandles, loadSurgeCandles, surgeBtPaths } from '../worker/src/surge-backtest-cli.js';
import { surgeFetchDue } from '../worker/src/schedule.js';

const M = 60e3; const H = 3600e3; const D = 24 * H; const M5 = 5 * M;
const DAY0 = Date.UTC(2026, 11, 1);
const B = 2 * 288 + 60; // 사흘째 05:00 UTC (한국 14:00)

// 사흘치 5분봉: 평소 1봉 100만 원, 값 100. bursts = { 봉 번호: [거래대금, 종가] }
function series(bursts = {}, { days = 3, drop = [] } = {}) {
  const out = [];
  let prev = 100;
  for (let i = 0; i < days * 288; i += 1) {
    const [value, close] = bursts[i] || [1e6, prev];
    out.push({ time: DAY0 + i * M5, open: prev, high: Math.max(prev, close) * 1.001, low: Math.min(prev, close) * 0.999, close, volume: 1, value });
    prev = close;
  }
  return out.filter((_, i) => !drop.includes(i));
}
const pump = (b, extra = {}, base = 100) => ({ [b - 1]: [1.5e8, base * 1.01], [b]: [1.5e8, base * 1.02], [b + 1]: [1e6, base * 1.05], ...extra });

test('급증 다시 찾기: 노트북과 같은 기준 (2억·5배·1% 상승), 봉 끝 10초 뒤에 안 것으로', () => {
  const c = series(pump(B));
  const s = surgeSignalsFromCandles('AAA', c);
  assert.equal(s.length, 1);
  assert.equal(s[0].at, c[B].time + M5 + 10e3);
  assert.equal(s[0].won, 3e8); assert.equal(s[0].up, 2); assert.equal(s[0].x, 150); assert.equal(s[0].price, 102);
  assert.equal(surgeSignalsFromCandles('USDT', c).length, 0, '스테이블코인 제외');
  assert.equal(surgeSignalsFromCandles('AAA', series({ [B - 1]: [1.5e8, 99], [B]: [1.5e8, 98] })).length, 0, '내리며 터진 거래');
  assert.equal(surgeSignalsFromCandles('AAA', series({ [B - 1]: [0.8e8, 101], [B]: [0.8e8, 102] })).length, 0, '2억 미만');
  assert.equal(surgeSignalsFromCandles('AAA', series(pump(200))).length, 0, '앞 24시간 자료가 없는 첫날은 안 찾음');
  assert.equal(surgeSignalsFromCandles('AAA', series(pump(B), { drop: [B - 5, B - 4, B - 3] })).length, 1, '거래 없는 5분(봉 없음)이 있어도');
});

test('급증 다시 찾기: 6시간 동안 계속 급증이면 새 신호 아님 (scanSurge 와 같음)', () => {
  const again = (gap) => surgeSignalsFromCandles('AAA', series({ ...pump(B), ...pump(B + 36, {}, 105), ...pump(B + 36 + gap, {}, 105 * 1.05) })).length;
  assert.equal(again(70), 1, '마지막 급증 뒤 5시간 50분');
  assert.equal(again(73), 2, '6시간 5분 뒤 = 새 신호');
});

test('급증 다시 찾기 = 노트북 찾기(scanSurge)와 같은 판단 (같은 봉으로 만든 시세)', () => {
  for (const [burst, want] of [[1.5e8, 1], [0.8e8, 0]]) {
    const c = series({ [B - 1]: [burst, 101], [B]: [burst, 102] });
    const upTo = (j) => c.slice(0, j + 1);
    const acc = (j) => upTo(j).filter((k) => k.time >= Math.floor(c[j].time / D) * D).reduce((a, k) => a + k.value, 0);
    const acc24 = (j) => upTo(j).filter((k) => k.time >= c[j].time + M5 - D).reduce((a, k) => a + k.value, 0);
    const tk = (j) => [{ market: 'KRW-AAA', acc_trade_price: acc(j), acc_trade_price_24h: acc24(j), trade_price: c[j].close, trade_timestamp: c[j].time + M5 - 1000, signed_change_rate: 0 }];
    const a = scanSurge({}, tk(B - 2), c[B - 2].time + M5 + 5000);
    const live = scanSurge(a.log, tk(B), c[B].time + M5 + 5000).fresh.length;
    assert.equal(live, want); assert.equal(surgeSignalsFromCandles('AAA', c).length, want);
  }
});

test('신호 반응: 모의와 같은 때 사고(신호 뒤 처음 끝나는 봉 → 다음 봉 시가) 비용 뺀 %, ±3% 는 같은 봉이면 손해로', () => {
  const c = series(pump(B, { [B + 2]: [1e6, 104], [B + 13]: [1e6, 110] }));
  const s = surgeSignalsFromCandles('AAA', c)[0];
  const r = reactionOf(c, s);
  assert.equal(r.entryAt, c[B + 2].time); assert.equal(r.entry, 105, 'B+2 봉 시가 = B+1 종가');
  assert.equal(r.slip, Math.round((105 / 102 - 1) * 10000) / 100);
  assert.equal(r.r60, Math.round(netPct(105, c[B + 2 + 11].close, SURGE_COST) * 100) / 100);
  assert.equal(r.hit3, 'up'); assert.ok(r.hi60 > 4);
  assert.equal(reactionOf(c.slice(0, B + 2), s), null, '살 봉이 아직 없음');
  assert.equal(reactionOf(c.slice(0, B + 6), s).r60, null, '1시간 뒤 자료가 아직 없음');
  const both = series(pump(B, { [B + 2]: [1e6, 105] }));
  both[B + 2].high = 110; both[B + 2].low = 100;
  assert.equal(reactionOf(both, s).hit3, 'down');
  const sum = reactionSummary([{ ...s, ...r }], { from: DAY0, to: DAY0 + 3 * D });
  assert.equal(sum.n, 1); assert.equal(sum.r60.mean, r.r60); assert.equal(sum.by_day[0].n, 1, '그때 오늘 +2% → 10% 미만'); assert.equal(sum.hit3_up_pct, 100);
});

test('급증 전략 시험: 비교용(바로 사기)이 신호 반응과 같은 봉에서 사고, 시작 전 신호로는 안 삼', () => {
  const members = PRESETS.filter((p) => p.group === '급증').map((p) => ({ ...p, rules: validateRules(p.rules).rules }));
  assert.equal(members.length, 5);
  assert.ok(members.every((m) => surgeBacktestable(m.rules) && !hasBacktest(m.rules)));
  const c = series(pump(B, { [B + 2]: [1e6, 104], [B + 30]: [1e6, 98] }));
  const r = runSurgeCoin(members, 'AAA', c, { from: DAY0 + 2 * D });
  const now = r.trades.coin_surge_now_5m;
  assert.equal(now.length, 1); assert.equal(now[0].entryAt, r.reactions[0].entryAt); assert.equal(now[0].entry, r.reactions[0].entry);
  assert.equal(runSurgeCoin(members, 'AAA', c, { from: c[B + 3].time }).trades.coin_surge_now_5m[0].entryAt, c[B + 3].time, '시작 시각 뒤 봉에서 (신호 10분 안이라 아직 삼)');
  assert.equal(runSurgeCoin(members, 'AAA', c, { from: c[B + 5].time }).trades.coin_surge_now_5m.length, 0, '시작 전 신호가 10분 지나면 안 삼');
  assert.deepEqual(runSurgeCoin(members, 'AAA', series(), { from: DAY0 }).trades, {}, '신호 없으면 계산 안 함');
  // 뉴스로 사는 급증 전략은 시험 못 함, 악재에 파는 조건은 빼고 시험
  const news = { ...members[0].rules, entry: { logic: 'all', conditions: [...members[0].rules.entry.conditions, { indicator: 'news_good_min', op: '<=', value: 30 }] } };
  assert.equal(surgeBacktestable(validateRules(news).rules), false);
  const sellBad = { ...members[0].rules, exit: { ...members[0].rules.exit, logic: 'any', conditions: [{ indicator: 'news_bad_min', op: '<=', value: 15 }] } };
  assert.equal(surgeBacktestable(validateRules(sellBad).rules), true);
  assert.equal(surgeBacktestable(validateRules({ ...members[0].rules, coins: ['BTC'] }).rules), false);
  assert.match(describeRules(members[0].rules).join('\n'), /과거 시험: 최근 30일 업비트 5분봉에서 같은 기준으로 급증을 다시 찾아서/);
  assert.equal(SURGE, members[0].rules.coins[0]);
});

test('받을 때·계산할 때 판단, 일반 과거 시험이 급증 결과를 지우지 않음', () => {
  const now = DAY0 + 10 * D;
  assert.equal(surgeFetchDue({ now }), true, '처음');
  assert.equal(surgeFetchDue({ at: now - 2 * H, complete: true, now }), false);
  assert.equal(surgeFetchDue({ at: now - 2 * H, complete: false, now }), true, '다 못 받았으면 이어서');
  assert.equal(surgeFetchDue({ at: now - 21 * H, complete: true, lastFailAt: now - H, now }), false, '실패 6시간 안');
  const m = { id: 'coin_surge_now_5m', rules: validateRules(PRESETS.find((p) => p.id === 'coin_surge_now_5m').rules).rules };
  const meta = { at: now, coins: ['AAA'] };
  assert.equal(surgeCalcDue(null, null, [m]), false, '봉을 안 받았으면 안 함');
  assert.equal(surgeCalcDue(null, meta, [m]), true);
  const doc = mergeSurgeSummary(null, { rows: { [m.id]: { kind: 'surge', rules_key: JSON.stringify(m.rules), n: 0, verdict: { verdict: '보류' } } }, surge: { fetch_at: now }, members: [m], madeAt: 'x' });
  assert.equal(doc.kind, 'coin'); assert.equal(doc.full_at, 0, '일반 과거 시험은 아직 → 그것도 돌게');
  assert.equal(surgeCalcDue(doc, meta, [m]), false);
  assert.equal(surgeCalcDue(doc, { ...meta, at: now + H }, [m]), true, '새 봉');
  assert.equal(surgeCalcDue(doc, meta, [{ ...m, rules: { ...m.rules, exit: { ...m.rules.exit, stopLossPct: 4 } } }]), true, '규칙표 바뀜');
  const merged = mergeSurgeSummary({ kind: 'coin', made_at: 'y', strategies: { a: { n: 3 }, gone: { kind: 'surge' } } }, { rows: {}, surge: {}, members: [m], madeAt: 'x' });
  assert.deepEqual(Object.keys(merged.strategies), ['a'], '일반 결과는 두고, 없어진 급증 직원 결과는 지움');
  const reg = { id: 'r', rules: validateRules(PRESETS[0].rules).rules };
  assert.deepEqual(Object.keys(keptRows({ strategies: { r: {}, [m.id]: {}, old: {} } }, [reg, m])), ['r', m.id]);
});

// 가짜 업비트: 캔들 응답(최신이 앞, 200개, to 앞)
function fakeUpbit(byCoin) {
  const iso = (t) => new Date(t).toISOString().slice(0, 19);
  let calls = 0;
  const get = async (url) => {
    calls += 1;
    if (url.includes('/ticker/all')) return [...Object.keys(byCoin), 'USDT'].map((c) => ({ market: `KRW-${c}` }));
    const u = new URL(url);
    const coin = u.searchParams.get('market').slice(4);
    const to = Date.parse(u.searchParams.get('to'));
    return (byCoin[coin] || []).filter((c) => c.time < to).slice(-200).reverse().map((c) => ({
      candle_date_time_utc: iso(c.time), opening_price: c.open, high_price: c.high, low_price: c.low, trade_price: c.close, candle_acc_trade_volume: c.volume, candle_acc_trade_price: c.value,
    }));
  };
  return { get, calls: () => calls };
}

test('끝에서 끝까지: 5분봉 받기 → 급증 시험 → coin_summary.json (급증 직원 5줄 + 신호 반응), 다시 받으면 새 봉만', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'surgebt-'));
  const AAA = series(pump(B, { [B + 2]: [1e6, 104] }), { days: 4 });
  const BBB = series(pump(B + 100, { [B + 101]: [1e6, 99], [B + 102]: [1e6, 95] }), { days: 4 });
  const CCC = series({}, { days: 4 });
  const fake = fakeUpbit({ AAA, BBB, CCC });
  const now = DAY0 + 4 * D;
  const f = await fetchSurgeCandles({ now, dataDir, getUpbitJson: fake.get, sleepMs: 0 });
  assert.equal(f.total, 3); assert.equal(f.complete, true, '테더는 뺌');
  assert.equal(loadSurgeCandles(dataDir, 'AAA').length, AAA.length);
  assert.equal(loadSurgeCandles(dataDir, 'AAA')[B].value, 1.5e8, '거래대금(원)까지 저장');
  const r = await calcSurge({ now, dataDir, log: () => {} });
  assert.match(r.message, /신호 2번/);
  const doc = readJson(files(dataDir).backtest, null);
  const surgeRows = Object.values(doc.strategies).filter((s) => s.kind === 'surge');
  assert.equal(surgeRows.length, 5);
  assert.ok(surgeRows.every((s) => s.rules_key && s.verdict.verdict === '보류'), '30일·거래 100번 전이면 보류');
  assert.equal(doc.strategies.coin_surge_now_5m.n, 3, 'BBB 는 손절 뒤 신호 10분 안이라 한 번 더 삼 (모의와 같은 동작)');
  assert.equal(doc.surge.signals, 2); assert.equal(doc.surge.coins_used, 3); assert.equal(doc.surge.reaction.coins, 2);
  assert.equal(doc.surge.fetch_at, now);
  assert.ok(doc.strategies.coin_surge_now_5m.base_n > 0, '대조군');
  const before = fake.calls();
  await fetchSurgeCandles({ now: now + 30 * M, dataDir, getUpbitJson: fake.get, sleepMs: 0 });
  assert.ok(fake.calls() - before <= 1 + 3 * 2, '두 번째부터는 코인마다 새 봉 요청 한두 번');
  assert.equal(readJson(surgeBtPaths(dataDir).meta, null).at, now + 30 * M);
  await assert.rejects(() => calcSurge({ now, dataDir: mkdtempSync(join(tmpdir(), 'surgebt-')), log: () => {} }), /안 받았어요/);
});
