// 시장 현황판 순수 로직 테스트: npm run test:marketwatch

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { briefMarkdown, buildAnalysisInput, parseBrief, perplexityQueries } from '../brief.mjs';
import {
  coinCandidates,
  coinMood,
  coinUniverse,
  dedupeNews,
  extractArticleText,
  kimchiPremium,
  moodLabel,
  nextRunAt,
  normalizeNews,
  parseRss,
  stockCandidates,
  stockMood,
  stockMoodInputs,
} from '../compute.mjs';
import { DEFAULT_SETTINGS, cleanSettings, diffSettings } from '../protocol.mjs';

const KST = 9 * 3600_000;
const kstMs = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi) - KST;

test('조사 설정: 기본값 채우기, 모르는 항목·범위 밖은 실패', () => {
  const ok = cleanSettings({ coin: { topN: 20 }, notes: '반도체 위주' });
  assert.equal(ok.settings.coin.topN, 20);
  assert.equal(ok.settings.stock.topN, DEFAULT_SETTINGS.stock.topN);
  assert.equal(ok.settings.notes, '반도체 위주');
  assert.equal(cleanSettings({ coin: { leverage: 3 } }).settings, null);
  assert.equal(cleanSettings({ stock: { topN: 500 } }).settings, null);
  const kw = cleanSettings({ stock: { newsKeywords: ['방산', '방산', ' 2차전지 ', 'a'] } });
  assert.deepEqual(kw.settings.stock.newsKeywords, ['방산', '2차전지']);
  const changes = diffSettings(DEFAULT_SETTINGS, ok.settings);
  assert.deepEqual(changes.map((c) => c.path), ['coin.topN', 'notes']);
});

test('분위기 점수: 없는 부분은 빼고 다시 나눈다', () => {
  const m = coinMood({ fearGreed: 20, btcChangePct: -5, breadthPct: 10, mcapChangePct: -4 });
  assert.ok(m.score < 25);
  assert.equal(m.label, '매우 나쁨');
  const only = coinMood({ fearGreed: 80, btcChangePct: null, breadthPct: null, mcapChangePct: null });
  assert.equal(only.score, 80);
  assert.equal(coinMood({}).score, null);
  const s = stockMood({ indexChangePct: 1, breadthPct: 60, netBuyKrw: 2e11 });
  assert.equal(s.score, Math.round((62 * 35 + 60 * 35 + 70 * 30) / 100));
  assert.equal(moodLabel(50), '보통');
});

test('코인: 스테이블·레버리지 제외, 거래대금 순, 후보와 김프', () => {
  const t = (symbol, qv, ch, last = 1) => ({ symbol, quoteVolume: String(qv), priceChangePercent: String(ch), lastPrice: String(last) });
  const uni = coinUniverse([t('BTCUSDT', 9e9, 1, 100000), t('USDCUSDT', 8e9, 0), t('ETHUPUSDT', 7e9, 5), t('SOLUSDT', 5e8, 8), t('TINYUSDT', 1e5, 40), t('ETHBTC', 1e9, 1)], {
    minQuoteVolumeUsdt: 1e6,
  });
  assert.deepEqual(uni.all.map((r) => r.base), ['BTC', 'SOL', 'TINY']);
  assert.deepEqual(uni.liquid.map((r) => r.base), ['BTC', 'SOL']);
  const cands = coinCandidates(uni.liquid, 30, 5);
  assert.equal(cands[0].symbol, 'SOL/USDT');
  assert.equal(kimchiPremium(141_000_000, 100_000, 1_400), 0.71);
  assert.equal(kimchiPremium(null, 1, 1), null);
});

