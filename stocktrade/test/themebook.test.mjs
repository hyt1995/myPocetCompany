// 테마 사전 (themebook.mjs) + 테마 사전 직원 (universe.themeBookDays), 2026-12-26 저녁
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideTick, entryContext, newLedger, resolveUniverse, themeBookLeaders, themesForBook } from '../engine.mjs';
import { PRESETS, ROSTER_ADDITIONS, describeRules, rosterAdditions, validateRules } from '../protocol.mjs';
import { BOOK_FOLLOWERS, bookSummary, bookThemes, emptyBook, mergeBrief, themeKey } from '../themebook.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = '2026-12-28';
const rules = (id) => JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === id).rules));
const th = (name, leader, followers) => ({ name, leader: { symbol: leader, name: `대장${leader}` }, followers: followers.map((s) => ({ symbol: s, name: `수혜${s}` })) });
const q = (p, b = 10000) => ({ price: p, base: b });
const stock = { at: at(DAY, '09:40'), mood: { score: 20 }, candidates: [], rankings: { amount: [], gainers: [], losers: [] } };

// 지난 분석 3개: 12/22 로봇(15일 넘음 → 10일 사전에선 빠짐), 12/23 원전·우주, 12/26 보안 + 원전 다시(대장 바뀜)
function sampleBook() {
  let b = emptyBook();
  b = mergeBrief(b, { id: '2026-12-10_0850', at: at('2026-12-10', '08:50'), stock: { themes: [th('로봇', '300000', ['300001'])] } });
  b = mergeBrief(b, { id: '2026-12-23_1220', at: at('2026-12-23', '12:20'), stock: { themes: [th('원전', '400000', ['400001', '400002']), th('우주 항공', '500000', ['500001'])] } });
  b = mergeBrief(b, { id: '2026-12-26_1620', at: at('2026-12-26', '16:20'), stock: { themes: [th('보안', '600000', ['600001']), th('원전', '400009', ['400003', '400001'])] } });
  return b;
}

test('테마 사전: 분석을 더하면 이름(공백·대소문자 무시)별로 모으고, 대장은 최근 것, 수혜주는 최근 것부터, 같은 분석은 한 번만', () => {
  const b = sampleBook();
  assert.equal(themeKey('우주 항공'), themeKey('우주항공'));
  const won = b.themes[themeKey('원전')];
  assert.equal(won.leader.symbol, '400009');
  assert.deepEqual(won.followers.map((f) => f.symbol), ['400003', '400001', '400002']);
  assert.equal(won.seen, 2);
  assert.equal(mergeBrief(b, { id: '2026-12-26_1620', at: at('2026-12-26', '16:20'), stock: { themes: [th('새테마', '700000', ['700001'])] } }), b, '같은 분석 id 는 다시 안 더함');
  // 예전 분석이 늦게 와도 대장은 최근 것 그대로
  const late = mergeBrief(b, { id: 'old', at: at('2026-12-20', '08:50'), stock: { themes: [th('원전', '411111', ['400004'])] } });
  assert.equal(late.themes[themeKey('원전')].leader.symbol, '400009');
  // 이상한 종목코드·대장 없는 테마는 버림, 수혜주는 BOOK_FOLLOWERS 개까지
  const many = mergeBrief(emptyBook(), { id: 'x', at: at(DAY, '08:50'), stock: { themes: [{ name: '대장없음', followers: [{ symbol: '111111' }] }, th('많음', '800000', ['800001', '800002', '800003', '800004', '800005', '800006', '800007', 'bad'])] } });
  assert.equal(Object.keys(many.themes).length, 1);
  assert.equal(many.themes[themeKey('많음')].followers.length, BOOK_FOLLOWERS);
});

test('테마 사전: 지난 N일 안 테마만, 최근 것부터, 미래 분석은 안 씀', () => {
  const b = sampleBook();
  const now = at(DAY, '09:40');
  assert.deepEqual(bookThemes(b, now, 10).map((t) => t.name), ['원전', '보안', '우주 항공']); // 원전·보안은 같은 분석(12/26) → 먼저 사전에 있던 순서
  assert.deepEqual(bookThemes(b, at('2026-12-24', '09:40'), 10).map((t) => t.name), ['우주 항공'], '12/26 에 처음·다시 나온 테마는 12/24 에 안 보임 (원전은 12/26 lastAt)');
  assert.equal(bookThemes(b, now, 0).length, 0);
  assert.deepEqual(bookSummary(b, now, 10), { themes: 3, followers: 5, briefs: 3 });
});

