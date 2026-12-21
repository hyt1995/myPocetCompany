// 사는 순간(시가 범위 돌파, day-trader-skill-kr 진입 타이머) 테스트: npm run test:stocktrade

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decideTick, newLedger, setupGate } from '../engine.mjs';
import { ORB_MAX_SIGNAL_AGE_MIN, PRESETS, describeRules, setupOf, validateRules } from '../protocol.mjs';
import { newDayRecord, recordTick, replayRules, tickMs } from '../replay.mjs';
import { candleBar, fiveMinuteSlots, orbSignal } from '../setups.mjs';
import { createToss } from '../worker/src/toss.js';

const DAY = '2026-12-18';
const KST = 9 * 3600_000;
const at = (hh, mm, ss = 20) => Date.parse(`${DAY}T00:00:00Z`) - KST + ((hh * 60 + mm) * 60 + ss) * 1000;
const startSec = (min) => (Date.parse(`${DAY}T00:00:00Z`) - KST) / 1000 + min * 60;
// 1분봉 하나 (시작 분 = 09:00 → 540)
const b1 = (min, o, h, l, c, v = 100) => ({ t: startSec(min), o, h, l, c, v });
// 5분봉 하나를 1분봉 5개로: 고가·저가·종가를 정하고 거래량은 나눠서
function five(startMin, { o, h, l, c, v = 500 }) {
  const out = [];
  for (let k = 0; k < 5; k += 1) out.push(b1(startMin + k, k ? out[k - 1].c : o, k === 2 ? h : Math.min(h, Math.max(o, c)), k === 3 ? l : Math.max(l, Math.min(o, c)), k === 4 ? c : (o + c) / 2, v / 5));
  return out;
}
// 범위 09:00~09:15 고가 10,300. 09:15 봉은 꼬리만 넘음(종가 10,250), 09:20 봉은 10,300 에서 끝남(같은 가격 = 아님), 09:25 봉이 10,400 에서 끝남 = 신호
const DAYBARS = [
  ...five(540, { o: 10000, h: 10200, l: 9900, c: 10100 }),
  ...five(545, { o: 10100, h: 10300, l: 10050, c: 10200 }),
  ...five(550, { o: 10200, h: 10250, l: 10000, c: 10150 }),
  ...five(555, { o: 10150, h: 10350, l: 10100, c: 10250 }),
  ...five(560, { o: 10250, h: 10320, l: 10200, c: 10300 }),
  ...five(565, { o: 10300, h: 10450, l: 10280, c: 10400, v: 300 }),
  ...five(570, { o: 10400, h: 10600, l: 10380, c: 10550, v: 900 }),
];

test('1분봉 → 5분봉: 끝난 봉만, 5개가 다 있어야 완성', () => {
  const s = fiveMinuteSlots(DAYBARS, { nowMs: at(9, 17) });
  assert.deepEqual(s.map((x) => [x.slot, x.complete]), [[0, true], [1, true], [2, true], [3, false]]); // 09:15 봉은 1분봉 2개만 끝남
  assert.equal(s[1].h, 10300);
  assert.equal(s[0].v, 500);
  assert.equal(s[3].n, 2);
});

test('시가 범위 돌파: 형성 중 → 대기(꼬리·같은 가격은 아님) → 처음 위에서 끝난 봉 하나', () => {
  assert.equal(orbSignal({ bars: DAYBARS, nowMs: at(9, 10) }).status, 'forming');
  const w = orbSignal({ bars: DAYBARS, nowMs: at(9, 25) });
  assert.equal(w.status, 'waiting');
  assert.equal(w.level, 10300);
  assert.match(w.reason, /아직 안 넘음/);
  const s = orbSignal({ bars: DAYBARS, nowMs: at(9, 30) });
  assert.equal(s.status, 'triggered');
  assert.deepEqual(s.trigger, { barStartMin: 565, endMin: 570, price: 10400, volumeX: 0.6, pctOver: 0.97 });
  // 뒤 봉이 더 올라도 신호는 처음 것 그대로 (하루 1번)
  assert.equal(orbSignal({ bars: DAYBARS, nowMs: at(9, 40) }).trigger.barStartMin, 565);
});