test('주식: 후보 = 상승률 상위 ∩ 거래대금 상위, 분위기 재료', () => {
  const rankings = {
    amount: [
      { symbol: '000001', name: 'A', price: 100, changePct: 12, tradingAmount: 5e11 },
      { symbol: '000002', name: 'B', price: 100, changePct: -1, tradingAmount: 4e11 },
    ],
    gainers: [
      { symbol: '000009', name: 'Z', changePct: 30, rank: 1 },
      { symbol: '000001', name: 'A', changePct: 12, rank: 2 },
    ],
  };
  const c = stockCandidates(rankings, { '000001': ['투자주의'] }, 30, 10);
  assert.equal(c.length, 1);
  assert.equal(c[0].symbol, '000001');
  assert.deepEqual(c[0].warnings, ['투자주의']);
  const inputs = stockMoodInputs({
    indices: [{ changePct: 1 }, { changePct: -0.5 }],
    rankings,
    investors: { KOSPI: [{ foreignerNet: 1e11, institutionNet: -2e10 }], KOSDAQ: [{ foreignerNet: 1e10, institutionNet: 0 }] },
  });
  assert.equal(inputs.indexChangePct, 0.25);
  assert.equal(inputs.breadthPct, 50);
  assert.equal(inputs.netBuyKrw, 9e10);
  assert.equal(stockMoodInputs(null).indexChangePct, null);
});

test('시간표: 코인 매시 5분, 주식 평일 슬롯만', () => {
  assert.equal(nextRunAt('coin', kstMs(2026, 12, 14, 10, 3)), kstMs(2026, 12, 14, 10, 5));
  assert.equal(nextRunAt('coin', kstMs(2026, 12, 14, 10, 5)), kstMs(2026, 12, 14, 11, 5));
  // 월요일 08:00 → 08:30, 15:30 → 16:00, 16:00 → 화요일 08:30
  assert.equal(nextRunAt('stock', kstMs(2026, 12, 14, 8, 0)), kstMs(2026, 12, 14, 8, 30));
  assert.equal(nextRunAt('stock', kstMs(2026, 12, 14, 15, 30)), kstMs(2026, 12, 14, 16, 0));
  assert.equal(nextRunAt('stock', kstMs(2026, 12, 14, 16, 0)), kstMs(2026, 12, 15, 8, 30));
  // 토요일 → 월요일 08:30
  assert.equal(nextRunAt('stock', kstMs(2026, 12, 12, 12, 0)), kstMs(2026, 12, 14, 8, 30));
});

test('뉴스: 본문 꺼내기, RSS, 정리·중복 제거', () => {
  const html = `<html><body><div id="dic_area"><strong>속보</strong> 삼성전자가 HBM4 공급 계약을 맺었다.<br>계약 규모는 ${'크다 '.repeat(40)}</div></div><p>광고</p></body></html>`;
  const text = extractArticleText(html, 200);
  assert.ok(text.startsWith('속보 삼성전자가 HBM4 공급 계약을 맺었다.'));
  assert.ok(text.length <= 200);
  const rss = parseRss('<rss><channel><item><title><![CDATA[BTC hits &amp; holds]]></title><link>https://x.test/a</link><pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>');
  assert.equal(rss[0].title, 'BTC hits & holds');
  assert.equal(rss[0].link, 'https://x.test/a');
  const items = normalizeNews(
    [
      { title: '<b>방산</b> 급등', description: '요약 &quot;a&quot;', link: 'https://n.news.naver.com/1', originallink: 'https://a.test/1', pubDate: 'Sat, 12 Dec 2026 10:00:00 +0900' },
      { title: '방산 급등', description: '', link: 'https://n.news.naver.com/2', originallink: 'https://b.test/2', pubDate: '' },
    ],
    '방산',
  );
  assert.equal(items[0].title, '방산 급등');
  assert.equal(items[0].desc, '요약 "a"');
  assert.equal(dedupeNews(items).length, 1);
});

