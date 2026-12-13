// 국내 주식 매매 순수 로직 테스트: npm run test:stocktrade

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyBuy, applySell, decideExits, decideTick, entryContext, equityOf, exitReason, isIntradayToday, marketContext, newLedger, reasonKey, resolveUniverse, riskToday, tallyDay, weekdaysBetween } from '../engine.mjs';
import { PRESETS, checkLiveOrder, describeRules, floorTick, isOnTick, tickSize, tradeCosts, validateRules } from '../protocol.mjs';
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

test('장 전·어제 시장 현황판 자료로는 새로 사지 않는다 (12/15 09:05 매수 문제)', () => {
  const pre = market();
  pre.stock.at = at(MON, '08:30');
  const r = rules({ filters: { maxDataAgeMin: 60 }, entry: { windowStart: '09:05' } });
  const d = decideTick({ rules: r, ledger: newLedger(1e7), positions: [], quotes, market: pre, nowMs: at(MON, '09:10') });
  assert.equal(d.buys.length, 0);
  assert.match(d.notes.join(), /장 전 자료/);
  assert.equal(isIntradayToday({ at: at(MON, '09:10') }, at(MON, '09:15')), true);
  assert.equal(isIntradayToday({ at: at('2026-12-11', '15:10') }, at(MON, '09:15')), false);
  assert.equal(isIntradayToday(null, at(MON, '09:15')), false);
});

test('그날 손해 보고 판 종목은 그날 다시 안 산다, 다음 날은 다시 살 수 있다', () => {
  const b = applyBuy(newLedger(1e7), { symbol: '444444', name: '라', price: 8000, qty: 100 }, at(MON, '09:40'));
  const s = applySell(b.ledger, b.position, 7800, at(MON, '09:50'), '손절 2.5%');
  assert.ok(s.trade.pnl < 0);
  assert.deepEqual(riskToday(s.ledger, MON).stopped, ['444444']);
  const r = rules({ universe: { max: 4 } });
  const d = decideTick({ rules: r, ledger: s.ledger, positions: [], quotes, market: market(), nowMs: at(MON, '10:05') });
  assert.equal(d.buys.length, 0);
  assert.match(d.skipped.find((x) => x.symbol === '444444').why, /손해 보고 판/);
  // 이익 보고 판 종목은 막지 않는다
  const w = applySell(b.ledger, b.position, 8400, at(MON, '09:50'), '목표 이익');
  assert.deepEqual(riskToday(w.ledger, MON).stopped, []);
  // 다음 날은 새로
  const tue = '2026-12-15';
  assert.deepEqual(riskToday(s.ledger, tue).stopped, []);
  const m2 = market();
  m2.stock.at = at(tue, '10:00');
  m2.brief.at = at(tue, '08:50');
  const d2 = decideTick({ rules: r, ledger: s.ledger, positions: [], quotes, market: m2, nowMs: at(tue, '10:05') });
  assert.deepEqual(d2.buys.map((x) => x.symbol), ['444444']);
});

test('1분 팔기 확인: 보유 종목만 보고 사지는 않는다', () => {
  const pos = { symbol: '444444', name: '라', avgPrice: 10000, peak: 10000, entryDay: MON, entryAt: at(MON, '10:00') };
  const q = new Map([['444444', { price: 9740 }]]);
  const d = decideExits({ rules: rules(), positions: [pos], quotes: q, nowMs: at(MON, '10:07') });
  assert.equal(d.sells.length, 1);
  assert.match(d.sells[0].reason, /손절/);
  assert.equal(d.buys, undefined);
  const none = decideExits({ rules: rules(), positions: [pos], quotes: new Map(), nowMs: at(MON, '10:07') });
  assert.equal(none.sells.length, 0);
  assert.match(none.notes.join(), /현재가를 못 받아/);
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
  assert.deepEqual(ctx, { stockMood: 60, stockAgeMin: 5, briefId: 'b1', why: b.reason, changePct: 8.12, inWatch: true, candRank: 4, source: 'market_candidates' });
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
