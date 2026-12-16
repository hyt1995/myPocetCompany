// 장중 하루 기록·다시 돌려 보기·놓친 기회 테스트: npm run test:stocktrade

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyBuy, applySell, decideTick, newLedger, resolveUniverse } from '../engine.mjs';
import { PRESETS, validateRules } from '../protocol.mjs';
import { DAY_TICKS, MAX_DAY_SYMBOLS, missedReport, newDayRecord, recordTick, replayFidelity, replayRules, tickIndex, tickMs, trackedSymbols } from '../replay.mjs';

const THEME = () => JSON.parse(JSON.stringify(PRESETS[0].rules)); // 후보 +3~15%, 분위기 45, 09:10~13:30, +4% / -2.5% / 15:10
const with_ = (r, path, v) => {
  const out = JSON.parse(JSON.stringify(r));
  const k = path.split('.');
  out[k[0]][k[1]] = v;
  return out;
};

// 가짜 장: 가(111111) 는 +5% 에서 시작해 10:30 쯤 +10% → 목표 도달. 나(222222)는 +18% (범위 밖)에서 더 올라 +30%. 다(333333)는 +2% (범위 밖)에서 내려감.
const BASE = { 111111: 10000, 222222: 20000, 333333: 5000 };
function priceAt(sym, i, dayNo) {
  const drift = dayNo * 0.01;
  if (sym === '111111') return Math.round(10500 * (1 + Math.min(i, 20) * 0.0025 + drift) / 10) * 10;
  if (sym === '222222') return Math.round(23600 * (1 + i * 0.002) / 10) * 10;
  return Math.round(5100 * (1 - i * 0.002));
}

// 노트북 프로그램(worker/src/index.js runTick)과 같은 순서로 하루를 돌리며 기록한다
function runDay(day, rules, { mood = 60, dayNo = 0, state } = {}) {
  const rec = newDayRecord(day);
  const st = state || { ledger: newLedger(10_000_000), positions: [], real: [] };
  for (let i = 0; i < DAY_TICKS; i += 1) {
    const nowMs = tickMs(day, i);
    const market = {
      stock: {
        at: nowMs - 10 * 60_000,
        mood: { score: mood },
        candidates: ['111111', '222222', '333333'].map((s) => ({ symbol: s, name: { 111111: '가', 222222: '나', 333333: '다' }[s], warnings: [] })),
      },
      brief: null,
    };
    const quotes = new Map(Object.keys(BASE).map((s) => [s, { price: priceAt(s, i, dayNo), base: BASE[s] }]));
    const universe = resolveUniverse(rules, market, nowMs);
    const d = decideTick({ rules, ledger: st.ledger, positions: st.positions, quotes, market, nowMs });
    for (const s of d.sells) {
      const pos = st.positions.find((p) => p.symbol === s.symbol);
      const r = applySell(st.ledger, pos, s.price, nowMs, s.reason);
      st.ledger = r.ledger;
      st.positions = st.positions.filter((p) => p !== pos);
      st.real.push(r.trade);
    }
    for (const b of d.buys) {
      const r = applyBuy(st.ledger, b, nowMs);
      st.ledger = r.ledger;
      st.positions.push(r.position);
    }
    for (const p of st.positions) p.peak = Math.max(p.peak, quotes.get(p.symbol).price);
    recordTick(rec, { nowMs, market, quotes, members: [{ id: 'm1', v: 1, rules, universe, decision: d }] });
  }
  return { rec, st };
}

