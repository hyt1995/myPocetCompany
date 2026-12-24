// 테마 대장 → 수혜주 (theme_followers / theme_leaders) + 거래량 급증(setup vol), 2026-12-24
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideTick, entryContext, newLedger, resolveUniverse, setupGate } from '../engine.mjs';
import { PRESETS, validateRules } from '../protocol.mjs';
import { volSignal } from '../setups.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = '2026-12-24';
const rules = (id) => JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === id).rules));
const brief = {
  at: at(DAY, '08:52'),
  id: 'b1',
  stock: {
    watch: [],
    avoid: [{ symbol: '999999' }],
    themes: [
      { name: '우주항공', leader: { symbol: '100000', name: '루미르' }, followers: [{ symbol: '100001', name: 'AP위성' }, { symbol: '100002', name: '쎄트렉아이' }, { symbol: '999999', name: '피할것' }] },
      { name: '보안', leader: { symbol: '200000', name: '한컴위드' }, followers: [{ symbol: '200001', name: '파수' }] },
    ],
  },
};
const stock = { at: at(DAY, '09:20'), mood: { score: 20 }, candidates: [], rankings: { amount: [], gainers: [], losers: [] } };
const q = (p, b = 10000) => ({ price: p, base: b });

test('규칙표: 새 직원 6명 통과, leaderMinPct 는 theme_followers 만, surgeX 는 vol 만', () => {
  for (const id of ['stk-follow-a', 'stk-follow-b', 'stk-follow-c', 'stk-follow-d', 'stk-leader-follow', 'stk-news-volume']) assert.ok(validateRules(rules(id)).ok, id);
  const r = rules('stk-follow-a');
  delete r.filters.leaderMinPct;
  assert.match(validateRules(r).problems.join(), /leaderMinPct/);
  const c = rules('stk-follow-c');
  delete c.entry.surgeX;
  assert.match(validateRules(c).problems.join(), /surgeX/);
  const t = JSON.parse(JSON.stringify(PRESETS[0].rules));
  t.entry.surgeX = 3;
  assert.match(validateRules(t).problems.join(), /vol 일 때만/);
});

test('수혜주 A: 대장이 +5% 넘은 테마의 덜 오른 수혜주만 산다 (분위기 20 이어도)', () => {
  const now = at(DAY, '09:25');
  const quotes = new Map([
    ['100000', q(10800)], // 대장 루미르 +8%
    ['100001', q(10150)], // AP위성 +1.5% → 삼
    ['100002', q(10600)], // 쎄트렉아이 +6% → 너무 오름
    ['200000', q(10200)], // 대장 한컴위드 +2% → 테마에 돈 아직
    ['200001', q(10000)],
  ]);
  const market = { stock, brief, news: null };
  const u = resolveUniverse(rules('stk-follow-a'), market, now);
  assert.deepEqual(u.map((x) => x.symbol), ['100001', '100002', '999999', '200001']);
  assert.equal(u[0].leader.symbol, '100000');
  const d = decideTick({ rules: rules('stk-follow-a'), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['100001'], JSON.stringify(d.skipped));
  assert.match(d.buys[0].reason, /테마 우주항공 \(대장 루미르 8%\)/);
  const why = d.skipped.map((s) => s.why).join(' | ');
  assert.match(why, /등락률 6%/);
  assert.match(why, /AI 피할 종목/);
  assert.match(why, /대장 한컴위드 2% < \+5%/);
  assert.deepEqual(entryContext({}, d.buys[0], 'theme_followers').theme, { name: '우주항공', leader: { symbol: '100000', name: '루미르', changePct: 8 } });
  // 수혜주 B(대장 +10%)는 같은 날 안 삼
  assert.equal(decideTick({ rules: rules('stk-follow-b'), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now }).buys.length, 0);
  // 오늘 AI 분석이 없으면 안 삼
  assert.match(decideTick({ rules: rules('stk-follow-a'), ledger: newLedger(10_000_000), positions: [], quotes, market: { stock, brief: null }, nowMs: now }).notes.join(), /AI 분석이 아직 없어서/);
});

test('대장 추종: 대장 자체가 +5~8% 일 때', () => {
  const now = at(DAY, '09:25');
  const quotes = new Map([['100000', q(10700)], ['200000', q(10200)]]);
  const d = decideTick({ rules: rules('stk-leader-follow'), ledger: newLedger(10_000_000), positions: [], quotes, market: { stock, brief }, nowMs: now });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['100000']);
  assert.match(d.buys[0].reason, /테마 우주항공 대장/);
});

// 1분봉 만들기: 09:00 부터 n분, 분마다 거래량 v(i)
const bars = (n, vol, up = true) => Array.from({ length: n }, (_, i) => ({ t: Math.floor(at(DAY, '09:00') / 1000) + i * 60, o: 100, h: 102, l: 99, c: up ? 101 : 99, v: vol(i) }));

