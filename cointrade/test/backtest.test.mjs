// 코인 규칙표 과거 시험 테스트 (외부 연결 없음)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backtestStrategy, holdCompare, luckOf, netPct, regimesOf, roundTripCostPct, runBacktest, summarizeTrades, verdictOf, avgHoldHours, baselineRules } from '../backtest.mjs';
import { checkCondition } from '../indicators.mjs';
import { PRESETS } from '../presets.mjs';
import { INDICATORS } from '../rules.mjs';
import { dropOpenCandle, fetchUpbitCandles, upbitRowsToCandles } from '../worker/src/candles.js';

const H = 3600e3;
const T0 = Date.UTC(2026, 0, 1);

// 결정적 가짜 시세 (사인파 + 추세 + 잡음)
function fake(n, seed = 1) {
  let x = seed;
  const rnd = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  const out = [];
  let p = 100;
  for (let i = 0; i < n; i += 1) {
    const open = p;
    p = Math.max(1, p * (1 + Math.sin(i / 9) * 0.01 + (rnd() - 0.5) * 0.02));
    out.push({ time: T0 + i * H, open, high: Math.max(open, p) * (1 + rnd() * 0.005), low: Math.min(open, p) * (1 - rnd() * 0.005), close: p, volume: 100 + rnd() * 300 + (i % 37 === 0 ? 2000 : 0) });
  }
  return out;
}

test('봉 번호로 확인한 결과 = 그 봉까지 잘라서 확인한 결과 (미래를 안 본다)', () => {
  const candles = fake(400, 7);
  for (const p of PRESETS) {
    const conds = [...p.rules.entry.conditions, ...(p.rules.exit.conditions || [])];
    for (const cond of conds) {
      if (INDICATORS[cond.indicator].feature) continue; // 봉 밖의 자료는 flow.test.mjs
      const cache = new Map();
      for (const t of [5, 30, 61, 150, 201, 260, 399]) {
        const a = checkCondition(candles, cond, cache, t);
        const b = checkCondition(candles.slice(0, t + 1), cond);
        assert.equal(a, b, `${p.id} ${cond.indicator} t=${t}`);
      }
    }
  }
});

test('비용: 업비트 수수료 0.05% + 체결 손해 0.05% (한쪽) → 왕복 약 0.2%', () => {
  assert.ok(Math.abs(roundTripCostPct() - 0.1999) < 0.001);
  assert.ok(Math.abs(netPct(100, 104) - 3.79) < 0.01);
});

test('다음 봉 시가에 사고, 손절이 익절보다 먼저 (같은 봉이면 손절), 갭이면 시가에', () => {
  const rules = {
    timeframe: '1h',
    entry: { logic: 'all', conditions: [{ indicator: 'price', op: '>', value: 105 }] },
    exit: { stopLossPct: 2, takeProfitPct: 4 },
  };
  const c = (i, o, h, l, cl) => ({ time: T0 + i * H, open: o, high: h, low: l, close: cl, volume: 1 });
  // 봉1 종가 106 → 봉2 시가 107 에 삼. 봉2: 저가 104.8 (손절가 104.86 아래) + 고가 112 → 손절
  let t = runBacktest(rules, [c(0, 100, 101, 99, 100), c(1, 100, 106, 100, 106), c(2, 107, 112, 104.8, 110), c(3, 110, 111, 109, 110)], { cost: { feePct: 0, slipPct: 0 } });
  assert.equal(t[0].entry, 107);
  assert.equal(t[0].reason, '손절');
  assert.ok(Math.abs(t[0].exit - 104.86) < 1e-9);
  // 익절: 봉3 고가 111.5 ≥ 111.28
  t = runBacktest(rules, [c(0, 100, 101, 99, 100), c(1, 100, 106, 100, 106), c(2, 107, 108, 106, 107), c(3, 107, 111.5, 106, 111)], { cost: { feePct: 0, slipPct: 0 } });
  assert.equal(t[0].reason, '익절');
  assert.ok(Math.abs(t[0].net - 4) < 1e-9);
  // 갭 하락: 봉3 시가 100 (손절가 104.86 아래) → 시가 100 에 판다
  t = runBacktest(rules, [c(0, 100, 101, 99, 100), c(1, 100, 106, 100, 106), c(2, 107, 108, 106, 107), c(3, 100, 101, 99, 100)], { cost: { feePct: 0, slipPct: 0 } });
  assert.equal(t[0].exit, 100);
});

