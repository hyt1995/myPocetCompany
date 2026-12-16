// 국내 주식 매매 순수 로직 테스트: npm run test:stocktrade

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyBuy, applySell, decideExits, decideTick, entryContext, equityOf, exitReason, isIntradayToday, marketContext, moodSizing, newLedger, reasonKey, resolveUniverse, riskBlock, riskToday, tallyDay, weekdaysBetween } from '../engine.mjs';
import { PRESETS, STARTER_PRESETS, checkLiveOrder, describeRules, floorTick, isOnTick, tickSize, tradeCosts, validateRules } from '../protocol.mjs';
import { sign, verify } from '../signing.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const MON = '2026-12-14';
const rules = (patch = {}) => {
  const r = JSON.parse(JSON.stringify(PRESETS[0].rules));
  for (const [g, v] of Object.entries(patch)) r[g] = { ...r[g], ...v };
  return r;
};

test('기본 직원 규칙표는 전부 검사를 통과하고 사람 말 설명이 나온다', () => {
  for (const p of PRESETS) {
    const v = validateRules(p.rules);
    assert.ok(v.ok, `${p.name}: ${v.problems.join(' ')}`);
    assert.ok(describeRules(v.rules).length >= 5);
  }
});

test('규칙표 엄격 검사: 모르는 칸·범위 밖·앞뒤가 안 맞으면 실패', () => {
  assert.match(validateRules(rules({ filters: { leverage: 2 } })).problems.join(), /모르는 칸: filters.leverage/);
  assert.match(validateRules(rules({ sizing: { perTradeKrw: 10 } })).problems.join(), /perTradeKrw/);
  assert.match(validateRules(rules({ filters: { minChangePct: 10, maxChangePct: 5 } })).problems.join(), /minChangePct/);
  assert.match(validateRules(rules({ exit: { closeAt: null } })).problems.join(), /단타/);
  assert.match(validateRules(rules({ universe: { source: 'fixed' } })).problems.join(), /symbols/);
  assert.ok(validateRules(rules({ universe: { source: 'fixed', symbols: ['005930'] } })).ok);
  assert.match(validateRules({ ...rules(), extra: {} }).problems.join(), /모르는 묶음/);
});

test('호가 단위·비용', () => {
  assert.equal(tickSize(1999), 1);
  assert.equal(tickSize(15000), 10);
  assert.equal(tickSize(60000), 100);
  assert.equal(tickSize(700000), 1000);
  assert.equal(floorTick(61234), 61200);
  assert.ok(isOnTick(61200));
  assert.ok(!isOnTick(61250));
  assert.deepEqual(tradeCosts('sell', 10000, 100), { fee: 150, tax: 2000 });
  assert.deepEqual(tradeCosts('buy', 10000, 100), { fee: 150, tax: 0 });
});

test('평일 수 세기', () => {
  assert.equal(weekdaysBetween('2026-12-11', '2026-12-14'), 1); // 금 → 월
  assert.equal(weekdaysBetween(MON, MON), 0);
  assert.equal(weekdaysBetween(MON, '2026-12-17'), 3);
});

const market = (over = {}) => ({
  stock: {
    at: at(MON, '10:00'),
    mood: { score: 60 },
    candidates: [
      { symbol: '111111', name: '가', price: 10500, changePct: 5, warnings: [] },
      { symbol: '222222', name: '나', price: 20000, changePct: 25, warnings: [] },
      { symbol: '333333', name: '다', price: 5000, changePct: 4, warnings: ['투자주의'] },
      { symbol: '444444', name: '라', price: 8000, changePct: 6, warnings: [] },
    ],
    rankings: { amount: [], gainers: [], losers: [] },
  },
  brief: { at: at(MON, '08:50'), id: 'b1', stock: { watch: [{ symbol: '444444', name: '라' }], avoid: [{ symbol: '111111' }] } },
  ...over,
});
const quotes = new Map([
  ['111111', { price: 10500 }],
  ['222222', { price: 20000 }],
  ['333333', { price: 5000 }],
  ['444444', { price: 8160 }],
]);

test('살 종목: 후보 순서대로, 너무 오른 것·유의·AI 피할 종목은 건너뛴다', () => {
  const r = rules({ universe: { max: 4 } });
  const d = decideTick({ rules: r, ledger: newLedger(10_000_000), positions: [], quotes, market: market(), nowMs: at(MON, '10:05') });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['444444']);
  assert.equal(d.buys[0].changePct, 8.12);
  const why = Object.fromEntries(d.skipped.map((s) => [s.symbol, s.why]));
  assert.match(why['111111'], /AI 피할 종목/);
  assert.match(why['222222'], /범위/);
  assert.match(why['333333'], /유의사항/);
  // 200만원 / 8,170원(+0.1% 올림) = 244주
  assert.equal(d.buys[0].qty, 244);
});