test('거래량 급증 신호: 최근 완성 5분봉이 앞 평균의 X배 이상이고 오른 봉', () => {
  const now = at(DAY, '09:20') + 5000;
  // 09:00·09:05·09:10 봉은 분당 100, 09:15 봉은 분당 400 → 4배
  const b = bars(20, (i) => (i >= 15 ? 400 : 100));
  const s = volSignal({ bars: b, nowMs: now, surgeX: 3 });
  assert.equal(s.status, 'triggered');
  assert.equal(s.trigger.volumeX, 4);
  assert.equal(volSignal({ bars: b, nowMs: now, surgeX: 5 }).status, 'waiting');
  assert.equal(volSignal({ bars: bars(20, (i) => (i >= 15 ? 400 : 100), false), nowMs: now, surgeX: 3 }).status, 'waiting', '내린 봉');
  assert.equal(volSignal({ bars: bars(10, () => 100), nowMs: at(DAY, '09:10') + 5000, surgeX: 3 }).status, 'forming');
  const g = setupGate(rules('stk-follow-c'), s, now);
  assert.equal(g.ok, true);
  assert.match(g.reason, /거래량 급증 \(09:15 봉 4배\)/);
  assert.match(setupGate(rules('stk-follow-c'), s, at(DAY, '09:40')).why, /지남/);
});

test('수급 조건: 오늘 잠정 외국인·기관 순매수일 때만, 자료 없으면 안 삼, flows 가 null 이면(다시 돌려 보기) 안 봄', async () => {
  const { flowBlockReason } = await import('../protocol.mjs');
  assert.equal(flowBlockReason('either', { foreignNet: -10, instNet: 5 }), null);
  assert.match(flowBlockReason('both', { foreignNet: -10, instNet: 5 }), /외국인 -10주, 기관 \+5주/);
  assert.match(flowBlockReason('foreign', null), /자료 없음/);
  const now = at(DAY, '09:25');
  const quotes = new Map([['100000', q(10800)], ['100001', q(10150)], ['200000', q(10000)], ['200001', q(10000)]]);
  const market = { stock, brief, news: null };
  const r = rules('stk-follow-a-flow');
  let d = decideTick({ rules: r, ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now, flows: new Map([['100001', { foreignNet: -500, instNet: -20 }]]) });
  assert.equal(d.buys.length, 0);
  assert.match(d.skipped.map((s) => s.why).join(), /외국인 또는 기관 순매수 아님/);
  d = decideTick({ rules: r, ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now, flows: new Map([['100001', { foreignNet: 1200, instNet: -20 }]]) });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['100001']);
  assert.deepEqual(entryContext({}, d.buys[0], 'theme_followers').flow, { foreignNet: 1200, instNet: -20 });
  assert.equal(decideTick({ rules: r, ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now, flows: new Map() }).buys.length, 0, '자료 없으면 안 삼');
  assert.equal(decideTick({ rules: r, ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now }).buys.length, 1, 'flows null = 안 봄');
  assert.ok(validateRules(rules('stk-news-flow')).ok);
});

test('수급 기억: 받은 값은 5분, 토스가 모르는 종목(404)은 그날 끝까지 다시 안 묻고 다음 날 다시 묻는다 (12/24 저녁)', async () => {
  const { flowFresh, flowKeep, FLOW_TTL_MS } = await import('../protocol.mjs');
  const t0 = Date.parse('2026-12-24T05:00:00Z');
  const got = { at: t0, date: '2026-12-24', v: { foreignNet: 1, instNet: 2 } };
  const miss = { at: t0, date: '2026-12-24', v: null, missing: true };
  assert.equal(flowFresh(got, t0 + FLOW_TTL_MS - 1, '2026-12-24'), true);
  assert.equal(flowFresh(got, t0 + FLOW_TTL_MS + 1, '2026-12-24'), false, '5분 지나면 다시 받음');
  assert.equal(flowFresh(miss, t0 + 5 * 3600_000, '2026-12-24'), true, '404 종목은 그날 다시 안 물음');
  assert.equal(flowKeep(miss, t0 + 5 * 3600_000, '2026-12-24'), true, '정리할 때도 지우지 않음');
  assert.equal(flowFresh(miss, t0 + 86400_000, '2026-12-26'), false, '다음 장 운영일엔 다시 물음');
  assert.equal(flowKeep(miss, t0 + 86400_000, '2026-12-26'), false);
  assert.equal(flowKeep(got, t0 + FLOW_TTL_MS * 6 + 1, '2026-12-24'), false);
  assert.equal(flowFresh(null, t0, '2026-12-24'), false);
});