test('시가 범위 돌파: 거래량 배수가 모자라면 다음 봉, 범위 봉이 비면 자료 없음, 늦게 연 날은 개장 기준', () => {
  const v = orbSignal({ bars: DAYBARS, nowMs: at(9, 40), minVolumeX: 1.5 });
  assert.equal(v.trigger.barStartMin, 570); // 09:25 봉 거래량 0.6배 → 09:30 봉(1.8배)
  const missing = DAYBARS.filter((b) => b.t !== startSec(547));
  assert.equal(orbSignal({ bars: missing, nowMs: at(9, 40) }).status, 'no-data');
  const late = orbSignal({ bars: DAYBARS, nowMs: at(9, 40), openMin: 545, orMinutes: 15 }); // 09:05 개장이면 범위 = 09:05·09:10·09:15 봉
  assert.equal(late.level, 10350);
  assert.equal(late.trigger.barStartMin, 565);
  assert.equal(orbSignal({ bars: DAYBARS, nowMs: at(8, 50) }).status, 'pre-open');
});

test('토스 캔들 → 봉: 시각은 봉 끝 → 시작으로, 이상한 값은 버림', () => {
  assert.deepEqual(candleBar({ timestamp: `${DAY}T09:01:00+09:00`, openPrice: '100', highPrice: 101, lowPrice: 99, closePrice: 100, volume: 7 }), { t: startSec(540), o: 100, h: 101, l: 99, c: 100, v: 7 });
  assert.equal(candleBar({ timestamp: 'x', openPrice: 1 }), null);
});

test('규칙표: 예전 규칙표는 그대로 통과, orb 칸 검사', () => {
  for (const p of PRESETS) assert.ok(validateRules(p.rules).ok, p.id);
  const old = validateRules(PRESETS[0].rules);
  assert.equal('setup' in old.rules.entry, false); // 없는 칸을 채워 넣지 않는다 (개선 루프 비교가 안 바뀌게)
  const orb = JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === 'stk-orb').rules));
  assert.deepEqual(setupOf(orb), { setup: 'orb', orMinutes: 15, minVolumeX: 0, key: 'orb15' });
  const bad = (patch) => {
    const r = JSON.parse(JSON.stringify(orb));
    Object.assign(r.entry, patch);
    return validateRules(r).problems.join(' ');
  };
  assert.match(bad({ orMinutes: 12 }), /5의 배수/);
  assert.match(bad({ windowStart: '09:10' }), /09:15 이후/);
  assert.match(bad({ orMinutes: 30, windowStart: '09:20' }), /09:30 이후/);
  assert.match(bad({ setup: 'vwap' }), /none \/ orb/);
  assert.match(bad({ setup: 'none' }), /orb 일 때만/);
  assert.equal(setupOf({ entry: { setup: 'orb', minVolumeX: 1.5 } }).key, 'orb15v1.5');
  assert.ok(describeRules(orb).some((l) => l.includes('시가 범위 돌파') && l.includes(`${ORB_MAX_SIGNAL_AGE_MIN}분`)));
  assert.equal(PRESETS.find((p) => p.id === 'stk-orb').startActive, false);
});

// 판단 재료: 오늘 장중 현황판, 후보 1종목 (+3%)
const ORB_RULES = () => JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === 'stk-orb').rules));
const marketAt = (nowMs) => ({ stock: { at: nowMs - 60_000, mood: { score: 40 }, candidates: [{ symbol: '111111', name: '가', warnings: [] }] }, brief: null });
const QUOTES = new Map([['111111', { price: 10400, base: 10000 }]]);
const sigMap = (sig) => new Map([['orb15', new Map([['111111', sig]])]]);

