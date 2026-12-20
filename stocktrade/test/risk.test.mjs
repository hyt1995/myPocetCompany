// 사기 직전 위험 점검 (day-trader-skill-kr trader-kr-risk 종목 상태 부분) 테스트: npm run test:stocktrade

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STATUS_PENDING, decideTick, newLedger, pendingStatusSymbols, tallyDay } from '../engine.mjs';
import { CAPABILITIES, PRESETS, describeRules } from '../protocol.mjs';
import { newDayRecord, recordTick, replayRules, tickMs } from '../replay.mjs';
import { activeOn, parseDay, riskBlockReason, riskOfStatus } from '../risk.mjs';
import { createToss } from '../worker/src/toss.js';

const DAY = '2026-12-21';
const KST = 9 * 3600_000;
const at = (hh, mm) => Date.parse(`${DAY}T00:00:00Z`) - KST + (hh * 60 + mm) * 60_000 + 20_000;

// 원본 tests/fake_toss.py stock_info() 와 같은 모양
const info = ({ type = 'STOCK', common = true, suspended = false, liquidation = false, status = 'ACTIVE' } = {}) => ({
  symbol: '111111',
  name: '가',
  securityType: type,
  isCommonShare: common,
  status,
  koreanMarketDetail: { liquidationTrading: liquidation, nxtSupported: true, krxTradingSuspended: suspended, nxtTradingSuspended: false },
});
const warn = (warningType, startDate = '2026-12-20', endDate = null) => ({ warningType, exchange: 'KRX', startDate, endDate });
const ok = { always: [], warn: [] };

test('날짜 읽기·오늘 걸린 유의사항 (원본 parse_day·active)', () => {
  assert.equal(parseDay('20261221'), '2026-12-21');
  assert.equal(parseDay('2026-12-21T00:00:00+09:00'), '2026-12-21');
  assert.equal(parseDay('2026-02-30'), null);
  assert.equal(parseDay(''), null);
  assert.equal(activeOn(warn('X', '2026-12-01', '2026-12-10'), DAY), false); // 끝난 것
  assert.equal(activeOn(warn('X', '2026-12-22'), DAY), false); // 아직 안 시작
  assert.equal(activeOn(warn('X', '2026-12-21', '2026-12-21'), DAY), true);
  assert.equal(activeOn(warn('X', null, null), DAY), true);
  assert.equal(activeOn(warn('X', '모름'), DAY), true); // 못 읽으면 걸린 것으로 (막는 쪽)
});

test('종목 상태 → 항상 막음 / 유의사항 (원본 status_reasons)', () => {
  assert.deepEqual(riskOfStatus({ stock: info(), warnings: [] }, DAY), ok);
  for (const [kw, word] of [
    [{ suspended: true }, 'KRX 거래정지'],
    [{ liquidation: true }, '정리매매'],
    [{ status: 'DELISTED' }, '상장 상태 DELISTED'],
  ])
    assert.match(riskOfStatus({ stock: info(kw), warnings: [] }, DAY).always[0], new RegExp(word));
  for (const [k, word] of [
    ['VI_STATIC', '정적 VI'],
    ['VI_DYNAMIC', '동적 VI'],
    ['VI_STATIC_AND_DYNAMIC', '정적·동적 VI'],
  ]) {
    const r = riskOfStatus({ stock: info(), warnings: [warn(k)] }, DAY);
    assert.match(r.always[0], new RegExp(word));
    assert.deepEqual(r.warn, []);
  }
  for (const [k, word] of [
    ['INVESTMENT_WARNING', '투자경고'],
    ['INVESTMENT_RISK', '투자위험'],
    ['OVERHEATED', '단기과열'],
    ['STOCK_WARRANTS', '신주인수권'],
    ['INVESTMENT_CAUTION', '투자주의'],
    ['SOMETHING_NEW', 'SOMETHING_NEW'],
  ]) {
    const r = riskOfStatus({ stock: info(), warnings: [warn(k)] }, DAY);
    assert.deepEqual(r.always, [], k);
    assert.match(r.warn[0], new RegExp(word));
  }
  // 끝난 유의사항은 안 막음, 같은 유형 두 번은 한 번만, 정리매매는 종목 정보와 유의사항에 둘 다 있어도 한 번
  assert.deepEqual(riskOfStatus({ stock: info(), warnings: [warn('INVESTMENT_WARNING', '2026-12-01', '2026-12-10')] }, DAY), ok);
  assert.equal(riskOfStatus({ stock: info(), warnings: [warn('OVERHEATED'), warn('OVERHEATED')] }, DAY).warn.length, 1);
  assert.deepEqual(riskOfStatus({ stock: info({ liquidation: true }), warnings: [warn('LIQUIDATION_TRADING')] }, DAY).always, ['정리매매 중']);
  // 상태를 못 받으면 항상 막음 (원본 require_market_status 기본 true)
  assert.match(riskOfStatus({ error: 'HTTP 500' }, DAY).always[0], /종목 상태를 못 받음 \(HTTP 500\)/);
  assert.match(riskOfStatus({ stock: null, warnings: [] }, DAY).always[0], /자료 없음/);
  assert.match(riskOfStatus(null, DAY).always[0], /못 받음/);
  // ETF·우선주는 아직 막지 않는다 (기존 직원 동작이 바뀌어서 사장님 결정 뒤에)
  assert.deepEqual(riskOfStatus({ stock: info({ type: 'ETF', common: false }), warnings: [] }, DAY), ok);
});

