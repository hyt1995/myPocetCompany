import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fxSeries,
  geckoSeries,
  kimchiPremium,
  mergeTrendSnapshot,
  parseTraffic,
  parseTrendsRss,
  periodStats,
  upbitSeries,
  weeklyTopTrends,
} from '../teams/newbiz/briefing/market.js';
import { extractJson, insufficientReasons, numberAllSources, validateCards } from '../teams/newbiz/briefing/cards.js';
import { assembleReport, chapterBody, keywordTable, marketTable, splitChapters } from '../teams/newbiz/briefing/assemble.js';
import { briefingNext } from '../teams/newbiz/steps.js';
import { scoreOf } from '../teams/newbiz/briefing/prompts.js';

const period = { from: '2026-11-23', to: '2026-11-29' };
const next = { from: '2026-11-30', to: '2026-12-06' };

test('기간 통계: 주간 종가·등락·고저·4주 등락', () => {
  const s = [
    { date: '2026-10-30', close: 90 },
    { date: '2026-11-20', close: 100 },
    { date: '2026-11-24', close: 104, high: 106, low: 99 },
    { date: '2026-11-27', close: 110, high: 112, low: 103 },
    { date: '2026-12-01', close: 200 }, // 기간 밖
  ];
  const r = periodStats(s, period);
  assert.equal(r.close, 110);
  assert.equal(r.asOf, '2026-11-27');
  assert.equal(r.changePct, 10);
  assert.equal(r.high, 112);
  assert.equal(r.low, 99);
  assert.equal(r.monthChangePct, 22.22);
  assert.equal(periodStats([{ date: '2026-12-01', close: 1 }], period), null);
});

test('환율: 원/달러·원/100엔·원/위안·원/바트', () => {
  const fx = fxSeries({ rates: { '2026-11-27': { KRW: 1400, JPY: 150, CNY: 7, THB: 35 } } });
  assert.equal(fx.usdkrw[0].close, 1400);
  assert.equal(fx.jpykrw[0].close, 933.33);
  assert.equal(fx.cnykrw[0].close, 200);
  assert.equal(fx.thbkrw[0].close, 40);
});

test('코인: 업비트·코인게코 변환과 김치 프리미엄', () => {
  const u = upbitSeries([{ candle_date_time_kst: '2026-11-27T09:00:00', trade_price: 140_000_000, high_price: 1, low_price: 1 }]);
  assert.deepEqual(u[0].date, '2026-11-27');
  const g = geckoSeries({ prices: [[Date.parse('2026-11-27T01:00:00Z'), 99000], [Date.parse('2026-11-27T14:00:00Z'), 100000]] });
  assert.equal(g.find((p) => p.date === '2026-11-27').close, 100000); // 14:00Z 는 한국 11-27 23시 → 같은 날 마지막 값
  assert.equal(kimchiPremium(141_400_000, 100_000, 1400), 1);
  assert.equal(kimchiPremium(null, 1, 1), null);
});

const RSS = `<rss><channel>
<item><title>환율</title><ht:approx_traffic>2,000+</ht:approx_traffic><pubDate>x</pubDate>
<ht:news_item><ht:news_item_title>원달러 1,400원 &amp; 돌파</ht:news_item_title><ht:news_item_url>https://news.example/a</ht:news_item_url><ht:news_item_source>한경</ht:news_item_source></ht:news_item>
</item>
<item><title><![CDATA[K-뷰티]]></title><ht:approx_traffic>1만+</ht:approx_traffic></item>
</channel></rss>`;

test('구글 트렌드 RSS 읽기와 검색량 숫자', () => {
  const items = parseTrendsRss(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '환율');
  assert.equal(items[0].traffic, 2000);
  assert.equal(items[0].news[0].title, '원달러 1,400원 & 돌파');
  assert.equal(items[1].title, 'K-뷰티');
  assert.equal(parseTraffic('1만+'), 10000);
  assert.equal(parseTraffic('5K+'), 5000);
  assert.equal(parseTraffic('?'), 0);
});

test('스냅샷 합치기와 주간 TOP: 검색량 → 등장한 날 수 순', () => {
  const day1 = { items: mergeTrendSnapshot({}, parseTrendsRss(RSS), 1) };
  const day1b = { items: mergeTrendSnapshot(day1.items, [{ title: '환율', traffic: 5000, trafficLabel: '5,000+', news: [] }], 2) };
  assert.equal(Object.values(day1b.items).find((x) => x.title === '환율').count, 2);
  const day2 = { items: mergeTrendSnapshot({}, [{ title: '환율', traffic: 100, trafficLabel: '100+', news: [] }, { title: '수능', traffic: 10000, trafficLabel: '1만+', news: [] }], 3) };
  const top = weeklyTopTrends([day1b, day2], 20);
  assert.deepEqual(top.map((t) => t.title), ['K-뷰티', '수능', '환율']); // 1만(1일) = 1만(1일) → 등장 횟수, 그다음 5천
  assert.equal(top.find((t) => t.title === '환율').days, 2);
  assert.equal(top.find((t) => t.title === '환율').traffic, 5000);
});

