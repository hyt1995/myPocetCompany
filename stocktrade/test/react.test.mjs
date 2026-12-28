// 수혜주 반응 기록 (react.mjs), 2026-12-27 아침 — 지시서 #10 3-5
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REACT_COST_PCT, REACT_FOLLOWERS, REACT_MAX_THEMES, followARules, reactLeaders, reactNeed, reactionReport, recordReact } from '../react.mjs';
import { newDayRecord, recordTick } from '../replay.mjs';
import { emptyBook, mergeBrief, themeKey } from '../themebook.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = '2026-12-28';
const th = (name, leader, followers) => ({ name, leader: { symbol: leader, name: `대장${leader}` }, followers: followers.map((s) => ({ symbol: s, name: `수혜${s}` })) });
const q = (p, b = 10000) => ({ price: p, base: b });

// 오늘 08:50 분석: 원전(400000) · 보안(600000). 사전: 12/23 우주(500000)
function market() {
  let book = emptyBook();
  book = mergeBrief(book, { id: '2026-12-23_1220', at: at('2026-12-23', '12:20'), stock: { themes: [th('우주', '500000', ['500001', '500002'])] } });
  const brief = { id: `${DAY}_0850`, at: at(DAY, '08:50'), stock: { themes: [th('원전', '400000', ['400001', '400002', '400000']), th('보안', '600000', ['600001'])], watch: [], avoid: [] } };
  return { stock: null, brief, news: null, themeBook: book };
}

test('대장주 목록 = 오늘 AI 테마 + 테마 사전 10일 (테마 사전 직원과 같은 목록)', () => {
  const ls = reactLeaders(market(), at(DAY, '09:30')).map((l) => l.symbol);
  assert.deepEqual(ls, ['400000', '600000', '500000']);
});

test('대장이 +5% 에 처음 닿은 판단부터 그 테마 대장·수혜주 가격을 장 끝까지 (대장이 다시 내려가도), 판단·하루 기록 syms 와 따로', () => {
  const mk = market();
  const rec = newDayRecord(DAY);
  // 09:30 원전 대장 +4% (안 닿음), 사전 우주 대장 +6%
  let t = at(DAY, '09:30');
  let quotes = new Map([['400000', q(10400)], ['600000', q(10100)], ['500000', q(10600)]]);
  let need = reactNeed(rec, mk, t, quotes);
  assert.deepEqual([...need.keys()].sort(), ['500000', '500001', '500002']);
  quotes = new Map([...quotes, ['500001', q(10100)], ['500002', { price: 9900, base: null }]]);
  recordReact(rec, { nowMs: t, market: mk, quotes });
  const uk = rec.react.th[themeKey('우주')];
  assert.equal(uk.i, 5);
  assert.equal(uk.o, 0, '테마 사전에서 온 테마');
  assert.equal(uk.lc, 6);
  assert.equal(uk.f['500001'].px[5], 10100);
  assert.equal(uk.f['500002'].b, null);
  assert.equal(rec.react.th[themeKey('원전')], undefined);
  assert.deepEqual(rec.syms, {}, '하루 기록 syms 칸은 안 건드림');
  // 09:35 원전 대장 +7% → 원전 추가 (수혜주에서 대장 자신은 뺌), 우주 대장 +2% 로 내려가도 우주 계속
  t = at(DAY, '09:35');
  quotes = new Map([['400000', q(10700)], ['600000', q(10000)], ['500000', q(10200)], ['500001', q(10300)], ['500002', { price: 9800, base: 10000 }]]);
  need = reactNeed(rec, mk, t, quotes);
  assert.ok(need.has('400001') && need.has('400002') && need.has('500001'));
  quotes.set('400001', q(10050));
  quotes.set('400002', q(10350));
  recordReact(rec, { nowMs: t, market: mk, quotes });
  const won = rec.react.th[themeKey('원전')];
  assert.equal(won.o, 1);
  assert.deepEqual(Object.keys(won.f), ['400001', '400002']);
  assert.equal(uk.f['500001'].px[6], 10300);
  assert.equal(uk.f['500002'].b, 10000, '나중에 받은 전일 종가 채움');
  assert.equal(uk.i, 5, '닿은 판단 번호는 처음 것 그대로');
  // 장 밖·다른 날은 안 씀
  const before = JSON.stringify(rec);
  recordReact(rec, { nowMs: at(DAY, '15:30'), market: mk, quotes });
  recordReact(rec, { nowMs: at('2026-12-29', '10:00'), market: mk, quotes });
  assert.equal(JSON.stringify(rec), before);
  // 기존 하루 기록(recordTick)은 react 칸을 그대로 둔다
  recordTick(rec, { nowMs: at(DAY, '09:40'), market: mk, quotes: new Map([['111111', q(5000)]]), members: [] });
  assert.ok(rec.react.th[themeKey('원전')]);
});