test('새로 사지 않는 경우: 시간 밖, 분위기 낮음, 자료 오래됨, 오늘 AI 분석 없음', () => {
  const base = { rules: rules(), ledger: newLedger(1e7), positions: [], quotes };
  assert.match(decideTick({ ...base, market: market(), nowMs: at(MON, '14:00') }).notes.join(), /사는 시간/);
  const low = market();
  low.stock.mood.score = 30;
  assert.match(decideTick({ ...base, market: low, nowMs: at(MON, '10:05') }).notes.join(), /분위기 30/);
  assert.match(decideTick({ ...base, market: market(), nowMs: at(MON, '12:00') }).notes.join(), /오래돼서/);
  const r2 = rules({ universe: { source: 'market_watch' }, filters: { maxDataAgeMin: 240 } });
  const old = market({ brief: { at: at('2026-12-11', '16:20'), stock: { watch: [] } } });
  assert.match(decideTick({ ...base, rules: r2, market: old, nowMs: at(MON, '10:05') }).notes.join(), /AI 분석이 아직/);
});

test('AI 지켜볼 종목 직원은 brief.stock.watch 에서 고른다', () => {
  const r = rules({ universe: { source: 'market_watch' }, filters: { maxDataAgeMin: 240 } });
  const u = resolveUniverse(r, market(), at(MON, '10:05'));
  assert.deepEqual(u.map((x) => x.symbol), ['444444']);
  assert.equal(u[0].base, 8000 / 1.06);
  // 장 전(08:30) 자료로는 전일 종가를 거꾸로 구하지 않는다
  const pre = market();
  pre.stock.at = at(MON, '08:30');
  assert.equal(resolveUniverse(r, pre, at(MON, '09:05'))[0].base, null);
});

test('팔기: 목표·손절·트레일링·단타 정리·보유일', () => {
  const pos = { symbol: '444444', avgPrice: 10000, peak: 10000, entryDay: MON, entryAt: at(MON, '10:00') };
  const r = rules();
  assert.match(exitReason(pos, 10400, r, at(MON, '11:00')), /목표 이익/);
  assert.match(exitReason(pos, 9750, r, at(MON, '11:00')), /손절/);
  assert.equal(exitReason(pos, 10100, r, at(MON, '11:00')), null);
  assert.match(exitReason(pos, 10100, r, at(MON, '15:10')), /단타 정리/);
  const swing = rules({ exit: { takeProfitPct: 8, stopLossPct: 4, trailingStopPct: 3, closeAt: '15:10', maxHoldDays: 3 } });
  assert.match(exitReason({ ...pos, peak: 10700 }, 10370, swing, at(MON, '11:00')), /최고가/);
  assert.equal(exitReason(pos, 10100, swing, at(MON, '15:10')), null);
  assert.match(exitReason(pos, 10100, swing, at('2026-12-17', '15:10')), /최대 보유 3거래일/);
});

test('모의 체결: 수수료·세금·손익이 장부에 맞게', () => {
  let ledger = newLedger(10_000_000);
  const b = applyBuy(ledger, { symbol: '444444', name: '라', price: 10000, qty: 100 }, at(MON, '10:00'));
  assert.equal(b.position.avgPrice, 10010); // 10,000 × 1.001 = 10,010 (호가 10원)
  assert.equal(b.trade.fee, 150);
  ledger = b.ledger;
  assert.equal(ledger.cash, 10_000_000 - 1_001_000 - 150);
  assert.equal(ledger.newToday, 1);
  const s = applySell(ledger, b.position, 10500, at(MON, '11:00'), '목표 이익');
  assert.equal(s.trade.price, 10480); // 10,500 × 0.999 = 10,489.5 → 10,480
  assert.equal(s.trade.fee, 157);
  assert.equal(s.trade.tax, 2096);
  assert.equal(s.trade.pnl, 1_048_000 - 157 - 2096 - (1_001_000 + 150));
  assert.equal(s.ledger.cash, 10_000_000 + s.trade.pnl);
  assert.equal(s.ledger.wins, 1);
  assert.equal(equityOf(s.ledger, []).returnPct, Math.round((s.trade.pnl / 1e7) * 10000) / 100);
});