test('최대 보유시간·청산 조건은 봉 종가 확인 → 다음 봉 시가, 끝까지 들고 있던 것은 거래로 안 친다', () => {
  const rules = {
    timeframe: '1h',
    entry: { logic: 'all', conditions: [{ indicator: 'price', op: '>', value: 105 }] },
    exit: { stopLossPct: 50, maxHoldHours: 2 },
  };
  const c = (i, o, cl) => ({ time: T0 + i * H, open: o, high: Math.max(o, cl), low: Math.min(o, cl), close: cl, volume: 1 });
  const t = runBacktest(rules, [c(0, 100, 106), c(1, 106, 106), c(2, 106, 106), c(3, 108, 108), c(4, 109, 109)], { cost: { feePct: 0, slipPct: 0 } });
  // 봉0 종가 106 → 봉1 시가 106 삼. 봉2 끝 = 2시간 → 봉3 시가 108 판다. 봉3 종가 108>105 → 봉4 시가 삼 → 끝까지 보유 (안 셈)
  assert.equal(t.length, 1);
  assert.equal(t[0].reason, '최대 보유시간');
  assert.equal(t[0].exit, 108);
});

test('요약: 앞·뒤 절반은 기간 가운데로, 판정은 거래 100번 + 평균·앞·뒤 모두 플러스', () => {
  const tr = (h, net) => ({ entryAt: T0 + h * H, net });
  const s = summarizeTrades([tr(0, 1), tr(1, -0.5), tr(8, 0.4), tr(9, 0.2)], { from: T0, to: T0 + 10 * H });
  assert.equal(s.n, 4);
  assert.equal(s.first_half, 0.25);
  assert.equal(s.second_half, 0.3);
  assert.equal(s.max_dd, -0.5);
  assert.equal(verdictOf(s).verdict, '보류');
  assert.equal(verdictOf({ ...s, n: 120 }).verdict, '통과');
  assert.equal(verdictOf({ ...s, n: 120, second_half: -0.1 }).verdict, '탈락');
});

test('업비트 캔들: 최신이 앞인 응답을 시간순으로, 200개씩 거꾸로 받고, 있는 건 다시 안 받는다', async () => {
  const all = [];
  for (let i = 0; i < 450; i += 1) all.push(T0 + i * H);
  const row = (t) => ({ candle_date_time_utc: new Date(t).toISOString().slice(0, 19), opening_price: 1, high_price: 2, low_price: 0.5, trade_price: 1.5, candle_acc_trade_volume: 3 });
  const urls = [];
  const getJson = async (url) => {
    urls.push(url);
    const to = Date.parse(decodeURIComponent(url.match(/to=([^&]+)/)[1]));
    return all.filter((t) => t < to).slice(-200).reverse().map(row);
  };
  assert.deepEqual(upbitRowsToCandles([row(T0 + H), row(T0)]).map((c) => c.time), [T0, T0 + H]);
  const got = await fetchUpbitCandles('KRW-BTC', '1h', { since: T0, until: T0 + 450 * H, getJson, sleepMs: 0 });
  assert.equal(got.length, 450);
  assert.ok(urls[0].startsWith('https://api.upbit.com/v1/candles/minutes/60?market=KRW-BTC&count=200&to='));
  urls.length = 0;
  const again = await fetchUpbitCandles('KRW-BTC', '1h', { since: T0, until: T0 + 452 * H, getJson, have: got, sleepMs: 0 });
  assert.equal(again.length, 450);
  assert.equal(urls.length, 1, '최근 뒤쪽만 한 번 더');
  assert.equal(dropOpenCandle(got, '1h', T0 + 449 * H + 10).length, 449);
});

test('대조군: 언제나 사고 손절·익절은 같고 평균 보유시간에 판다, 최근 1년 평균은 마지막 365일에 산 거래만', () => {
  const p = PRESETS[0];
  assert.equal(baselineRules(p.rules, null), null);
  const b = baselineRules(p.rules, 24);
  assert.deepEqual(b.exit, { stopLossPct: p.rules.exit.stopLossPct, takeProfitPct: p.rules.exit.takeProfitPct, maxHoldHours: 24 });
  assert.equal(avgHoldHours([{ entryAt: 0, exitAt: 3 * H }, { entryAt: 0, exitAt: 6 * H }], '1h'), 5);
  assert.equal(avgHoldHours([], '1h'), null);
  const c = fake(1500, 3);
  const r = backtestStrategy(p.rules, { BTC: c });
  const nets = runBacktest(baselineRules(p.rules, r.hold_h), c).map((t) => t.net);
  assert.equal(r.base_n, nets.length);
  assert.ok(r.base_n > r.n, '대조군은 쉬지 않고 사므로 거래가 더 많다');
  assert.equal(r.recent_n, r.n, '1500시간은 1년 안');
});