test('하루 기록: 판단마다 5분 가격·분위기·후보·직원 매수와 안 산 이유가 쌓인다', () => {
  const { rec } = runDay('2026-12-15', THEME());
  assert.equal(rec.tk.length, DAY_TICKS);
  assert.equal(tickIndex(9 * 60 + 5), 0);
  assert.equal(tickIndex(15 * 60 + 15), DAY_TICKS - 1);
  assert.equal(rec.syms['111111'].px.length, DAY_TICKS);
  assert.equal(rec.syms['111111'].b, 10000);
  assert.equal(rec.cand[10], '111111,222222,333333');
  const m = rec.members.m1;
  assert.ok(m.buys.some((b) => b.endsWith(':111111')), '가 를 샀다');
  assert.ok(m.sells.some((b) => b.endsWith(':111111')), '가 를 팔았다');
  // 나 는 등락률이 범위 밖이라 안 샀다 — 이유가 숫자를 지운 모양으로 남는다
  assert.ok(Object.keys(m.skip['222222'].k).some((k) => k.startsWith('등락률 #%')));
  // 사는 시간 전(09:05)은 안 산 이유로 세지 않는다 → 처음 안 산 때는 09:10 (i=1)
  assert.equal(m.skip['222222'].i, 1);
  // Firestore 는 배열 안 배열을 못 쓴다
  const nested = (v) => Array.isArray(v) ? v.some((x) => Array.isArray(x) || nested(x)) : v && typeof v === 'object' ? Object.values(v).some(nested) : false;
  assert.equal(nested(rec), false);
});

test('다시 돌려 보기: 같은 규칙표로 돌리면 실제 모의매매와 같은 결과', () => {
  const rules = THEME();
  const { rec, st } = runDay('2026-12-15', rules);
  const r = replayRules(rules, [rec]);
  assert.equal(r.trades, st.real.length);
  assert.equal(r.pnl, Math.round(st.real.reduce((s, t) => s + t.pnl, 0)));
  assert.deepEqual(r.trips.map((t) => t.reason), st.real.map((t) => t.reason));
  const f = replayFidelity('m1', 1, rules, [rec]);
  assert.equal(f.pct, 100);
  assert.equal(replayFidelity('m1', 2, rules, [rec]), null, '버전이 다르면 비교 안 함');
});

test('다시 돌려 보기: 규칙을 바꾸면 결과가 바뀐다 (등락률 최대를 넓히면 나 를 산다, 분위기 기준을 올리면 아무것도 안 산다)', () => {
  const rules = THEME();
  const { rec } = runDay('2026-12-15', rules);
  const wide = replayRules(with_(rules, 'filters.maxChangePct', 20), [rec]);
  assert.ok(wide.buys.some((b) => b.symbol === '222222'));
  const strict = replayRules(with_(rules, 'filters.stockMoodMin', 70), [rec]);
  assert.equal(strict.trades, 0);
  // 목표 이익을 크게 올리면 목표에 못 닿고 15:10 단타 정리
  const far = replayRules(with_(rules, 'exit.takeProfitPct', 30), [rec]);
  assert.ok(far.trips.every((t) => t.reason.startsWith('단타 정리') || t.reason.startsWith('손절')));
});

test('다시 돌려 보기: 여러 날 보유(스윙)는 다음 날 기록으로 이어지고, 기록이 끝나면 마지막 가격으로 계산', () => {
  const rules = with_(with_(with_(THEME(), 'exit.maxHoldDays', 2), 'exit.takeProfitPct', 40), 'exit.stopLossPct', 30);
  const a = runDay('2026-12-15', rules, { dayNo: 0 });
  const b = runDay('2026-12-16', rules, { dayNo: 1, state: a.st });
  const r = replayRules(rules, [b.rec, a.rec]); // 순서 상관없음
  assert.deepEqual(r.days, ['2026-12-15', '2026-12-16']);
  assert.ok(r.trips.length >= 1);
  assert.ok(r.trips.every((t) => t.reason === '기록 끝 (마지막 가격으로 계산)'));
  assert.equal(r.trips[0].entryDay, '2026-12-15');
});