test('규칙표: 테마 사전 직원 통과·켠 채 등록, themeBookDays 는 theme_followers 만·1~20', () => {
  const r = rules('stk-follow-a-book');
  assert.ok(validateRules(r).ok);
  // 수혜주 A 와 다른 곳은 universe.themeBookDays 하나
  const a = rules('stk-follow-a');
  assert.deepEqual({ ...r, universe: { ...r.universe, themeBookDays: undefined } }, { ...a, universe: { ...a.universe, themeBookDays: undefined } });
  const bad = rules('stk-follow-a-book');
  bad.universe.themeBookDays = 21;
  assert.match(validateRules(bad).problems.join(), /themeBookDays/);
  const lead = rules('stk-leader-follow');
  lead.universe.themeBookDays = 5;
  assert.match(validateRules(lead).problems.join(), /theme_followers 일 때만/);
  assert.ok(ROSTER_ADDITIONS.some((x) => x.id === 'stk-follow-a-book'));
  const add = rosterAdditions([{ id: 'stk-follow-a', presetId: 'stk-follow-a', rules: rules('stk-follow-a') }]);
  const m = add.find((x) => x.id === 'stk-follow-a-book');
  assert.equal(m.active, true);
  assert.equal(m.rules.universe.themeBookDays, 10);
  assert.match(describeRules(m.rules).join('\n'), /테마 사전: 오늘 AI 분석 테마에 더해 지난 10일/);
});

test('테마 사전 직원: 대장 현재가 전에는 빈 목록, 대장이 +5% 넘은 테마만 많이 오른 대장 순, 오늘 테마 먼저(같은 이름 한 번)', () => {
  const now = at(DAY, '09:40');
  const brief = { id: 'today', at: at(DAY, '08:50'), stock: { watch: [], avoid: [], themes: [th('보안', '600000', ['600002'])] } };
  const market = { stock, brief, news: null, themeBook: sampleBook() };
  const r = rules('stk-follow-a-book');
  assert.deepEqual(resolveUniverse(r, market, now), []);
  assert.deepEqual(themeBookLeaders(r, market, now).map((l) => l.symbol), ['600000', '400009', '500000']);
  assert.deepEqual(themesForBook(r, market, now).map((t) => [t.name, t.today, t.daysAgo]), [['보안', true, 0], ['원전', false, 1], ['우주 항공', false, 4]]);
  const quotes = new Map([
    ['600000', q(10300)], // 보안 대장 +3% → 안 봄
    ['400009', q(10600)], // 원전 대장 +6%
    ['500000', q(11200)], // 우주 대장 +12% → 먼저
  ]);
  const u = resolveUniverse(r, market, now, quotes);
  assert.deepEqual(u.map((x) => x.symbol), ['500001', '400003', '400001', '400002']);
  assert.deepEqual(u[0].themeBook, { daysAgo: 4 });
  assert.equal(u[1].leader.symbol, '400009');
  // 수혜주 A(사전 없음)는 quotes 를 줘도 예전과 똑같이 오늘 테마만
  assert.deepEqual(resolveUniverse(rules('stk-follow-a'), market, now, quotes).map((x) => x.symbol), ['600002']);
  // 사전이 없으면(예전 하루 기록 다시 돌려 보기) 오늘 테마만
  assert.deepEqual(resolveUniverse(r, { ...market, themeBook: null }, now, new Map([['600000', q(10600)]])).map((x) => x.symbol), ['600002']);
});

test('테마 사전 직원: 오늘 분석이 없어도 지난 테마로 사고, 이유·체결 기록에 테마 사전 표시 (수혜주 A 는 분석을 기다림)', () => {
  const now = at(DAY, '09:40');
  const market = { stock, brief: null, news: null, themeBook: sampleBook() };
  const quotes = new Map([
    ['400009', q(10600)],
    ['400003', q(10100)], // +1% → 삼
    ['400001', q(10500)], // +5% → 너무 오름
    ['400002', q(10000)], // 0% → 삼
    ['500000', q(10100)],
    ['600000', q(10000)],
  ]);
  const d = decideTick({ rules: rules('stk-follow-a-book'), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['400003', '400002'], JSON.stringify({ s: d.skipped, n: d.notes }));
  assert.match(d.buys[0].reason, /테마 원전 \(대장 대장400009 6%\) \[테마 사전, 1일 전 분석\]/);
  assert.deepEqual(entryContext({}, d.buys[0], 'theme_followers').theme, { name: '원전', leader: { symbol: '400009', name: '대장400009', changePct: 6 }, fromBook: true, daysAgo: 1 });
  assert.match(d.skipped.map((s) => s.why).join(), /등락률 5%/);
  const a = decideTick({ rules: rules('stk-follow-a'), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now });
  assert.deepEqual(a.buys, []);
  assert.match(a.notes.join(), /오늘 AI 분석이 아직 없어서/);
});