const coin = {
  at: Date.now(),
  mood: { score: 40, label: '나쁨' },
  moodInputs: { fearGreed: 30 },
  top: [{ symbol: 'BTC/USDT' }, { symbol: 'SOL/USDT' }],
  candidates: [{ symbol: 'SOL/USDT', base: 'SOL', changePct: 8, quoteVolume: 5e8, volumeRank: 2 }],
  movers: { losers: [{ symbol: 'XRP/USDT', base: 'XRP', changePct: -9 }] },
  rss: [{ source: 'CoinDesk', title: 'SOL ETF', link: 'https://c.test/sol', pubAt: Date.now() }],
  news: { items: [] },
};
const stock = {
  at: Date.now(),
  mood: { score: 60, label: '좋음' },
  moodInputs: {},
  candidates: [{ symbol: '012450', name: '한화에어로스페이스', changePct: 9, tradingAmount: 9e11, amountRank: 1, warnings: [] }],
  rankings: { amount: [], gainers: [], losers: [] },
  dart: { date: '2026-12-14', hot: [{ rceptNo: '1', corp: '한화에어로스페이스', symbol: '012450', title: '단일판매ㆍ공급계약체결', url: 'https://dart.test/1' }], forSymbols: {} },
  news: { items: [{ query: '한화에어로스페이스', about: '012450', title: '폴란드 수출 계약', desc: '요약', link: 'https://n.news.naver.com/9', originalLink: '', pubAt: Date.now(), body: '본문' }] },
};

test('AI 재료: 출처 번호를 붙이고, 퍼플렉시티 검색어는 설정 수 안에서', () => {
  const { text, sources } = buildAnalysisInput({ coin, stock, pplx: [{ query: 'q', results: [{ title: 'P', url: 'https://p.test', snippet: '내용', date: null }] }] });
  assert.match(text, /\[d1\] 한화에어로스페이스\(012450\)/);
  assert.match(text, /\[n1\] \(후보 012450/);
  assert.deepEqual(
    sources.map((s) => s.ref),
    ['r1', 'd1', 'n1', 'p1'],
  );
  assert.equal(perplexityQueries(coin, stock, 2).length, 2);
  assert.equal(perplexityQueries(coin, stock, 10)[0], '한화에어로스페이스 주가 오늘 상승 이유');
});

test('AI 결과 검사: 재료에 없는 종목·출처는 버린다', () => {
  const { sources } = buildAnalysisInput({ coin, stock });
  const reply = JSON.stringify({
    headline: '방산 강세, 코인은 약세',
    coin: { view: 'v', watch: [{ symbol: 'SOL', why: 'ETF', risk: '추격', refs: ['r1', 'x9'] }, { symbol: 'PEPE/USDT', why: '?' }], avoid: [] },
    stock: {
      view: 'v',
      themes: [{ name: '방산', why: '수출', leader: { symbol: '012450', name: '?' }, followers: [{ symbol: '999999', name: '가짜' }], refs: ['d1'] }],
      watch: [{ symbol: '012450', why: '계약', refs: ['n1'] }],
      avoid: [{ symbol: '123456', why: '없는 종목' }],
    },
    risks: ['환율'],
    research_gaps: ['방산 검색어 추가'],
  });
  const b = parseBrief(`설명 ${reply} 끝`, { coin, stock, sources });
  assert.deepEqual(b.coin.watch.map((w) => w.symbol), ['SOL/USDT']);
  assert.deepEqual(b.coin.watch[0].refs, ['r1']);
  assert.equal(b.stock.themes[0].leader.name, '한화에어로스페이스');
  assert.equal(b.stock.themes[0].followers.length, 0);
  assert.equal(b.stock.avoid.length, 0);
  assert.deepEqual(b.dropped.sort(), ['123456', '999999', 'PEPE/USDT']);
  const { body, cited } = briefMarkdown(b, sources, { coinMood: 40, stockMood: 60 });
  assert.match(body, /# 방산 강세/);
  assert.match(body, /대장 한화에어로스페이스/);
  assert.deepEqual(cited.map((c) => c.ref).sort(), ['d1', 'n1', 'r1']);
  assert.equal(parseBrief('JSON 아님', { coin, stock, sources }), null);
});

// ---------------------------------------------------------------- 2026-12-17 저녁: 장중 빠른 갱신·뉴스 본문 기록

import { bodyStatsSummary, charsetOf, decodeHtml, fastSlotsOfDay, markFirstSeen, nextStockRun, newsHost, tallyBody } from '../compute.mjs';
import { NewsBook } from '../collector/src/newsbook.js';

test('장중 빠른 갱신 시간표: 10분마다, 전체 갱신 슬롯은 전체, 0 이면 예전과 같음', () => {
  const slots = fastSlotsOfDay(10);
  assert.equal(slots[0], 9 * 60 + 20);
  assert.equal(slots.at(-1), 15 * 60 + 20);
  assert.ok(!slots.includes(10 * 60 + 10)); // 매시 10분은 전체 갱신
  assert.equal(slots.length, 31);
  assert.deepEqual(fastSlotsOfDay(0), []);
  assert.deepEqual(fastSlotsOfDay(3), []);
  // 월요일 09:12 → 09:20 빠른, 09:55 → 10:00 빠른, 10:05 → 10:10 전체, 15:25 → 16:00 전체, 08:00 → 08:30 전체
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 9, 12), 10), { at: kstMs(2026, 12, 14, 9, 20), mode: 'fast' });
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 9, 55), 10), { at: kstMs(2026, 12, 14, 10, 0), mode: 'fast' });
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 10, 5), 10), { at: kstMs(2026, 12, 14, 10, 10), mode: 'full' });
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 15, 25), 10), { at: kstMs(2026, 12, 14, 16, 0), mode: 'full' });
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 8, 0), 10), { at: kstMs(2026, 12, 14, 8, 30), mode: 'full' });
  // 금요일 16:30 → 월요일 08:30 전체 (주말 건너뜀)
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 18, 16, 30), 10), { at: kstMs(2026, 12, 21, 8, 30), mode: 'full' });
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 9, 12), 0), { at: kstMs(2026, 12, 14, 10, 10), mode: 'full' });
  // 15분: 09:15, 09:30 ...
  assert.deepEqual(nextStockRun(kstMs(2026, 12, 14, 9, 12), 15), { at: kstMs(2026, 12, 14, 9, 15), mode: 'fast' });
});

