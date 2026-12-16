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
  // 수급: 1조 = 10점 (mood v2). 2,000억 순매수 = +2점
  const s = stockMood({ indexChangePct: 1, breadthPct: 60, netBuyKrw: 2e11 });
  assert.equal(s.score, Math.round((62 * 35 + 60 * 35 + 52 * 30) / 100));
  assert.equal(s.version, 2);
  // 12/15 같은 날: 코스피 −2.36%, 오른 종목 30%, 외국인+기관 −2.8조 → 수급 22점 (예전 기준이면 0점)
  const bad = stockMood({ indexChangePct: -2.36, breadthPct: 30, netBuyKrw: -2.8e12 });
  assert.equal(bad.parts.find((p) => p.key === 'flow').score, 22);
  assert.equal(stockMood({ indexChangePct: 0, breadthPct: 50, netBuyKrw: -9e12 }).parts.find((p) => p.key === 'flow').score, 0);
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