test('놓친 기회: 살펴보고 안 산 종목 중 목표 이익만큼 오른 것을 이유별로 센다', () => {
  const { rec } = runDay('2026-12-15', THEME());
  const m = missedReport('m1', THEME(), [rec]);
  assert.equal(m.target, 4);
  assert.ok(m.looked >= 2);
  const na = m.top.find((x) => x.symbol === '222222');
  assert.ok(na, '나 는 놓친 기회');
  assert.ok(na.maxUpPct >= 4);
  assert.match(na.reason, /^등락률 #%/);
  assert.ok(!m.top.some((x) => x.symbol === '333333'), '내려간 다 는 놓친 기회가 아님');
  assert.ok(!m.top.some((x) => x.symbol === '111111'), '산 종목은 제외');
  assert.equal(m.byReason[0].reason, na.reason);
});

test('기록 종목 수 한도와 그날 계속 가격을 받을 종목', () => {
  const day = '2026-12-15';
  const rec = newDayRecord(day);
  const nowMs = tickMs(day, 3);
  const quotes = new Map(Array.from({ length: MAX_DAY_SYMBOLS + 10 }, (_, k) => [String(100000 + k), { price: 1000, base: 990 }]));
  recordTick(rec, { nowMs, market: { stock: null, brief: null }, quotes });
  assert.equal(Object.keys(rec.syms).length, MAX_DAY_SYMBOLS);
  const market = { stock: { candidates: [{ symbol: '999999' }] }, brief: { at: nowMs, stock: { watch: [{ symbol: '888888' }] } } };
  const tracked = trackedSymbols(newDayRecord(day), market, nowMs);
  assert.deepEqual(tracked.sort(), ['888888', '999999']);
  // 다른 날 시각이면 기록하지 않는다
  const other = newDayRecord('2026-12-16');
  recordTick(other, { nowMs, market, quotes: new Map() });
  assert.equal(other.tk.length, 0);
  assert.ok(validateRules(THEME()).ok);
});

test('다시 돌려 보기도 단계 B 규칙(재매수 금지·손실 차단기·금액 조절)을 같은 엔진으로 따른다 (12/16 플리토 모양)', () => {
  // 플리토 모양: +5% 에서 사고 → 손절 → 다시 +5% 로 → 다시 손절
  const day = '2026-12-16';
  const path = [10500, 10500, 10500, 10200, 10150, 10500, 10500, 10500, 10200, 10150];
  const rec = newDayRecord(day);
  for (let i = 0; i < path.length; i += 1) {
    const nowMs = tickMs(day, i);
    const market = { stock: { at: nowMs - 5 * 60_000, mood: { score: 32 }, candidates: [{ symbol: '300080', name: '플리토', warnings: [] }] }, brief: null };
    const quotes = new Map([['300080', { price: path[i], base: 10000 }]]);
    recordTick(rec, { nowMs, market, quotes, members: [] });
  }
  const r0 = with_(with_(THEME(), 'filters.stockMoodMin', null), 'entry.windowStart', '09:05');
  const allow = replayRules(with_(r0, 'entry.noReentryAfterStop', false), [rec]);
  assert.equal(allow.trades, 2);
  assert.ok(allow.trips.every((t) => t.pnl < 0));
  const deflt = replayRules(r0, [rec]);
  assert.equal(deflt.trades, 1); // 손절한 종목은 그날 다시 안 삼
  // 연속 손실 1번이면 멈춤 (재매수 허용이어도)
  const streak = JSON.parse(JSON.stringify(with_(r0, 'entry.noReentryAfterStop', false)));
  streak.risk = { maxConsecutiveLosses: 1 };
  assert.ok(validateRules(streak).ok);
  assert.equal(replayRules(streak, [rec]).trades, 1);
  // 금액 조절: 분위기 32 → 50% 금액 → 손실도 대략 절반
  const half = with_(r0, 'sizing.moodSteps', [{ min: 30, pct: 50 }, { min: 45, pct: 100 }]);
  assert.ok(validateRules(half).ok);
  const h = replayRules(half, [rec]);
  assert.equal(h.trades, 1);
  assert.ok(Math.abs(h.pnl) < Math.abs(deflt.pnl) * 0.6 && Math.abs(h.pnl) > Math.abs(deflt.pnl) * 0.4, `${h.pnl} vs ${deflt.pnl}`);
});