test('실제 주문 검사·서명', () => {
  assert.deepEqual(checkLiveOrder({ symbol: '005930', side: 'buy', quantity: 1, orderType: 'MARKET' }), []);
  assert.match(checkLiveOrder({ symbol: '5930', side: 'buy', quantity: 1, orderType: 'MARKET' }).join(), /6자리/);
  assert.match(checkLiveOrder({ symbol: '005930', side: 'buy', quantity: 1, orderType: 'LIMIT', price: 61250 }).join(), /호가 단위/);
  assert.match(checkLiveOrder({ symbol: '005930', side: 'buy', quantity: 0.5, orderType: 'MARKET' }).join(), /수량/);
  const c = { type: 'live_order', symbol: '005930', side: 'buy', quantity: 3, orderType: 'LIMIT', price: 61200, createdAt: 1, expiresAt: 2 };
  const signed = { ...c, signature: sign(c, 'cmd1', 's3cret') };
  assert.ok(verify(signed, 'cmd1', 's3cret'));
  assert.ok(!verify({ ...signed, quantity: 30 }, 'cmd1', 's3cret'));
  assert.ok(!verify(signed, 'cmd2', 's3cret'));
  assert.ok(!verify(signed, 'cmd1', ''));
});

test('산 그때의 판단 재료: 등락률·AI 지켜볼 종목·후보 순위가 체결 context 에 남는다 (개선 루프 재료)', () => {
  const r = rules({ universe: { max: 4 } });
  const m = market();
  const d = decideTick({ rules: r, ledger: newLedger(1e7), positions: [], quotes, market: m, nowMs: at(MON, '10:05') });
  const b = d.buys[0];
  assert.equal(b.inWatch, true);
  assert.equal(b.candRank, 4);
  const ctx = entryContext(marketContext(m, at(MON, '10:05')), b, r.universe.source);
  assert.deepEqual(ctx, { stockMood: 60, stockAgeMin: 5, briefId: 'b1', why: b.reason, changePct: 8.12, inWatch: true, candRank: 4, sizePct: 100, source: 'market_candidates' });
  const { position } = applyBuy(newLedger(1e7), b, at(MON, '10:05'), ctx);
  const sold = applySell(newLedger(1e7), position, 8000, at(MON, '10:30'), '손절 2.5%');
  assert.equal(sold.trade.entryContext.changePct, 8.12);
});

test('하루 못 산 이유 횟수: 숫자를 지워 같은 이유끼리 모으고, 날이 바뀌면 새로 센다', () => {
  assert.equal(reasonKey('등락률 3.2% (범위 3~15% 밖)'), '등락률 #% (범위 #~#% 밖)');
  const dec = { notes: ['주식 분위기 40 < 45 이라 새로 사지 않음'], skipped: [{ why: '등락률 20% (범위 3~15% 밖)' }, { why: '현재가 없음' }] };
  let s = tallyDay(null, dec, MON);
  s = tallyDay(s, { notes: ['주식 분위기 41 < 45 이라 새로 사지 않음'], skipped: [{ why: '등락률 18.5% (범위 3~15% 밖)' }] }, MON);
  assert.equal(s.ticks, 2);
  assert.equal(s.notes['주식 분위기 # < # 이라 새로 사지 않음'], 2);
  assert.equal(s.skipped['등락률 #% (범위 #~#% 밖)'], 2);
  assert.equal(s.skipped['현재가 없음'], 1);
  const next = tallyDay(s, { notes: [], skipped: [] }, '2026-12-15');
  assert.deepEqual(next, { day: '2026-12-15', ticks: 1, notes: {}, skipped: {} });
});

// ---------------------------------------------------------------- 단계 B (2026-12-16): 금액 조절·손실 차단기·재매수 금지·장 전 자료