test('조사 설정: 장중 빠른 갱신 간격 0 또는 5~60', () => {
  assert.equal(cleanSettings({}).settings.stock.intradayEveryMin, 10);
  assert.equal(cleanSettings({ stock: { intradayEveryMin: 0 } }).settings.stock.intradayEveryMin, 0);
  assert.equal(cleanSettings({ stock: { intradayEveryMin: 3 } }).settings, null);
  assert.equal(cleanSettings({ stock: { intradayEveryMin: 90 } }).settings, null);
  assert.deepEqual(diffSettings(DEFAULT_SETTINGS, cleanSettings({ stock: { intradayEveryMin: 20 } }).settings).map((c) => c.path), ['stock.intradayEveryMin']);
});

test('후보가 처음 후보가 된 시각: 장중에만, 날 바뀌면 새로', () => {
  const c = [{ symbol: '111111' }];
  let r = markFirstSeen(null, c, kstMs(2026, 12, 14, 8, 30));
  assert.equal(r.candidates[0].firstSeenAt, null); // 장 전은 안 셈
  r = markFirstSeen(r.book, c, kstMs(2026, 12, 14, 9, 20));
  assert.equal(r.candidates[0].firstSeenAt, kstMs(2026, 12, 14, 9, 20));
  r = markFirstSeen(r.book, [...c, { symbol: '222222' }], kstMs(2026, 12, 14, 9, 30));
  assert.equal(r.candidates[0].firstSeenAt, kstMs(2026, 12, 14, 9, 20));
  assert.equal(r.candidates[1].firstSeenAt, kstMs(2026, 12, 14, 9, 30));
  r = markFirstSeen(r.book, c, kstMs(2026, 12, 14, 16, 0));
  assert.equal(r.candidates[0].firstSeenAt, kstMs(2026, 12, 14, 9, 20)); // 장 뒤에도 오늘 기록은 보여 줌
  r = markFirstSeen(r.book, c, kstMs(2026, 12, 15, 9, 40));
  assert.equal(r.candidates[0].firstSeenAt, kstMs(2026, 12, 15, 9, 40));
  assert.equal(markFirstSeen(null, c, kstMs(2026, 12, 14, 10, 0), false).candidates[0].firstSeenAt, null); // 휴장일
});