test('일봉 후보: 사고파는 날이 규칙 그대로 (28일 전보다 비싸짐 → 다음 날 시가에 삼)', () => {
  const p = PRESETS.find((x) => x.id === 'coin_mom28_1d');
  const px = (i) => (i < 40 ? 100 - i * 0.1 : i < 60 ? 96 + (i - 40) * 2 : 134 - (i - 60) * 2);
  const c = Array.from({ length: 100 }, (_, i) => ({ time: T0 + i * 24 * H, open: px(i), high: px(i) + 0.01, low: px(i) - 0.01, close: px(i), volume: 1 }));
  const t = runBacktest(p.rules, c);
  assert.equal(t.length, 1);
  const cross = c.findIndex((x, i) => i >= 29 && c[i - 1].close <= c[i - 29].close && x.close > c[i - 28].close);
  assert.equal(t[0].entryAt, c[cross + 1].time);
  assert.equal(t[0].entry, c[cross + 1].open);
});

test('그냥 보유 비교: 마지막 돈의 배수와 낙폭, 들고 있는 것 포함', () => {
  const D = 24 * H; const px = [100, 200, 50, 100, 150];
  const c = px.map((p, i) => ({ time: T0 + i * D, open: p, high: p, low: p, close: p, volume: 1 }));
  const free = { feePct: 0, slipPct: 0 };
  const trades = [{ entryAt: c[0].time, exitAt: c[1].time, entry: 100, exit: 200, net: 100 }];
  const open = { entryAt: c[3].time, entry: 100, last: 150, net: 50 };
  assert.deepEqual(holdCompare([{ candles: c, trades, open }], free), { rule_x: 3, hold_x: 1.5, rule_dd: 0, hold_dd: -75, beat_n: 1, coins: 1 });
  assert.equal(holdCompare([], free), null);
});

test('판정: 아무 때나 산 것·그냥 보유를 못 이기면 탈락하고 이유를 적는다', () => {
  const s = { n: 120, net_mean: 1, first_half: 1, second_half: 1 };
  assert.equal(verdictOf({ ...s, base_mean: 0.5, hold: { rule_x: 3, hold_x: 2 } }).verdict, '통과');
  assert.match(verdictOf({ ...s, base_mean: 1.5 }).why, /아무 때나/);
  const v = verdictOf({ ...s, base_mean: 0, hold: { rule_x: 2, hold_x: 5 } });
  assert.equal(v.verdict, '탈락'); assert.match(v.why, /그냥 보유\(5배\)/);
  // 12/31: 최근 1년도 돈을 벌어야 (12번 이상·플러스)
  assert.equal(verdictOf({ ...s, recent_n: 30, recent_mean: 0.4 }).verdict, '통과');
  assert.match(verdictOf({ ...s, recent_n: 30, recent_mean: -0.2 }).why, /최근 1년 돈을 못 벎 \(30번, 평균 -0.2%/);
  assert.equal(verdictOf({ ...s, recent_n: 5, recent_mean: 3 }).verdict, '탈락', '최근 1년 거래가 너무 적음');
  assert.equal(verdictOf({ ...s, recent_n: 0, recent_mean: null }).verdict, '탈락');
});

test('구간별·운 보정: 산 해로 나누고, 같은 주 거래는 한 덩어리, 많이 시험할수록 기준이 높다', () => {
  const tr = (ms, net) => ({ entryAt: ms, net });
  assert.deepEqual(regimesOf([tr(Date.UTC(2021, 5), 2), tr(Date.UTC(2022, 5), -1), tr(Date.UTC(2024, 5), 3)]), { bull21: { n: 1, mean: 2 }, bear22: { n: 1, mean: -1 }, after23: { n: 1, mean: 3 } });
  const W = 7 * 24 * H; const xs = Array.from({ length: 40 }, (_, i) => tr(T0 + i * W, i % 2 ? 3 : -1));
  const a = luckOf(xs, 1); assert.ok(Math.abs(a.need - 1.64) < 0.02); assert.ok(Math.abs(luckOf(xs, 50).need - 3.09) < 0.02);
  const five = luckOf(xs.flatMap((t) => [t, t, t, t, t]), 1);
  assert.equal(five.t, a.t, '같은 주에 같은 거래를 5번 했다고 증거가 5배가 되지 않는다');
  assert.equal(luckOf(xs.slice(0, 3)).ok, false);
});

test('신고가 추세: 이번 봉까지 N봉 최고 종가면 사고, 가운데 아래면 판다', () => {
  const p = PRESETS.find((x) => x.id === 'coin_donchian20_1d');
  const px = (i) => (i < 30 ? 100 : i < 50 ? 100 + (i - 29) * 2 : 140 - (i - 49) * 3);
  const c = Array.from({ length: 70 }, (_, i) => ({ time: T0 + i * 24 * H, open: px(i), high: px(i), low: px(i), close: px(i), volume: 1 }));
  const t = runBacktest(p.rules, c.map((k, i) => (i < 20 ? { ...k, close: 101 - i * 0.01, open: 101 } : k)));
  assert.equal(t.length, 1); assert.equal(t[0].reason, '청산 조건'); assert.ok(t[0].net > 10);
});