test('AI 답에서 JSON 꺼내기', () => {
  assert.deepEqual(extractJson('설명\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('앞 {"b":[1]} 뒤'), { b: [1] });
  assert.equal(extractJson('없음'), null);
});

test('사건 카드 검사: 출처 없음·기간 밖·형식 틀림은 버린다', () => {
  const sources = numberAllSources([[{ url: 'https://a.com', title: 'A' }, { url: 'https://b.com' }], [{ url: 'https://a.com' }]]);
  assert.deepEqual(sources.map((s) => s.ref), ['B1', 'B2']);
  const raw = {
    events: [
      { date: '2026-11-25', title: '미국 금리 동결', what: '연준이 동결', url: 'https://a.com' },
      { date: '2026-11-25', title: '지어낸 사건', what: '…', url: 'https://fake.com' },
      { date: '2026-12-02', title: '기간 밖', what: '…', url: 'https://a.com' },
      { date: '어제', title: '날짜 틀림', what: '…', url: 'https://a.com' },
      { date: '2026-11-26', title: '미국 금리 동결', what: '중복', url: 'https://b.com' },
    ],
    indices: [{ name: '코스피', close: '2,650.3', changePct: '-1.2%', date: '2026-11-28', url: 'https://b.com' }],
    calendar: [{ date: '2026-12-03', event: 'CPI', url: 'https://a.com' }, { date: '2026-12-20', event: '먼 일정' }],
    keywords: [{ keyword: '환율', why: '1400원', money: '상', url: 'https://b.com' }, { keyword: '환율', why: '중복' }],
  };
  const c = validateCards(raw, { period, next, sources });
  assert.deepEqual(c.events.map((e) => [e.title, e.ref]), [['미국 금리 동결', 'B1']]);
  assert.deepEqual(c.dropped, { noSource: 1, outOfRange: 2, badFormat: 1 });
  assert.equal(c.indices[0].close, 2650.3);
  assert.equal(c.indices[0].changePct, -1.2);
  assert.equal(c.calendar.length, 1);
  assert.equal(c.keywords.length, 1);
  assert.equal(insufficientReasons(c, { fx: [] }).length, 2); // 사건 1개 + 지수 1개뿐
  assert.equal(insufficientReasons({ ...c, events: [1, 2, 3] }, { fx: [{ close: 1400 }] }).length, 0);
});

test('표와 조립: 장 순서, 프로그램 표, 장 꺼내기', () => {
  const refs = { fx: 'P1', upbit: 'P2', gecko: 'P3', trends: 'P4' };
  const mt = marketTable({ indices: [{ name: '코스피', close: 2650.3, changePct: -1.2, ref: 'B2' }], fx: [{ label: '원/달러', close: 1400, changePct: 0.5, monthChangePct: 1, high: 1410, low: 1390 }], crypto: [{ label: '비트코인', krw: { close: 140e6, changePct: -12, high: 150e6, low: 130e6 }, premium: 1 }] }, refs);
  assert.match(mt, /\| 증시 \| 코스피 \| 2,650\.30 \| -1\.20% \|/);
  assert.match(mt, /원\/달러 \| 1,400\.00 \| \+0\.50%/);
  assert.match(mt, /비트코인 김치 프리미엄 \| \+1\.00%/);
  const kt = keywordTable([{ rank: 1, title: '환 율', trafficLabel: '2,000+' }], [{ keyword: '환율', why: '1400원 돌파', category: '경제', money: '상', ref: 'B2' }], refs);
  assert.match(kt, /\| 1 \| 환 율 \| 1400원 돌파 \[B2\] \| 경제 \| 2,000\+ \| 상 \|/);

  const parts = {
    A: '## 2. 시장을 움직인 사건\n사건\n## 3. 업종·테마 흐름\n업종\n## 4. 코인 시장\n코인',
    B: '## 5. 정치·정책·규제\n정책\n## 6. 핫 검색어 TOP 20\n검색어흐름글\n## 7. 해외 판매 시장\n해외\n## 8. 이번 주 개념 정리\n개념',
    C: '## 0. 이번 주 핵심 판단\n1. 핵심\n## 9. 지난주 전망 복기\n복기\n## 10. 다음 주 일정과 시나리오\n일정표\n## 11. 회사에 주는 의미와 제안\n제안',
  };
  const { text, missing } = assembleReport({ title: '브리핑', period, parts, tables: { market: mt, keywords: kt }, sources: [{ ref: 'B2', url: 'https://b.com', title: 'B' }] });
  assert.deepEqual(missing, []);
  const order = [...text.matchAll(/^## (\d+)\./gm)].map((m) => Number(m[1]));
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(text.indexOf('| 순위 | 키워드') < text.indexOf('검색어흐름글')); // 6장: 표가 먼저, 글이 뒤
  assert.match(text, /## 부록\. 출처\n\n- \[B2\] \[B\]\(https:\/\/b\.com\)/);
  assert.equal(chapterBody(text, 10), '일정표');
  assert.equal(splitChapters(parts.C)[11], '제안');
});

test('브리핑 단계 순서', () => {
  assert.equal(briefingNext(undefined), 'data');
  assert.equal(briefingNext({ status: 'done' }), 'data'); // 예전 형식은 새로 시작
  assert.equal(briefingNext({ version: 2, stage: 'data' }), 'collect');
  assert.equal(briefingNext({ version: 2, stage: 'insufficient', collectAttempts: 1 }), 'collect');
  assert.equal(briefingNext({ version: 2, stage: 'insufficient', collectAttempts: 2 }), null);
  assert.equal(briefingNext({ version: 2, stage: 'collected' }), 'write');
  assert.equal(briefingNext({ version: 2, stage: 'drafted' }), 'lead');
  assert.equal(briefingNext({ version: 2, stage: 'written' }), 'review');
  assert.equal(briefingNext({ version: 2, stage: 'done' }), null);
  assert.equal(briefingNext({ version: 2, stage: 'below' }), null);
});

test('팀장 채점 합계 (항목 최대점 넘으면 잘라 냄)', () => {
  assert.equal(scoreOf({ scores: { events: 20, numbers: 15, company: 15, clean: 15, market: 10, keywords: 10, concepts: 10, scenarios: 5 } }), 100);
  assert.equal(scoreOf({ scores: { events: 99, numbers: 'x' } }), 20);
  assert.equal(scoreOf(null), null);
});
