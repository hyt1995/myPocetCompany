// 뉴스 속보 직원 (news_flash, 2026-12-23): 호재 첫 보도 뒤 N분 안, 아직 덜 오른 종목을 바로 산다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideTick, entryContext, freshNews, newLedger, resolveUniverse } from '../engine.mjs';
import { PRESETS, validateRules } from '../protocol.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = '2026-12-24';
const rules = (id = 'stk-news-flash') => JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === id).rules));
const sig = (symbol, name, hhmm, over = {}) => ({ symbol, name, date: DAY, tone: 'good', strength: 2, tags: ['수주'], title: `${name}, 대규모 수주`, link: 'https://n.news.naver.com/x', pubAt: at(DAY, hhmm), seenAt: at(DAY, hhmm), count: 1, ...over });
const news = (signals) => ({ at: at(DAY, '09:10'), date: DAY, signals });
// 현황판 자료는 장 전(08:30) 것 — 뉴스 직원은 이걸 안 본다
const stock = { at: at(DAY, '08:30'), mood: { score: 20 }, candidates: [], rankings: { amount: [], gainers: [], losers: [] } };

test('규칙표: news_flash 는 뉴스 칸이 있어야 하고, 다른 출처에는 뉴스 칸을 못 쓴다', () => {
  assert.ok(validateRules(rules()).ok);
  const r = rules();
  delete r.filters.newsMaxAgeMin;
  assert.match(validateRules(r).problems.join(), /newsMaxAgeMin/);
  const c = JSON.parse(JSON.stringify(PRESETS[0].rules));
  c.filters.newsMinStrength = 2;
  assert.match(validateRules(c).problems.join(), /news_flash 일 때만/);
});

test('freshNews: 첫 보도 후 N분 안·강도 이상·악재 없음만, 최신 먼저', () => {
  const now = at(DAY, '09:12');
  const doc = news([
    sig('111111', '가나바이오', '09:05'),
    sig('222222', '다라전자', '08:40'), // 32분 지남
    sig('333333', '마바', '09:08', { tone: 'bad', badTitle: '마바 유상증자' }),
    sig('444444', '사아', '09:10', { strength: 1 }),
    sig('555555', '어제것', '09:09', { date: '2026-12-23' }),
  ]);
  assert.deepEqual(freshNews(doc, now, { maxAgeMin: 20, minStrength: 1 }).map((s) => s.symbol), ['444444', '111111']);
  assert.deepEqual(freshNews(doc, now, { maxAgeMin: 20, minStrength: 2 }).map((s) => s.symbol), ['111111']);
});

test('장 초반 09:10: 현황판이 장 전 자료·분위기 20 이어도 뉴스 직원은 산다. 이미 많이 오른 건 안 삼', () => {
  const now = at(DAY, '09:10');
  const quotes = new Map([
    ['111111', { price: 10300, base: 10000 }], // +3%
    ['444444', { price: 10900, base: 10000 }], // +9% → 범위(-3~5%) 밖
  ]);
  const market = { stock, brief: null, news: news([sig('111111', '가나바이오', '09:05'), sig('444444', '사아', '09:07')]) };
  const d = decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes, market, nowMs: now });
  assert.deepEqual(d.buys.map((b) => b.symbol), ['111111'], JSON.stringify(d));
  assert.match(d.buys[0].reason, /호재 보도 5분 뒤 \(수주\)/);
  assert.equal(d.buys[0].news.delayMin, 5);
  assert.match(d.skipped.map((s) => s.why).join(), /등락률 9%/);
  const ctx = entryContext({ stockMood: 20 }, d.buys[0], 'news_flash');
  assert.equal(ctx.news.title, '가나바이오, 대규모 수주');
  // 같은 종목 universe 이름은 뉴스에서
  assert.equal(resolveUniverse(rules(), market, now).find((u) => u.symbol === '111111').name, '가나바이오');
});

test('뉴스 신호 문서가 없으면 사지 않고 이유를 남긴다. 다른 직원은 예전처럼 현황판 자료를 본다', () => {
  const now = at(DAY, '09:10');
  const d = decideTick({ rules: rules(), ledger: newLedger(10_000_000), positions: [], quotes: new Map(), market: { stock, brief: null, news: null }, nowMs: now });
  assert.match(d.notes.join(), /뉴스 속보 신호가 아직 없어서/);
  const other = decideTick({ rules: JSON.parse(JSON.stringify(PRESETS[0].rules)), ledger: newLedger(10_000_000), positions: [], quotes: new Map(), market: { stock, brief: null, news: null }, nowMs: at(DAY, '09:15') });
  assert.match(other.notes.join(), /장 전 자료|분위기/);
});