test('닿은 대장이 없으면 react 칸을 만들지 않고, 하루 테마 수 한도·수혜주 수 한도를 지킨다', () => {
  const rec = newDayRecord(DAY);
  recordReact(rec, { nowMs: at(DAY, '10:00'), market: market(), quotes: new Map([['400000', q(10100)]]) });
  assert.equal(rec.react, undefined);
  const themes = Array.from({ length: REACT_MAX_THEMES + 3 }, (_, k) => th(`테마${k}`, String(700000 + k * 10), Array.from({ length: 9 }, (_, j) => String(700000 + k * 10 + j + 1))));
  const mk = { brief: { id: 'b', at: at(DAY, '08:50'), stock: { themes } }, themeBook: null };
  const quotes = new Map(themes.map((t, k) => [t.leader.symbol, q(10500 + k * 10)]));
  recordReact(rec, { nowMs: at(DAY, '10:00'), market: mk, quotes });
  const keys = Object.keys(rec.react.th);
  assert.equal(keys.length, REACT_MAX_THEMES);
  assert.ok(!keys.includes(themeKey('테마0')), '많이 오른 대장부터 → 가장 적게 오른 테마0 이 빠짐');
  assert.ok(Object.values(rec.react.th).every((x) => Object.keys(x.f).length === REACT_FOLLOWERS));
  assert.equal(reactNeed(rec, mk, at(DAY, '10:05'), quotes).size, REACT_MAX_THEMES * (REACT_FOLLOWERS + 1), '한도가 차면 새 테마는 안 묻는다');
});

// 하루 기록을 손으로 만든다: 테마 1개, 닿은 판단 i0, 수혜주별 가격 배열
function dayWith(day, i0, followers, { o = 1, leaderPx = null } = {}) {
  const rec = newDayRecord(day);
  const f = {};
  for (const [sym, b, px] of followers) f[sym] = { n: `수혜${sym}`, b, px };
  rec.react = { v: 1, lp: 5, th: { t: { n: '원전', o, d: o ? 0 : 3, i: i0, lc: 6.2, L: { s: '400000', n: '대장', b: 10000, px: leaderPx || [] }, f } } };
  return rec;
}
const series = (i0, start, steps) => {
  const px = Array(i0).fill(null);
  px.push(start);
  for (const s of steps) px.push(s);
  return px;
};