test('규칙표: 유의사항은 excludeWarnings 일 때만, 거래정지·VI 는 항상', () => {
  const on = { filters: { excludeWarnings: true } };
  const off = { filters: { excludeWarnings: false } };
  assert.equal(riskBlockReason(on, { always: [], warn: ['투자경고종목'] }), '투자경고종목');
  assert.equal(riskBlockReason(off, { always: [], warn: ['투자경고종목'] }), null);
  assert.equal(riskBlockReason(off, { always: ['동적 VI 발동 중'], warn: [] }), '동적 VI 발동 중');
  assert.equal(riskBlockReason(on, ok), null);
  assert.equal(riskBlockReason(on, null), null);
});

// 판단 재료: 오늘 장중 현황판, 후보 2종목 (+5%, +4%), 테마 대장주 단타 (분위기 기준은 뺌)
const THEME = () => {
  const r = JSON.parse(JSON.stringify(PRESETS[0].rules));
  r.filters.stockMoodMin = null;
  return r;
};
const marketAt = (nowMs) => ({
  stock: { at: nowMs - 60_000, mood: { score: 40 }, candidates: [{ symbol: '111111', name: '가', warnings: [] }, { symbol: '222222', name: '나', warnings: [] }] },
  brief: null,
});
const QUOTES = new Map([
  ['111111', { price: 10500, base: 10000 }],
  ['222222', { price: 20800, base: 20000 }],
]);
const run = (risk, rules = THEME(), nowMs = at(10, 0)) => decideTick({ rules, ledger: newLedger(10_000_000), positions: [], quotes: QUOTES, market: marketAt(nowMs), nowMs, risk });

test('엔진: 상태 받기 전 → 받은 뒤 다시 판단 (노트북 2번 판단), 막힌 종목은 칸을 안 씀', () => {
  // risk 없음 = 예전 그대로 (다시 돌려 보기의 예전 기록 등)
  assert.equal(run(null).buys.length, 2);
  // 첫 판단: 다른 조건을 다 통과한 두 종목이 '상태 확인 전'
  const first = run(new Map());
  assert.equal(first.buys.length, 0);
  assert.deepEqual(pendingStatusSymbols(first), ['111111', '222222']);
  assert.equal(first.skipped[0].why, STATUS_PENDING);
  // 상태를 받은 뒤: 가는 VI 발동 중 → 안 삼, 나는 삼 (보유 칸 3개 중 가가 칸을 쓰지 않음)
  const risk = new Map([
    ['111111', riskOfStatus({ stock: info(), warnings: [warn('VI_DYNAMIC')] }, DAY)],
    ['222222', riskOfStatus({ stock: info(), warnings: [] }, DAY)],
  ]);
  const second = run(risk);
  assert.deepEqual(second.buys.map((b) => b.symbol), ['222222']);
  assert.deepEqual(second.skipped, [{ symbol: '111111', name: '가', why: '위험 점검: 동적 VI 발동 중' }]);
  assert.deepEqual(pendingStatusSymbols(second), []);
  // 보유 칸이 1개뿐이어도 막힌 가 다음의 나를 산다
  const one = THEME();
  one.sizing.maxPositions = 1;
  assert.deepEqual(run(risk, one).buys.map((b) => b.symbol), ['222222']);
  // 투자경고는 excludeWarnings 를 끈 직원이면 산다
  const warnRisk = new Map([...risk, ['111111', riskOfStatus({ stock: info(), warnings: [warn('INVESTMENT_WARNING')] }, DAY)]]);
  assert.match(run(warnRisk).skipped[0].why, /위험 점검: 투자경고종목/);
  const noWarn = THEME();
  noWarn.filters.excludeWarnings = false;
  assert.equal(run(warnRisk, noWarn).buys.length, 2);
  // 안 산 이유 집계에 같은 이유로 모임
  const tally = tallyDay(null, second, DAY);
  assert.deepEqual(tally.skipped, { '위험 점검: 동적 VI 발동 중': 1 });
  // 사는 시간 밖이면 상태를 묻지 않는다
  assert.deepEqual(pendingStatusSymbols(run(new Map(), THEME(), at(14, 0))), []);
});