test('엔진: orb 직원은 신호가 있어야 사고, 늦은 신호·대기·자료 없음은 이유를 남김', () => {
  const run = (nowMs, signals) => decideTick({ rules: ORB_RULES(), ledger: newLedger(10_000_000), positions: [], quotes: QUOTES, market: marketAt(nowMs), nowMs, signals });
  assert.match(run(at(9, 30)).skipped[0].why, /분봉 자료 없음/);
  assert.match(run(at(9, 25), sigMap(orbSignal({ bars: DAYBARS, nowMs: at(9, 25) }))).skipped[0].why, /아직 안 넘음/);
  const ok = run(at(9, 30), sigMap(orbSignal({ bars: DAYBARS, nowMs: at(9, 30) })));
  assert.equal(ok.buys.length, 1);
  assert.match(ok.buys[0].reason, /^시가 범위 돌파 \(09:25 봉, 범위 고가 \+0\.97%\), 등락률 4%/);
  assert.deepEqual(ok.buys[0].setup, { kind: 'orb15', level: 10300, barStartMin: 565, ageMin: 0, volumeX: 0.6 });
  const late = run(at(9, 45), sigMap(orbSignal({ bars: DAYBARS, nowMs: at(9, 45) })));
  assert.match(late.skipped[0].why, /15분 지남 \(늦은 진입 안 함\)/);
  // orb 가 아닌 직원은 신호와 상관없이 예전 그대로
  const theme = { ...JSON.parse(JSON.stringify(PRESETS[0].rules)) };
  theme.filters.stockMoodMin = null;
  const d = decideTick({ rules: theme, ledger: newLedger(10_000_000), positions: [], quotes: QUOTES, market: marketAt(at(9, 30)), nowMs: at(9, 30) });
  assert.equal(d.buys.length, 1);
  assert.equal(d.buys[0].setup, null);
  assert.deepEqual(setupGate(theme, null, at(9, 30)), { ok: true, reason: '', setup: null });
});

test('하루 기록 → 다시 돌려 보기: 기록한 첫 돌파 시각에 사고, 그 전에는 안 삼 (미래를 안 봄)', () => {
  const rec = newDayRecord(DAY);
  for (let i = 0; i < 8; i += 1) {
    const nowMs = tickMs(DAY, i); // 09:05, 09:10, ... 09:40
    const signals = sigMap(orbSignal({ bars: DAYBARS, nowMs }));
    recordTick(rec, { nowMs, market: marketAt(nowMs), quotes: QUOTES, members: [], signals });
  }
  assert.deepEqual(rec.setups.orb15['111111'], { l: 10300, lo: 9900, t: 570 });
  const r = replayRules(ORB_RULES(), [rec]);
  assert.equal(r.buys.length, 1);
  assert.equal(r.trips[0].buyAt, tickMs(DAY, 5)); // 09:30 판단
  // 범위 길이가 다른 규칙표는 그날 계산한 신호가 없으니 안 산다
  const other = ORB_RULES();
  other.entry.orMinutes = 30;
  other.entry.windowStart = '09:30';
  assert.equal(replayRules(other, [rec]).buys.length, 0);
});

test('토스 1분봉: 처음엔 쪽 넘겨 09:01 까지, 다음엔 새 봉만 조금 (다른 날 봉은 버림)', async () => {
  const calls = [];
  const mkCandle = (endMin) => ({ timestamp: new Date(at(0, endMin, 0) + KST).toISOString().replace('Z', '+09:00').replace('.000', ''), openPrice: 100, highPrice: 101, lowPrice: 99, closePrice: 100, volume: 1 });
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    if (u.pathname === '/oauth2/token') return new Response(JSON.stringify({ access_token: 'T', expires_in: 3600 }));
    calls.push(Object.fromEntries(u.searchParams));
    const before = u.searchParams.get('before');
    // 지금 13:00 → 최신순. 첫 쪽: 12:59~09:40 (200개), 둘째 쪽: 09:39~09:00 + 전날 봉 하나
    let mins;
    if (!before && Number(u.searchParams.get('count')) >= 200) mins = Array.from({ length: 200 }, (_, k) => 780 - k);
    else if (before === 'P2') mins = [...Array.from({ length: 40 }, (_, k) => 580 - k), -10];
    else mins = [785, 784, 783];
    return new Response(JSON.stringify({ result: { candles: mins.map(mkCandle), nextBefore: !before && mins.length === 200 ? 'P2' : null } }));
  };
  const toss = createToss({ clientId: 'i', clientSecret: 's', tokenPath: join(mkdtempSync(join(tmpdir(), 'tk-')), 't.json'), fetchImpl, wait: async () => {} });
  const bars = await toss.minuteBars('111111', DAY, at(13, 0, 30));
  assert.equal(calls.length, 2);
  assert.equal(bars.length, 240); // 09:01 ~ 13:00 끝 봉 (전날 봉·09:00 끝 봉은 버림)
  assert.equal(bars[0].t, startSec(540));
  const more = await toss.minuteBars('111111', DAY, at(13, 5, 20));
  assert.equal(calls.length, 3);
  assert.ok(Number(calls[2].count) <= 10, `count ${calls[2].count}`);
  assert.equal(more.length, 243);
});