test('기사 본문: 언론사 CMS 영역(안쪽 div 포함), EUC-KR, 언론사 이름', () => {
  const long = '반도체 장비 수주 소식이 나왔다. '.repeat(10);
  const nd = `<html><body><header><p>${'메뉴 '.repeat(20)}</p></header><div id="article-view-content-div" class="x"><p>${long}</p><div class="ad"><span>광고</span></div><p>둘째 문단입니다 ${'가'.repeat(30)}</p></div><footer><p>${'저작권 '.repeat(20)}</p></footer></body></html>`;
  const t = extractArticleText(nd, 2000);
  assert.ok(t.startsWith('반도체 장비 수주'));
  assert.ok(t.includes('둘째 문단'));
  assert.ok(!t.includes('저작권') && !t.includes('메뉴'));
  const ip = `<div><section itemprop="articleBody"><div>${long}</div></section></div><p>${'다른 글 '.repeat(20)}</p>`;
  assert.ok(extractArticleText(ip, 2000).startsWith('반도체'));
  // EUC-KR: '가' = B0 A1
  const head = '<html><head><meta charset="euc-kr"></head><body><article>';
  const tail = '</article></body></html>';
  const bytes = new Uint8Array([...Buffer.from(head), ...Array(200).fill([0xb0, 0xa1]).flat(), ...Buffer.from(tail)]);
  assert.equal(charsetOf('text/html; charset=ks_c_5601-1987'), 'euc-kr');
  assert.equal(charsetOf('', '<meta http-equiv="Content-Type" content="text/html; charset=EUC-KR">'), 'euc-kr');
  assert.equal(charsetOf('text/html'), 'utf-8');
  assert.ok(extractArticleText(decodeHtml(bytes, 'text/html'), 50).startsWith('가가가'));
  assert.equal(decodeHtml(new TextEncoder().encode('<p>안녕</p>'), 'text/html; charset=weird-x'), '<p>안녕</p>');
  assert.equal(newsHost('https://www.Example.co.kr/news/1'), 'example.co.kr');
  assert.equal(newsHost('nope'), null);
});

test('언론사별 본문 읽기 기록: 날짜별, 실패 많은 순', () => {
  const now = kstMs(2026, 12, 14, 10, 0);
  let s = tallyBody(null, 'a.kr', 'ok', now);
  s = tallyBody(s, 'b.kr', 'http 403', now);
  s = tallyBody(s, 'b.kr', 'short', now);
  s = tallyBody(s, 'a.kr', 'timeout', now);
  const sum = bodyStatsSummary(s);
  assert.equal(sum.tried, 4);
  assert.equal(sum.ok, 1);
  assert.deepEqual(sum.hosts[0], { host: 'b.kr', tried: 2, ok: 0, fail: 2, reasons: { 'http 403': 1, short: 1 } });
  const next = tallyBody(s, 'a.kr', 'ok', kstMs(2026, 12, 15, 9, 0));
  assert.equal(next.tried, 1); // 날이 바뀌면 새로
});