test('반응표: 15·30·60분 뒤·장 끝 움직임, 수혜주 A 식으로 샀다면(손절·익절은 그 값, 비용 0.43% 뺌), 앞·뒤 절반, 오늘 테마 vs 사전', () => {
  assert.equal(REACT_COST_PCT, 0.43);
  const R = followARules();
  assert.deepEqual([R.minChangePct, R.maxChangePct, R.takeProfitPct, R.stopLossPct, R.windowStart, R.windowEnd, R.closeAt], [-2, 3, 4, 2.5, '09:15', '14:00', '15:10']);
  const i0 = 5; // 09:30
  // A: +1% 에서 → 익절 (+4.2% 관측 → +4% 로 봄). B: +2% 에서 → 손절 (−3% 관측 → −2.5%). C: +5% (등락률 범위 밖 → 샀다면 계산 제외). D: 전일 종가 모름
  const a = series(i0, 10100, [10200, 10300, 10400, 10526, 10600]);
  const b = series(i0, 10200, [10100, 9894]);
  const c = series(i0, 10500, [10600, 10700, 10800, 10900, 11000, 11100, 11200, 11300, 11400, 11500, 11600, 11700]);
  const dpx = series(i0, 5000, [5100]);
  const day1 = dayWith('2026-12-28', i0, [['400001', 10000, a], ['400002', 10000, b], ['400003', 10000, c], ['400004', null, dpx]], { leaderPx: series(i0, 10620, [10700, 10800, 10900]) });
  // 둘째 날 (테마 사전): 시간 정리 — 14:00 뒤 닿음은 사는 시간 밖, 13:50 닿음 → 15:10 정리 값
  const i1 = Math.round((13 * 60 + 50 - (9 * 60 + 5)) / 5); // 57
  const e = series(i1, 10000, Array.from({ length: 74 - i1 }, (_, k) => 10000 + (k + 1) * 5));
  const day2 = dayWith('2026-12-29', i1, [['400005', 10000, e]], { o: 0 });
  const r = reactionReport([day2, day1, newDayRecord('2026-12-30')]);
  assert.equal(r.days, 2);
  assert.equal(r.themeDays, 2);
  assert.equal(r.samples, 5);
  assert.equal(r.noBase, 1);
  assert.equal(r.firstDay, '2026-12-28');
  // 15분 뒤 (3판단 뒤): a 10400/10100 = +2.97, c 10800/10500 = +2.86, e +0.15 / b·d 자료 없음
  assert.deepEqual([r.horizons[0].label, r.horizons[0].follower.n, r.horizons[0].follower.avg], ['15분 뒤', 3, 1.99]);
  assert.equal(r.horizons[0].leader.avg, 2.64); // 10900/10620
  assert.equal(r.close.follower.n, 5);
  assert.equal(r.sim.n, 3);
  const nets = [4 - 0.43, -2.5 - 0.43];
  const eRet = Math.round(((10000 + (Math.round((15 * 60 + 10 - (9 * 60 + 5)) / 5) - i1) * 5) / 10000 - 1) * 10000) / 100; // 15:10 판단 가격
  assert.equal(r.sim.firstNet, Math.round(((nets[0] + nets[1]) / 2) * 100) / 100);
  assert.equal(r.sim.secondNet, Math.round((eRet - 0.43) * 100) / 100);
  assert.equal(r.simToday.n, 2);
  assert.equal(r.simBook.n, 1);
  assert.equal(r.reachTake, 40); // a·c (+4% 이상) / 5
  assert.equal(r.recent[0].day, '2026-12-29', '최근 것부터');
  assert.equal(r.recent[0].at, '13:50');
  assert.ok(!JSON.stringify(r).includes('undefined'));
  // 기록 없는 날만 있으면 표본 0
  const empty = reactionReport([newDayRecord(DAY)]);
  assert.deepEqual([empty.days, empty.samples, empty.sim.n, empty.sim.avgNet], [0, 0, 0, null]);
});

test('닿은 판단에 수혜주 가격을 못 받았으면 다음 판단 가격으로, 그 뒤도 없으면 표본에서 뺌', () => {
  const px = [null, null, null, 10000, 10100, 10200];
  const r = reactionReport([dayWith(DAY, 2, [['400001', 10000, px], ['400002', 10000, [null, null, null, null, 9000]]])]);
  assert.equal(r.samples, 1);
  assert.equal(r.recent[0].at, '09:20');
});