test('하루 기록 → 다시 돌려 보기: 그날 막힌 판단 번호에서만 막음, 예전 기록(위험 점검 전)은 그대로', () => {
  const rec = newDayRecord(DAY);
  const vi = new Map([
    ['111111', riskOfStatus({ stock: info(), warnings: [warn('VI_STATIC')] }, DAY)],
    ['222222', riskOfStatus({ stock: info(), warnings: [warn('OVERHEATED')] }, DAY)],
  ]);
  const clear = new Map([
    ['111111', riskOfStatus({ stock: info(), warnings: [] }, DAY)],
    ['222222', riskOfStatus({ stock: info(), warnings: [warn('OVERHEATED')] }, DAY)],
  ]);
  for (let i = 1; i <= 3; i += 1) {
    const nowMs = tickMs(DAY, i); // 09:10, 09:15, 09:20
    recordTick(rec, { nowMs, market: marketAt(nowMs), quotes: QUOTES, members: [], risk: i === 1 ? vi : clear });
  }
  assert.equal(rec.rv, 1);
  assert.deepEqual(rec.risk['111111'], { 1: { a: ['정적 VI 발동 중'], w: [] } });
  assert.deepEqual(Object.keys(rec.risk['222222']), ['1', '2', '3']);
  // 테마 대장주 단타(유의사항 제외): 가는 VI 가 풀린 09:15 에 사고, 나는 단기과열이라 안 삼
  const r = replayRules(THEME(), [rec]);
  assert.deepEqual(r.buys.map((b) => b.symbol), ['111111']);
  assert.equal(r.trips[0].buyAt, tickMs(DAY, 2));
  // 유의사항을 안 보는 규칙표면 나는 09:10 에 삼 (VI 는 항상 막음)
  const noWarn = THEME();
  noWarn.filters.excludeWarnings = false;
  const r2 = replayRules(noWarn, [rec]);
  assert.deepEqual(r2.buys.map((b) => `${b.symbol}`), ['222222', '111111']);
  // 위험 점검 전 기록(rv 없음)은 막지 않는다
  const old = newDayRecord(DAY);
  for (let i = 1; i <= 3; i += 1) recordTick(old, { nowMs: tickMs(DAY, i), market: marketAt(tickMs(DAY, i)), quotes: QUOTES, members: [] });
  assert.equal(old.rv, undefined);
  assert.equal(replayRules(THEME(), [old]).buys.length, 2);
});

test('토스: 종목 정보 한 번에, 유의사항은 종목마다 (원본 stocks()·warnings() 주소)', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    if (u.pathname === '/oauth2/token') return new Response(JSON.stringify({ access_token: 'T', expires_in: 3600 }));
    calls.push(u.pathname + u.search);
    if (u.pathname === '/api/v1/stocks') return new Response(JSON.stringify({ result: [info()] }));
    if (u.pathname === '/api/v1/stocks/111111/warnings') return new Response(JSON.stringify({ result: [warn('VI_DYNAMIC')] }));
    return new Response(JSON.stringify({ error: { code: 'nope' } }), { status: 404 });
  };
  const toss = createToss({ clientId: 'i', clientSecret: 's', tokenPath: join(mkdtempSync(join(tmpdir(), 'tk-')), 't.json'), fetchImpl, wait: async () => {} });
  const m = await toss.stockInfo(['111111', '111111', '222222']);
  assert.deepEqual([...m.keys()], ['111111']);
  assert.equal(calls[0], '/api/v1/stocks?symbols=111111%2C222222');
  assert.deepEqual(await toss.warnings('111111'), [warn('VI_DYNAMIC')]);
  await assert.rejects(toss.warnings('999999'), /HTTP 404/);
});

test('설명·할 수 있는 일에 위험 점검이 보임', () => {
  assert.ok(describeRules(THEME()).some((l) => /거래정지·정리매매·VI 발동 중/.test(l)));
  assert.match(CAPABILITIES, /위험 점검/);
  assert.doesNotMatch(CAPABILITIES, /VI·거래정지 실시간 확인\(유의사항만 봄\)/);
});