test('단계 B 선택 칸: 없으면 예전 규칙표 그대로 통과, 있으면 엄격 검사', () => {
  const old = validateRules(rules());
  assert.ok(old.ok);
  assert.equal(old.rules.risk, undefined);
  assert.equal(old.rules.entry.noReentryAfterStop, undefined);
  const r = rules({ sizing: { moodSteps: [{ min: 30, pct: 50 }, { min: 45, pct: 100 }] }, entry: { noReentryAfterStop: false } });
  r.risk = { dailyLossStopPct: 1, maxConsecutiveLosses: 2 };
  const v = validateRules(r);
  assert.ok(v.ok, v.problems.join());
  assert.deepEqual(v.rules.sizing.moodSteps, [{ min: 30, pct: 50 }, { min: 45, pct: 100 }]);
  assert.match(validateRules({ ...r, risk: { leverage: 1 } }).problems.join(), /모르는 칸: risk.leverage/);
  assert.match(validateRules({ ...r, risk: { dailyLossStopPct: 50 } }).problems.join(), /dailyLossStopPct/);
  assert.match(validateRules(rules({ sizing: { moodSteps: [{ min: 45, pct: 100 }, { min: 30, pct: 50 }] } })).problems.join(), /커지는 순서/);
  assert.match(validateRules(rules({ sizing: { moodSteps: [{ min: 30, pct: 50, x: 1 }] } })).problems.join(), /\{min, pct\}/);
  assert.match(validateRules(rules({ sizing: { moodSteps: [] } })).problems.join(), /moodSteps/);
  assert.ok(validateRules(rules({ sizing: { moodSteps: null } })).ok);
  assert.ok(validateRules({ ...rules(), risk: null }).ok);
  const text = describeRules(v.rules).join(' ');
  assert.match(text, /30점 미만이면 안 삼/);
  assert.match(text, /45점 이상 100%/);
  assert.match(text, /손실 차단기/);
  assert.doesNotMatch(text, /다시 사지 않아요/);
  assert.match(describeRules(old.rules).join(' '), /다시 사지 않아요/);
});

test('기본 직원: 처음 3명만 자동 생성, 대조군·금액 조절은 [+ 직원 추가]용', () => {
  assert.deepEqual(STARTER_PRESETS.map((p) => p.id), ['stk-theme-leader', 'stk-ai-watch', 'stk-early-trend']);
  const ctl = PRESETS.find((p) => p.id === 'stk-theme-control');
  const theme = PRESETS[0].rules;
  assert.equal(ctl.rules.filters.stockMoodMin, null);
  assert.deepEqual({ ...ctl.rules.filters, stockMoodMin: 45 }, theme.filters);
  assert.deepEqual(ctl.rules.exit, theme.exit);
  const ms = PRESETS.find((p) => p.id === 'stk-theme-mood-size');
  assert.deepEqual(ms.rules.sizing.moodSteps, [{ min: 30, pct: 50 }, { min: 45, pct: 100 }]);
});

test('분위기 금액 조절: 가장 낮은 칸 미만은 안 삼, 구간마다 금액 비율', () => {
  const sz = { perTradeKrw: 2e6, maxPositions: 3, moodSteps: [{ min: 30, pct: 50 }, { min: 45, pct: 100 }] };
  assert.match(moodSizing(sz, 29).block, /29 < 30/);
  assert.equal(moodSizing(sz, 30).pct, 50);
  assert.equal(moodSizing(sz, 44).pct, 50);
  assert.equal(moodSizing(sz, 45).pct, 100);
  assert.match(moodSizing(sz, null).block, /몰라/);
  assert.equal(moodSizing({ perTradeKrw: 2e6 }, null).pct, 100);

  const r = rules({ universe: { max: 4 }, filters: { stockMoodMin: null }, sizing: { moodSteps: sz.moodSteps } });
  const m = market();
  m.stock.mood.score = 32; // 12/16 같은 날
  const d = decideTick({ rules: r, ledger: newLedger(1e7), positions: [], quotes, market: m, nowMs: at(MON, '10:05') });
  assert.equal(d.buys[0].qty, 122); // 100만원 / 8,170원 = 122주 (원래 244주의 절반)
  assert.equal(d.buys[0].sizePct, 50);
  assert.match(d.buys[0].reason, /분위기 금액 50%/);
  m.stock.mood.score = 25;
  assert.match(decideTick({ rules: r, ledger: newLedger(1e7), positions: [], quotes, market: m, nowMs: at(MON, '10:05') }).notes.join(), /금액 조절/);
});

test('장 전 자료(08:30)로는 09:05 에 새로 사지 않는다 — 오늘 장중 자료가 오면 산다', () => {
  const r = rules({ universe: { max: 4 }, entry: { windowStart: '09:05' } });
  const m = market();
  m.stock.at = at(MON, '08:30');
  const d = decideTick({ rules: r, ledger: newLedger(1e7), positions: [], quotes, market: m, nowMs: at(MON, '09:05') });
  assert.equal(d.buys.length, 0);
  assert.match(d.notes.join(), /장 전 자료/);
  assert.equal(isIntradayToday(m.stock, at(MON, '09:05')), false);
  m.stock.at = at(MON, '09:10');
  assert.equal(isIntradayToday(m.stock, at(MON, '09:15')), true);
  assert.equal(decideTick({ rules: r, ledger: newLedger(1e7), positions: [], quotes, market: m, nowMs: at(MON, '09:15') }).buys.length, 1);
});