test('하루 뉴스 장부: 같은 후보는 30분 안에 다시 검색 안 함, 본문은 한 번만, 설정 검색어는 전체 갱신 때만', async () => {
  let now = kstMs(2026, 12, 14, 9, 20);
  const calls = [];
  const reads = [];
  const book = new NewsBook({
    now: () => now,
    search: async (q) => {
      calls.push(q);
      return [
        { title: `${q} 기사 ${now}`, description: 'd', link: `https://n.news.naver.com/${encodeURIComponent(q)}/${now}`, originallink: `https://press.kr/${now}`, pubDate: new Date(now).toUTCString() },
      ];
    },
    readBody: async (it) => {
      reads.push(it.title);
      return it.title.startsWith('A') ? { text: '본문'.repeat(50), reason: 'ok', host: 'n.news.naver.com' } : { text: null, reason: 'http 403', host: 'press.kr' };
    },
  });
  const plan = (subjects, includeKeywords) => ({ keywords: ['코스피'], subjects, perQuery: 5, bodyFetch: 10, refreshMs: 30 * 60_000, includeKeywords });
  const errors = [];
  let r = await book.collect(plan([{ query: 'A전자', about: '111111' }], true), errors);
  assert.deepEqual(calls, ['A전자', '코스피']);
  assert.equal(r.items.length, 2);
  assert.ok(r.items.find((i) => i.about === '111111').body);
  assert.equal(r.items[0].seenAt, now);
  assert.equal(r.bodyStats.ok, 1);
  assert.equal(r.bodyStats.tried, 2);

  now += 10 * 60_000; // 09:30 빠른 갱신: A전자 다시 안 찾음, 새 후보 B바이오는 바로, 설정 검색어는 안 함
  r = await book.collect(plan([{ query: 'A전자', about: '111111' }, { query: 'B바이오', about: '222222' }], false), errors);
  assert.deepEqual(calls, ['A전자', '코스피', 'B바이오']);
  assert.equal(r.searched, 1);
  assert.equal(r.items.length, 3); // 앞에 찾은 기사도 계속 보여 줌
  assert.equal(reads.length, 3); // 이미 시도한 본문은 다시 안 읽음

  now += 30 * 60_000; // 10:00: A전자는 30분 지나서 다시
  r = await book.collect(plan([{ query: 'A전자', about: '111111' }], false), errors);
  assert.deepEqual(calls.slice(3), ['A전자']);
  assert.equal(r.items.filter((i) => i.about === '111111').length, 2);
  assert.ok(!r.items.some((i) => i.about === '222222')); // 후보에서 빠진 종목 기사는 안 보여 줌
  assert.equal(errors.length, 0);

  now = kstMs(2026, 12, 15, 9, 20); // 다음 날은 새로 (오늘 한 번도 안 찾은 설정 검색어는 빠른 갱신이어도 찾음)
  r = await book.collect(plan([{ query: 'A전자', about: '111111' }], false), errors);
  assert.equal(r.items.length, 2);
  assert.deepEqual(calls.slice(4), ['A전자', '코스피']);
  assert.equal(r.bodyStats.date, '2026-12-15');
});

test('AI 분석 재료: 기사 본문은 16건까지 (후보 뉴스 먼저)', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ query: 'q', about: i % 2 ? '000001' : null, title: `t${i}`, desc: '', link: `https://x/${i}`, pubAt: Date.now(), body: `본문${i}` }));
  const { text } = buildAnalysisInput({ coin: null, stock: { at: Date.now(), mood: { score: 50 }, candidates: [], news: { items } }, pplx: [] });
  assert.equal((text.match(/본문: /g) || []).length, 16);
  assert.ok(text.includes('본문: 본문1'));
  assert.ok(text.includes('본문: 본문29')); // 후보 기사 15건 + 일반 1건
  assert.ok(text.includes('본문: 본문0'));
  assert.ok(!text.includes('본문: 본문2\n'));
});