test('손절한 종목은 그날 다시 사지 않고, 다음 날은 산다 (12/16 플리토)', () => {
  const r = rules({ universe: { max: 4 } });
  const m = market();
  let ledger = newLedger(1e7);
  const b = applyBuy(ledger, { symbol: '444444', name: '라', price: 8160, qty: 100 }, at(MON, '09:30'));
  const s = applySell(b.ledger, b.position, 7900, at(MON, '09:50'), '손절 2.5%');
  ledger = s.ledger;
  assert.deepEqual(riskToday(ledger, MON).stopped, ['444444']);
  assert.equal(riskToday(ledger, MON).streak, 1);
  const d = decideTick({ rules: r, ledger, positions: [], quotes, market: m, nowMs: at(MON, '10:05') });
  assert.equal(d.buys.length, 0);
  assert.match(d.skipped.find((x) => x.symbol === '444444').why, /오늘 손해 보고 판 종목/);
  // 끄면 다시 산다
  const off = rules({ universe: { max: 4 }, entry: { noReentryAfterStop: false } });
  assert.equal(decideTick({ rules: off, ledger, positions: [], quotes, market: m, nowMs: at(MON, '10:05') }).buys.length, 1);
  // 다음 날은 새로
  assert.deepEqual(riskToday(ledger, '2026-12-15').stopped, []);
});

test('손실 차단기: 하루 손실 % · 연속 손실 횟수', () => {
  const r = rules();
  r.risk = { dailyLossStopPct: 1, maxConsecutiveLosses: 2 };
  const L = (risk) => ({ ...newLedger(1e7), risk: { day: MON, stopped: [], ...risk } });
  assert.equal(riskBlock(r, L({ pnl: -99_999, streak: 1 }), MON), null);
  assert.match(riskBlock(r, L({ pnl: -100_000, streak: 1 }), MON), /한도\(모의 자금의 1%\)/);
  assert.match(riskBlock(r, L({ pnl: -10_000, streak: 2 }), MON), /연속 2번/);
  assert.equal(riskBlock(r, L({ pnl: -500_000, streak: 5 }), '2026-12-15'), null); // 다음 날은 새로
  assert.equal(riskBlock(rules(), L({ pnl: -500_000, streak: 5 }), MON), null); // 칸이 없으면 안 봄
  const d = decideTick({ rules: r, ledger: L({ pnl: -10_000, streak: 2 }), positions: [], quotes, market: market(), nowMs: at(MON, '10:05') });
  assert.equal(d.buys.length, 0);
  assert.match(d.notes.join(), /손실 차단기/);
  // 이기면 연속 손실이 0 으로
  let ledger = newLedger(1e7);
  for (const px of [9700, 10600]) {
    const b = applyBuy(ledger, { symbol: '444444', name: '라', price: 10000, qty: 10 }, at(MON, '10:00'));
    ledger = applySell(b.ledger, b.position, px, at(MON, '10:30'), 'x').ledger;
  }
  assert.equal(riskToday(ledger, MON).streak, 0);
  assert.ok(riskToday(ledger, MON).pnl < 0 || riskToday(ledger, MON).pnl > 0);
});

test('1분 확인: 보유 종목만 팔지 판단 (decideTick 과 같은 기준)', () => {
  const pos = { symbol: '444444', name: '라', avgPrice: 10000, peak: 10000, entryDay: MON, entryAt: at(MON, '10:00') };
  const r = rules();
  const q = new Map([['444444', { price: 9740 }]]);
  const ex = decideExits({ rules: r, positions: [pos], quotes: q, nowMs: at(MON, '10:07') });
  assert.equal(ex.sells.length, 1);
  assert.match(ex.sells[0].reason, /손절/);
  const full = decideTick({ rules: r, ledger: newLedger(1e7), positions: [pos], quotes: q, market: market(), nowMs: at(MON, '10:05') });
  assert.deepEqual(full.sells, decideExits({ rules: r, positions: [pos], quotes: q, nowMs: at(MON, '10:05') }).sells);
  assert.match(decideExits({ rules: r, positions: [pos], quotes: new Map(), nowMs: at(MON, '10:07') }).notes.join(), /현재가를 못 받아/);
});
