// 노트북 계산·디지스트 테스트 (수정 지시서 #2 B·C): npm run test:improve

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analysisDue, freshRequest, msUntilKst, msUntilMinuteOfHour, runAtMs } from '../agent/src/plan.js';
import { MIN_REPLAY_DAYS, describeRules, missedReport, reactionReport, replayFidelity, replayRules, reviewMembers, validateRules } from '../core/laptop.mjs';
import { planDaily } from '../daily.mjs';
import { btData, coinBtData, coinBtRunData, coinPaperData, digestData, digestMarkdown, q2Data, scrubSecrets, serveDigest, surgeBtData, todayTrades } from '../digest.mjs';
import { CARD_OPEN_DAYS, RUN_AT_MIN } from '../protocol.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const DAY = 86400_000;
const round2 = (x) => Math.round(x * 100) / 100;
const tools = { replay: replayRules, validate: validateRules, describe: describeRules, fidelity: replayFidelity, missed: missedReport, minDays: MIN_REPLAY_DAYS };

const RULES = {
  universe: { source: 'market_candidates', max: 3 },
  filters: { stockMoodMin: 45, minChangePct: 3, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
  entry: { windowStart: '09:10', windowEnd: '13:30', maxNewPerDay: 3 },
  sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
  exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
};

let n = 0;
const sell = (day, pnl, reason, hold = 5) => ({
  id: `s${++n}`,
  side: 'sell',
  mode: 'paper',
  memberId: 'stk-control',
  symbol: '111111',
  name: '플리토',
  pnl,
  pnlPct: pnl / 10000,
  holdMin: hold,
  reason,
  at: at(day, '09:30'),
  entryContext: { stockMood: 32, stockAgeMin: 20, briefId: null, why: '등락률 12%', changePct: 12.4, inWatch: false, candRank: 1, source: 'market_candidates' },
});

test('planDaily: 노트북 파일 원자료로 요약·카드 계산 (예전 사이트 runDaily 와 같은 계산, Firestore 없음)', () => {
  const now = at('2026-12-18', '15:40');
  const members = reviewMembers(
    [{ id: 'stk-control', name: '대조군', active: true, rules: RULES, rulesVersion: 2 }],
    [{ id: 'stk-control', returnPct: -0.34, equity: 9_966_018, dayStats: { day: '2026-12-18', ticks: 75, notes: { '분위기 #': 40 }, skipped: { '등락률 범위 밖': 12 } } }],
  );
  const trades = [sell('2026-12-16', -41715, '손절 2.5%'), sell('2026-12-16', 40467, '목표 이익 4% 도달', 10), sell('2026-12-16', -32734, '손절 2.5%', 195), sell('2026-12-17', -30000, '손절 2.5%')];
  const old = { id: 'c-old', kind: 'dev', key: 'dev:x', status: 'open', createdAt: now - (CARD_OPEN_DAYS + 1) * DAY, title: '오래된 카드' };
  const r = planDaily({ review: { members, trades, days: [] }, settings: { stock: { moverNews: 8 } }, existing: [old], now, trigger: 'laptop', tools });

  assert.equal(r.record.day, '2026-12-18');
  assert.equal(r.record.trigger, 'laptop');
  assert.equal(r.record.tradesWeek, 4);
  assert.equal(r.record.members[0].memberId, 'stk-control');
  assert.equal(r.record.members[0].trades, 4);
  assert.equal(r.record.members[0].returnPct, -0.34);
  assert.ok(r.record.members[0].causes.length > 0, '손실 원인이 나뉜다');
  assert.equal(r.record.blockers[0].ticks, 75);
  assert.deepEqual(r.expire, ['c-old'], `${CARD_OPEN_DAYS}일 지난 열린 카드는 만료`);
  assert.ok(r.cards.length <= 3);
  for (const c of r.cards) assert.ok(c.kind && c.title);
});

test('#10 3-1c: 맨 위 직원별 오늘 거래 수, 거래 0 이면 가장 많이 막은 이유 1줄 (켜졌는데 기록 없는 새 직원도)', () => {
  const now = at('2026-12-22', '15:40');
  const members = reviewMembers(
    [
      { id: 'stk-control', name: '대조군', active: true, rules: RULES, rulesVersion: 2 },
      { id: 'stk-ai', name: 'AI 관심종목 스윙', active: true, rules: RULES, rulesVersion: 1 },
      { id: 'stk-new', name: '새 쌍둥이', active: true, rules: RULES, rulesVersion: 1 },
      { id: 'stk-off', name: '꺼진 직원', active: false, rules: RULES, rulesVersion: 1 },
    ],
    [
      { id: 'stk-control', dayStats: { day: '2026-12-22', ticks: 75, notes: {}, skipped: { '하루 최대': 50 } } },
      { id: 'stk-ai', dayStats: { day: '2026-12-22', ticks: 75, notes: { '분위기 #': 61 }, skipped: { '등락률 범위 밖': 9 } } },
    ],
  );
  const buy = (id, hhmm) => ({ id: `b${++n}`, side: 'buy', mode: 'paper', memberId: id, symbol: '1', name: 'x', at: at('2026-12-22', hhmm) });
  const trades = [buy('stk-control', '09:10'), buy('stk-control', '09:20'), buy('stk-control', '09:20'), { ...buy('stk-control', '09:30'), at: at('2026-12-19', '09:30') }];
  const r = planDaily({ review: { members, trades, days: [] }, settings: { stock: {} }, existing: [], now, trigger: 'laptop', tools });
  const tt = todayTrades(r.record);
  assert.deepEqual(tt.map((t) => [t.name, t.buys]), [['대조군', 3], ['AI 관심종목 스윙', 0], ['새 쌍둥이', 0]], '다른 날 매수·꺼진 직원은 안 셈');
  assert.equal(tt[0].why, null);
  assert.equal(tt[1].why, '분위기 # (61/75번)');
  assert.match(tt[2].why, /판단 기록 없음/);
  const md = digestMarkdown(digestData({ run: { ...r.record, at: now }, now }));
  const i0 = md.indexOf('## 0. 오늘 직원별 거래');
  assert.ok(i0 > 0 && i0 < md.indexOf('## 1.'), '맨 위');
  assert.match(md, /AI 관심종목 스윙: 매수 0번 · 판단 75번 — 거래 0, 가장 많이 막은 이유: 분위기 # \(61\/75번\)/);
});

test('#10 3-1d: stocklab q2_summary.json 의 C 묶음을 디지스트에 (없으면 돌리는 방법 안내)', () => {
  const none = digestMarkdown(digestData({ now: at('2026-12-22', '18:40') }));
  assert.match(none, /python3 -m stocklab report/);
  const doc = {
    made_at: '2026-12-22 16:12', our_delay: 15, threshold: 5, laggard_max: 3, tp: 4, sl: 2.5, cost: 0.43, min_n: 30,
    sets: { B: [{ delay_min: 15, n: 40, net_mean: -0.31, win_pct: 35 }], C: [{ delay_min: 0, n: 0 }, { delay_min: 15, n: 12, net_mean: 0.42, win_pct: 50, pre_rise: 1.1 }] },
    verdict: { B: { verdict: '없음', why: '평균 -0.31%' }, C: { verdict: '보류', why: '건수 부족 (12/30건)' } },
  };
  const q = q2Data(doc);
  assert.equal(q.C[1].net, 0.42);
  assert.equal(q2Data({ nope: 1 }), null);
  const md = digestMarkdown(digestData({ q2: doc, now: at('2026-12-22', '18:40') }));
  assert.match(md, /판정 \(지연 15분\): C \*\*보류\*\* — 건수 부족 \(12\/30건\)/);
  assert.match(md, /\| 15분 \| 12 \| 0.42% \| 50% \| 40 \| -0.31% \|/);
});

test('과거 시험 요약(strategies_summary.json)을 디지스트에 (없으면 돌리는 방법 안내)', () => {
  const none = digestMarkdown(digestData({ now: at('2026-12-24', '05:50') }));
  assert.match(none, /python3 -m stocklab backtest/);
  const doc = { made_at: '2026-12-24 16:20', minute_days: 180, tp: 4, sl: 2.5, cost: 0.43, strategies: {
    follow_a: { name: '수혜주 A (대장 +5%)', days: 140, n: 212, win_pct: 41.5, net_mean: 0.18, first_half: 0.1, second_half: 0.26, max_dd: -9.1, verdict: { verdict: '통과', why: '평균 +0.18%' } },
    leader_follow: { name: '대장 추종', days: 160, n: 40, win_pct: 30, net_mean: -0.5, first_half: -0.2, second_half: -0.8, verdict: { verdict: '보류', why: '거래 40번 (100번 필요)' } },
  } };
  assert.equal(btData(doc).rows.length, 2);
  assert.equal(btData({ x: 1 }), null);
  const md = digestMarkdown(digestData({ bt: doc, now: at('2026-12-24', '18:40') }));
  assert.match(md, /\| 수혜주 A \(대장 \+5%\) \| 140 \| 212 \| 42% \| \+0.18% \| \+0.1% \| \+0.26% \| \*\*통과\*\* 평균 \+0.18% \|/);
});

test('코인 규칙표 과거 시험(worker coin_summary.json)을 디지스트 0-3 에 (없으면 돌리는 방법 안내)', () => {
  const none = digestMarkdown(digestData({ now: at('2026-12-24', '05:50') }));
  assert.match(none, /## 0-3\. 코인 전략 과거 시험/);
  assert.match(none, /cd cointrade\/worker && npm run backtest/);
  const doc = { kind: 'coin', made_at: '2026-12-24 07:10', source: '업비트 원화 마켓 공개 캔들', period_days: 365, coins: ['KRW-BTC', 'KRW-ETH'], fee_pct: 0.05, slip_pct: 0.05, cost: 0.2, strategies: {
    coin_rsi_rebound: { name: 'RSI 과매도 반등 (1시간봉)', timeframe: '1h', days: 364, n: 310, win_pct: 52.3, net_mean: 0.12, first_half: 0.05, second_half: 0.2, base_mean: 0.03, recent_mean: 0.1, max_dd: -14.2, verdict: { verdict: '통과', why: '평균 +0.12%, 앞 +0.05% · 뒤 +0.2%' } },
    coin_macd_trend_4h: { name: 'MACD 추세 (4시간봉, EMA200 위)', timeframe: '4h', days: 364, n: 41, win_pct: 30, net_mean: -0.4, first_half: -0.2, second_half: -0.6, max_dd: -20, verdict: { verdict: '보류', why: '거래 41번 (100번 필요)' } },
  } };
  assert.equal(coinBtData(doc).rows.length, 2);
  assert.equal(coinBtData({ strategies: {} }), null, '주식 요약(kind 없음)은 코인 칸에 안 넣는다');
  const md = digestMarkdown(digestData({ coinBt: doc, now: at('2026-12-24', '18:40') }));
  assert.match(md, /업비트 원화 마켓 공개 캔들 최대 365일 · 코인 2개 · 왕복 비용 0.2%/);
  assert.match(md, /\| RSI 과매도 반등 \(1시간봉\) \| 1h \| 364 \| 310 \| 52% \| \+0.12% \| \+0.03% \| \+0.1% \| \+0.05% \| \+0.2% \| -14.2%p \| \*\*통과\*\* 평균 \+0.12%, 앞 \+0.05% · 뒤 \+0.2% \|/);
});

test('디지스트 0-3: 자동 실행 상태(성공·실패)를 보이고, 결과가 없을 때 안내가 자동 실행으로 바뀐다', () => {
  assert.equal(coinBtRunData(null), null);
  assert.equal(coinBtRunData({ ok: true }), null, '시각 없으면 안 보임');
  const failed = digestMarkdown(digestData({ coinBtRun: { at: at('2026-12-26', '05:20'), ok: false, ms: 3000, trigger: 'daily', message: '과거 시험 실패: 업비트 캔들을 하나도 못 받았어요' }, now: at('2026-12-26', '05:50') }));
  assert.match(failed, /자동 실행\(노트북 mpc-coin, 매일 05:20 \+ 전략이 바뀌면\): 마지막 2026-12-26 05:20 \*\*실패\*\* — 과거 시험 실패: 업비트 캔들을 하나도 못 받았어요/);
  assert.match(failed, /아직 결과 없음 \(위 실패 이유 확인, 6시간 뒤 다시 시도\)/);
  const none = digestMarkdown(digestData({ now: at('2026-12-26', '05:50') }));
  assert.match(none, /켜면 바로·매일 05:20 자동으로 돌려요/);
  const okRun = digestMarkdown(digestData({ coinBtRun: { at: at('2026-12-26', '05:20'), ok: true, ms: 152_400, trigger: 'daily', message: '저장' }, now: at('2026-12-26', '05:50') }));
  assert.match(okRun, /마지막 2026-12-26 05:20 성공 \(152초\)/);
});

test('디지스트 0-3-급증: 급증 전략 과거 시험 줄(재구성 표시)·신호 반응·받기/계산 상태, 결과 없으면 안내', () => {
  const none = digestMarkdown(digestData({ coinBt: { kind: 'coin', made_at: 'x', strategies: {} }, now: at('2026-12-27', '18:40') }));
  assert.match(none, /### 0-3-급증\. 거래대금 급증 신호 뒤 값/);
  assert.match(none, /노트북 관리 \[업데이트\] 뒤 3분부터 5분봉을 받기 시작/);
  const st = (mean, median, up, n) => ({ n, mean, median, up_pct: up });
  const doc = { kind: 'coin', made_at: '2026-12-28 05:20', cost: 0.2, strategies: {
    coin_surge_now_5m: { kind: 'surge', name: '급증 코인 바로 사기 (비교용)', timeframe: '5m', days: 30, n: 140, win_pct: 38, net_mean: -0.61, first_half: -0.5, second_half: -0.7, base_mean: -0.42, recent_mean: -0.61, max_dd: -90, verdict: { verdict: '탈락', why: '평균 -0.61%, 앞 -0.5% · 뒤 -0.7%' } },
  }, surge: { made_at: '2026-12-28 05:58', days: 30, coins_used: 231, coins_total: 233, complete: true, signals: 186, per_day: 6.2, cost: 0.401,
    reaction: { n: 186, coins: 120, r30: st(-0.3, -0.6, 40, 186), r60: st(-0.8, -1.1, 35, 186), r180: st(-1.2, -1.6, 33, 186), r360: st(-1.9, -2.2, 31, 180), hi60: st(3.1, 2, 100, 186), lo60: st(-3.4, -2.9, 0, 186), slip: st(1.2, 0.8, 70, 186),
      hit3_n: 150, hit3_up_pct: 41.3, first_r60: st(-0.5, -0.9, 37, 90), second_r60: st(-1.1, -1.3, 33, 96), by_day: [{ label: '그때 오늘 10% 미만', n: 80, r60: st(-0.2, -0.5, 42, 80), r360: st(-0.9, -1, 38, 78) }] },
    recent: [{ coin: 'MOVE', at: at('2026-12-26', '21:35'), x: 31.2, up: 4.1, day: 18.3, r60: -2.2, r360: -6.1, hit3: 'down' }] } };
  const d = digestData({ coinBt: doc, coinSurgeRun: { at: at('2026-12-28', '05:58'), ok: true, ms: 95_000, message: '급증 과거 시험: 30일 코인 231개 · 신호 186번' }, coinSurgeFetchRun: { at: at('2026-12-28', '05:50'), ok: false, ms: 1000, message: '급증 과거 시험 실패: 업비트 HTTP 500' }, now: at('2026-12-28', '06:00') });
  assert.equal(d.coinBt.surge.signals, 186);
  const md = digestMarkdown(d);
  assert.match(md, /\| 급증 코인 바로 사기 \(비교용\) \(급증 재구성\) \| 5m \| 30 \| 140 \|/);
  assert.match(md, /코인 231\/233개 · \*\*신호 186번 \(하루 6.2번\)\*\* · 왕복 비용 0.401%/);
  assert.match(md, /\*\*1시간 평균 -0.8% · 중앙값 -1.1% · 오른 비율 35% \(186\)\*\*/);
  assert.match(md, /\+3% 가 −3% 보다 먼저 닿은 비율 41.3% \(닿은 150번\)/);
  assert.match(md, /5분봉 받기\(매일 05:50·켤 때, 처음은 30분쯤\): 마지막 2026-12-28 05:50 \*\*실패\*\* — 급증 과거 시험 실패: 업비트 HTTP 500/);
  assert.match(md, /\| 2026-12-26 21:35 \| MOVE \| 31.2배 \| \+4.1% \| \+18.3% \| -2.2% \| -6.1% \| −3% \|/);
  assert.equal(surgeBtData(null), null);
});

test('디지스트: 주소를 열 때마다 저장된 문서 1개만 읽는다 (DB 읽기 1번씩)', async () => {
  let reads = 0;
  const stored = { at: at('2026-12-18', '15:41'), markdown: '# 투자운영 디지스트\n\n요약 만든 시각: 2026-12-18 15:41', data: { run: { day: '2026-12-18' } } };
  const read = async () => {
    reads += 1;
    return stored;
  };
  const url = new URL('https://x.example/api/improve/digest');
  for (let i = 1; i <= 3; i += 1) {
    const res = await serveDigest(url, read);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /markdown/);
    assert.match(await res.text(), /요약 만든 시각/);
    assert.equal(reads, i, `${i}번 열면 읽기 ${i}번`);
  }
  const j = await (await serveDigest(new URL('https://x.example/api/improve/digest?format=json'), read)).json();
  assert.equal(j.madeAt, stored.at);
  assert.equal(j.madeAtKst, '2026-12-18 15:41');
  assert.equal(reads, 4);
  const none = await serveDigest(url, async () => null);
  assert.equal(none.status, 404);
});

test('디지스트 내용: 만든 시각 맨 위, 계좌·키 없음, 비밀값 가리기', () => {
  const d = digestData({
    run: { day: '2026-12-18', at: at('2026-12-18', '15:40'), trigger: 'laptop', tradesWeek: 3, members: [], replayDays: [] },
    cards: [{ id: 'a', kind: 'dev', status: 'approved', key: 'dev:x', title: '재매수 금지', problem: '같은 종목 손절 반복', decidedAt: at('2026-12-18', '08:00') }],
    worker: { online: true, lastSeenAt: at('2026-12-18', '15:39'), errors: [{ at: 1, where: '토스', message: 'Bearer abcdefghijklmnop 실패 apikey=SECRETVALUE123' }] },
    collector: null,
    brief: { at: 1, researchGaps: ['리포트 없음'] },
    now: at('2026-12-18', '15:41'),
  });
  const md = scrubSecrets(digestMarkdown(d), ['SECRETVALUE123']);
  const lines = md.split('\n');
  assert.match(lines[2], /^요약 만든 시각: 2026-12-18 15:41/);
  assert.match(md, /재매수 금지/);
  assert.ok(!md.includes('abcdefghijklmnop') && !md.includes('SECRETVALUE123'));
  assert.ok(!/계좌|accountSeq|매수 가능/.test(md), '실계좌 정보 없음');
});

test('노트북 일정: 장 마감 뒤 15:40 분석, 꺼져 있었으면 켤 때 따라잡기, 장중 [지금 분석]은 마감 분석을 막지 않음', () => {
  const D = '2026-12-18';
  assert.equal(runAtMs(D), at(D, '15:40'));
  assert.equal(RUN_AT_MIN, 15 * 60 + 40);
  // 오늘 기록이 있고 15:40 전 → 아직
  assert.equal(analysisDue({ latestDay: D, lockAt: 0, nowMs: at(D, '15:00') }), false);
  // 15:40 지남 → 함
  assert.equal(analysisDue({ latestDay: D, lockAt: at('2026-12-17', '15:40'), nowMs: at(D, '15:41') }), true);
  // 장중 10:00 에 [지금 분석] 했어도 15:40 분석은 따로
  assert.equal(analysisDue({ latestDay: D, lockAt: at(D, '10:00'), nowMs: at(D, '15:41') }), true);
  // 15:40 분석을 했으면 다시 안 함
  assert.equal(analysisDue({ latestDay: D, lockAt: at(D, '15:40'), nowMs: at(D, '18:00') }), false);
  // 노트북이 15:40 에 꺼져 있었음 → 다음 날 아침 켤 때 따라잡기
  assert.equal(analysisDue({ latestDay: D, lockAt: at('2026-12-17', '15:40'), nowMs: at('2026-12-19', '07:00') }), true);
  // 휴장(기록 없음) → 안 함
  assert.equal(analysisDue({ latestDay: null, lockAt: 0, nowMs: at(D, '16:00') }), false);
  // 다음 15:40 까지 남은 시간
  assert.equal(msUntilKst(RUN_AT_MIN, at(D, '15:00')), 40 * 60_000);
  assert.equal(msUntilKst(RUN_AT_MIN, at(D, '15:40')), 24 * 3600_000);
  // 요청: 다시 켰을 때 이미 처리한 요청은 또 안 함
  assert.equal(freshRequest({ action: 'run', at: 100 }, 100), null);
  assert.deepEqual(freshRequest({ action: 'digest', at: 101 }, 100), { action: 'digest', at: 101 });
  assert.equal(freshRequest({ action: 'rm', at: 200 }, 100), null);
});


// ---------------------------------------------------------------- 판정 성적표·뉴스 지연별 성적 (2026-12-24 저녁)

const fill = ({ member = 'stk-news-flash', day, time = '10:00', pnlPct, delay = null, hold = 30, amount = 2_000_000 }) => {
  const pnl = Math.round((amount * pnlPct) / 100);
  return {
    id: `f${++n}`, side: 'sell', mode: 'paper', memberId: member, symbol: '222222', name: '나', pnl, pnlPct, holdMin: hold,
    amount: amount + pnl, fee: Math.round((amount + pnl) * 0.00015), tax: Math.round((amount + pnl) * 0.002), reason: pnl > 0 ? '목표 이익 4% 도달' : '손절 2.5%',
    at: at(day, time) + hold * 60_000,
    entryContext: { stockMood: 50, briefId: 'b', why: 'x', changePct: 1, source: delay == null ? 'market_candidates' : 'news_flash', ...(delay == null ? {} : { news: { pubAt: 0, strength: 1, delayMin: delay } }) },
  };
};

test('판정 성적표: 비용 뺀 거래당 평균·기간 앞·뒤 절반·손익분기 승률·판정 진행 (거래 20번 또는 2주)', async () => {
  const { tradeStats, scoreboard, roundTrip, verdictOf } = await import('../analyze.mjs');
  const trips = [
    fill({ day: '2026-12-15', pnlPct: -2 }), fill({ day: '2026-12-16', pnlPct: 4 }), // 앞 절반 평균 +1
    fill({ day: '2026-12-22', pnlPct: -3 }), fill({ day: '2026-12-23', pnlPct: 1 }), // 뒤 절반 평균 −1
  ].map(roundTrip);
  const s = tradeStats(trips);
  assert.equal(s.n, 4);
  assert.equal(s.avgPct, 0);
  assert.equal(s.firstPct, 1);
  assert.equal(s.secondPct, -1);
  assert.equal(s.winRate, 50);
  assert.equal(s.breakevenWin, 50, '이긴 평균 +2.5%, 진 평균 −2.5% → 50%');
  assert.ok(s.costs > 0, '수수료·세금 합 (산 쪽 수수료 포함)');
  const now = at('2026-12-24', '15:40');
  assert.equal(verdictOf(s, now).state, 'pending', '거래 4번·9일 → 판정 전');
  assert.equal(verdictOf(s, at('2026-12-30', '15:40')).state, 'fail', '첫 거래 뒤 2주 → 판정 (평균 0 → 탈락)');
  const win20 = tradeStats(Array.from({ length: 20 }, (_, i) => roundTrip(fill({ day: i < 10 ? '2026-12-21' : '2026-12-23', time: '10:00', pnlPct: 0.5 }))));
  assert.equal(verdictOf(win20, now).state, 'pass', '20번 + 평균·앞·뒤 모두 플러스 → 실전 후보 기준 통과');
  const rows = scoreboard(trips, [{ id: 'stk-news-flash', name: '뉴스 속보 단타', active: true, rules: { universe: { source: 'news_flash' } } }, { id: 'stk-idle', name: '쉬는 직원', active: true }, { id: 'stk-off', name: '꺼진 직원', active: false }], now);
  assert.deepEqual(rows.map((r) => [r.name, r.n]), [['뉴스 속보 단타', 4], ['쉬는 직원', 0]], '거래 0 인 켜진 직원도 줄, 꺼지고 거래 없는 직원은 뺌');
  assert.equal(rows[1].verdict.label, '거래 없음');
});

test('뉴스 속보: 첫 보도 후 몇 분 뒤 샀나별(0~5 / 5~10 / 10~20 / 20분 넘어) 성적, 직원별 줄도', async () => {
  const { newsDelayBoard, roundTrip } = await import('../analyze.mjs');
  const trips = [
    fill({ day: '2026-12-24', pnlPct: 3, delay: 2 }), fill({ day: '2026-12-24', pnlPct: 1, delay: 4 }),
    fill({ day: '2026-12-24', pnlPct: -2, delay: 12 }), fill({ member: 'stk-news-flash-wide', day: '2026-12-24', pnlPct: -1, delay: 7 }),
    fill({ member: 'stk-control', day: '2026-12-24', pnlPct: 5 }), // 뉴스 아닌 거래는 빠짐
  ].map(roundTrip);
  const b = newsDelayBoard(trips, [{ id: 'stk-news-flash', name: '뉴스 속보 단타' }]);
  assert.equal(b.trades, 4);
  assert.deepEqual(b.all.map((r) => [r.key, r.n, r.avgPct]), [['0-5', 2, 2], ['5-10', 1, -1], ['10-20', 1, -2], ['20+', 0, null]]);
  assert.deepEqual(b.byMember.map((m) => m.name), ['뉴스 속보 단타', 'stk-news-flash-wide']);

  const run = { day: '2026-12-24', at: at('2026-12-24', '15:40'), trigger: 'laptop', tradesWeek: 5, members: [], blockers: [], scoreDays: 14, scoreboard: [], newsDelay: b };
  const md = digestMarkdown(digestData({ run, now: at('2026-12-24', '18:40') }));
  assert.match(md, /## 0-A\. 직원 판정 성적표/);
  assert.match(md, /## 0-B\. 뉴스 속보 — 첫 보도 후 몇 분 뒤 샀나별 성적/);
  assert.match(md, /\| 0~5분 \| 2 \| 100% \| \+2% \|/);
  assert.match(md, /- 뉴스 속보 단타: 0~5분 2번 \+2% · 10~20분 1번 -2%/);
  // 예전 분석 기록(칸 없음)이면 안내만
  const old = digestMarkdown(digestData({ run: { ...run, scoreboard: undefined, newsDelay: undefined }, now: run.at }));
  assert.match(old, /0-A[^\n]*\n- 아직 없음: 다음 장 운영일 15:40/);
});

test('planDaily 기록에 판정 성적표·뉴스 지연별 성적이 들어간다', () => {
  const now = at('2026-12-24', '15:40');
  const members = reviewMembers([{ id: 'stk-news-flash', name: '뉴스 속보 단타', active: true, rules: RULES, rulesVersion: 1 }], [{ id: 'stk-news-flash', returnPct: 0, equity: 10_000_000 }]);
  const trades = [fill({ day: '2026-12-23', pnlPct: 2, delay: 3 }), fill({ day: '2026-12-24', pnlPct: -1, delay: 15 })];
  const r = planDaily({ review: { members, trades, days: [] }, settings: { stock: { moverNews: 8 } }, existing: [], now, trigger: 'laptop', tools });
  assert.equal(r.record.scoreboard[0].n, 2);
  assert.equal(r.record.scoreboard[0].avgPct, 0.5);
  assert.equal(r.record.newsDelay.trades, 2);
  assert.equal(r.record.scoreDays, 14);
  assert.doesNotThrow(() => JSON.stringify(r.record), 'Firestore 에 저장할 수 있는 모양 (Infinity 없음)');
  assert.ok(!JSON.stringify(r.record).includes('null,"to"'));
});

test('수혜주: 오늘 AI 테마 vs 테마 사전 거래를 나눠 보고 디지스트 0-C 에 (2026-12-26 저녁)', async () => {
  const { themeBoard, roundTrip } = await import('../analyze.mjs');
  const th = (fill0, fromBook) => ({ ...fill0, entryContext: { ...fill0.entryContext, source: 'theme_followers', theme: { name: '원전', leader: { symbol: '400000', name: '대장', changePct: 6 }, ...(fromBook ? { fromBook: true, daysAgo: 2 } : {}) } } });
  const trips = [
    th(fill({ member: 'stk-follow-a', day: '2026-12-28', pnlPct: 2 }), false),
    th(fill({ member: 'stk-follow-a-book', day: '2026-12-28', pnlPct: 3 }), false),
    th(fill({ member: 'stk-follow-a-book', day: '2026-12-29', pnlPct: -1 }), true),
    th(fill({ member: 'stk-follow-a-book', day: '2026-12-30', pnlPct: -2 }), true),
    fill({ member: 'stk-control', day: '2026-12-28', pnlPct: 5 }),
  ].map(roundTrip);
  assert.equal(trips[2].themeFromBook, true);
  assert.equal(trips[1].themeFromBook, false);
  assert.equal(trips[4].themeFromBook, null);
  const tf = (id, name, extra = {}) => ({ id, name, active: true, rules: { universe: { source: 'theme_followers', max: 6, ...extra } } });
  const members = [tf('stk-follow-a', '수혜주 A (대장 +5%)'), tf('stk-follow-a-book', '수혜주 A (테마 사전 10일)', { themeBookDays: 10 }), { id: 'stk-control', name: '대조군', active: true, rules: { universe: { source: 'market_candidates' } } }];
  const b = themeBoard(trips, members);
  assert.deepEqual(b.rows.map((r) => [r.memberId, r.book, r.all.n]), [['stk-follow-a', false, 1], ['stk-follow-a-book', true, 3]]);
  const book = b.rows[1];
  assert.deepEqual([book.today.n, book.today.avgPct, book.fromBook.n, book.fromBook.avgPct], [1, 3, 2, -1.5]);
  assert.equal(b.rows[0].today, null);
  const run = { day: '2026-12-30', at: at('2026-12-30', '15:40'), trigger: 'laptop', tradesWeek: 5, members: [], blockers: [], scoreDays: 14, scoreboard: [], newsDelay: { trades: 0, all: [], byMember: [] }, themeBoard: b };
  const md = digestMarkdown(digestData({ run, now: at('2026-12-30', '18:40') }));
  assert.match(md, /## 0-C\. 수혜주 — 오늘 AI 테마 vs 테마 사전/);
  assert.match(md, /\| 수혜주 A \(테마 사전 10일\) \| 3 \| 33\.33% \| 0% \|[^\n]*\| 1번 \+3% \| 2번 -1\.5% \|/);
  assert.match(md, /\| 수혜주 A \(대장 \+5%\) \| 1 \|[^\n]*\| - \| - \|/);
  const old = digestMarkdown(digestData({ run: { ...run, themeBoard: undefined }, now: run.at }));
  assert.match(old, /0-C[^\n]*\n- 아직 없음: 다음 장 운영일 15:40/);
});

test('수혜주 반응표: 하루 기록 react 칸 → planDaily 기록 reaction → 디지스트 0-D (2026-12-27)', () => {
  const now = at('2026-12-29', '15:40');
  const members = reviewMembers([{ id: 'stk-follow-a', name: '수혜주 A (대장 +5%)', active: true, rules: RULES, rulesVersion: 1 }], [{ id: 'stk-follow-a', returnPct: 0, equity: 10_000_000 }]);
  const px = (i0, list) => [...Array(i0).fill(null), ...list];
  const day = {
    day: '2026-12-29', t0: 545, step: 5, n: 75, tk: [5, 6, 7, 8, 9, 10, 11], mood: [], age: [], brief: [], cand: [], watch: [], avoid: [], syms: {}, members: {}, setups: {}, risk: {},
    react: { v: 1, lp: 5, th: { 원전: { n: '원전', o: 1, d: 0, i: 5, lc: 6.5, L: { s: '400000', n: '대장주', b: 10000, px: px(5, [10650, 10700, 10800, 10900]) },
      f: { 400001: { n: '수혜1', b: 10000, px: px(5, [10100, 10200, 10300, 10450, 10600]) }, 400002: { n: '수혜2', b: 10000, px: px(5, [10000, 9900, 9700]) } } } } },
  };
  const r = planDaily({ review: { members, trades: [], days: [day] }, settings: { stock: {} }, existing: [], now, trigger: 'laptop', tools: { ...tools, reaction: reactionReport } });
  const x = r.record.reaction;
  assert.deepEqual([x.days, x.themeDays, x.samples, x.sim.n], [1, 1, 2, 2]);
  assert.deepEqual([x.sim.winRate, x.sim.avgNet], [50, round2((4 - 0.43 - 2.5 - 0.43) / 2)]);
  assert.doesNotThrow(() => JSON.stringify(r.record));
  const run = { ...r.record, scoreboard: [], newsDelay: { trades: 0, all: [], byMember: [] } };
  const md = digestMarkdown(digestData({ run, now: at('2026-12-29', '18:40') }));
  assert.match(md, /## 0-D\. 대장 \+5% 닿은 뒤 수혜주 반응/);
  assert.match(md, /기록 1일 \(2026-12-29~2026-12-29\) · 대장이 닿은 테마 1번 · 수혜주 표본 2개/);
  assert.match(md, /\| 15분 뒤 \| \+3\.47% \| \+3\.47% \| 100% \| 1 \| \+2\.35% \|/);
  assert.match(md, /\*\*수혜주 A 식으로 샀다면\*\*[^\n]*2번 · 승률 50%/);
  assert.match(md, /\| 12-29 \| 09:30 \| 원전 \| 대장주 \+6\.5% \| 수혜\d \|/);
  // 예전 기록(반응표 없음)·계산 실패·표본 없음
  const old = digestMarkdown(digestData({ run: { ...run, reaction: undefined }, now: run.at }));
  assert.match(old, /0-D[^\n]*\n- 아직 없음: 노트북 mpc-stock·mpc-improve 업데이트 뒤/);
  const bad = planDaily({ review: { members, trades: [], days: [day] }, settings: { stock: {} }, existing: [], now, trigger: 'laptop', tools: { ...tools, reaction: () => { throw new Error('형식 이상'); } } });
  assert.equal(bad.record.reaction.error, '형식 이상');
  assert.match(digestMarkdown(digestData({ run: { ...run, reaction: bad.record.reaction }, now: run.at })), /0-D[^\n]*\n- 계산 실패: 형식 이상/);
  const none = digestMarkdown(digestData({ run: { ...run, reaction: reactionReport([]) }, now: run.at }));
  assert.match(none, /0-D[^\n]*\n- 아직 표본 없음 \(기록 0일/);
  assert.equal(planDaily({ review: { members, trades: [], days: [day] }, settings: { stock: {} }, existing: [], now, trigger: 'laptop', tools }).record.reaction, null, '예전 노트북 도구(reaction 없음)');
});

test('매시간 :03 까지 남은 시간 (지금이 :03 이면 다음 시간)', () => {
  const H = 3600_000;
  const base = Date.UTC(2026, 11, 26, 3, 0, 0);
  assert.equal(msUntilMinuteOfHour(3, base), 3 * 60_000);
  assert.equal(msUntilMinuteOfHour(3, base + 3 * 60_000), H);
  assert.equal(msUntilMinuteOfHour(3, base + 10 * 60_000), 53 * 60_000);
});

test('디지스트 0-4 코인 모의 직원: 없음·직원 없음(이유)·표(시작·거래·평균·앞뒤·보유·판정)', () => {
  const now = at('2026-12-27', '05:50');
  const none = digestMarkdown(digestData({ now }));
  assert.match(none, /## 0-4\. 코인 모의 직원/);
  assert.match(none, /켜면 바로·15분마다 돌려요/);
  assert.equal(coinPaperData({ kind: 'coin', members: [] }), null, '다른 파일 모양은 무시');

  const empty = digestMarkdown(digestData({ coinPaper: { kind: 'coin_paper', made_at: '2026-12-27 05:03', members: [], note: '과거 시험을 통과한 규칙표가 없어 코인 모의 직원이 없어요' }, now }));
  assert.match(empty, /직원 없음 \(2026-12-27 05:03\): 과거 시험을 통과한 규칙표가 없어/);

  const doc = {
    kind: 'coin_paper', made_at: '2026-12-27 05:03', bt_made_at: '2026-12-26 05:22', cost_pct: 0.2, krw_per_trade: 1_000_000, min_trades: 20, min_days: 14,
    members: [{
      id: 'coin_rsi_rebound', name: 'RSI 과매도 반등 (1시간봉)', timeframe: '1h', version: 1, start_at: at('2026-12-26', '05:25'), bt_verdict: '통과',
      n: 3, win_pct: 66.67, net_mean: 0.41, first_half: 0.2, second_half: 0.6, net_with_open: 0.38, base_mean: 0.15, sum: 1.23, won_sum: 12300, max_dd: -0.5,
      verdict: { state: 'pending', label: '판정 전 (거래 3/20 · 1/14일)' }, missing: ['KRW-AVAX'],
      open: [{ coin: 'KRW-SOL', entryAt: at('2026-12-27', '03:00'), entry: 200000, last: 201000, net: 0.3 }], recent: [],
    }],
  };
  const md = digestMarkdown(digestData({ coinPaper: doc, coinPaperRun: { at: at('2026-12-27', '05:03'), ok: true, ms: 4000, trigger: 'hourly', message: 'x' }, now }));
  assert.match(md, /자동 실행\(노트북 mpc-coin, 15분마다 \+ 전략이 바뀌면\): 마지막 2026-12-27 05:03 성공 \(4초\)/);
  assert.match(md, /\| RSI 과매도 반등 \(1시간봉\) \| 1h \| 2026-12-26 05:25 \| 3 \| 67% \| \+0\.41% \| \+0\.38% \| \+0\.15% \| \+0\.2% \| \+0\.6% \| \+12,300원 \| SOL \+0\.3% \| 통과 \| \*\*판정 전 \(거래 3\/20 · 1\/14일\)\*\* \|/);
  assert.match(md, /빠진 코인 KRW-AVAX/);
  assert.ok(md.indexOf('## 0-3.') < md.indexOf('## 0-4.') && md.indexOf('## 0-4.') < md.indexOf('## 1.'));
});

test('노트북 코드 버전: .git 파일에서 커밋 앞 7자리 (브랜치·packed-refs·detached·없음), 디지스트 맨 위에 프로그램별로', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { gitHead } = await import('../agent/src/plan.js');
  const sha = '4335d93aa1b2c3d4e5f60718293a4b5c6d7e8f90';
  const repo = (files) => {
    const dir = mkdtempSync(join(tmpdir(), 'githead-'));
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(join(dir, '.git', f, '..'), { recursive: true });
      writeFileSync(join(dir, '.git', f), text);
    }
    return dir;
  };
  assert.equal(gitHead(repo({ HEAD: 'ref: refs/heads/main\n', 'refs/heads/main': `${sha}\n` })), '4335d93');
  assert.equal(gitHead(repo({ HEAD: 'ref: refs/heads/main\n', 'packed-refs': `# pack-refs\n0184799aa1b2c3d4e5f60718293a4b5c6d7e8f90 refs/heads/dev\n${sha} refs/heads/main\n` })), '4335d93');
  assert.equal(gitHead(repo({ HEAD: `${sha}\n` })), '4335d93');
  assert.equal(gitHead(repo({ HEAD: 'ref: refs/heads/main\n' })), null);
  assert.equal(gitHead(repo({ HEAD: 'ref: ../../etc/passwd\n' })), null);
  assert.equal(gitHead(join(tmpdir(), 'no-such-repo-xyz')), null);

  const d = digestData({ code: '4335d93', worker: { online: true, code: '0184799', lastSeenAt: 1 }, collector: { online: true, lastSeenAt: 1 }, now: Date.parse('2026-12-26T00:00:00Z') });
  assert.deepEqual(d.code, { improve: '4335d93', coin: null, stock: '0184799', market: null });
  const md = digestMarkdown(d);
  assert.match(md, /노트북 코드 \(켤 때 git 커밋\): mpc-improve 4335d93 · mpc-stock 0184799 · mpc-market 기록 없음\(12\/26 이전 코드\)/);
  assert.match(digestMarkdown(digestData({ now: 1 })), /mpc-improve 기록 없음/); // 예전 저장 자료여도 깨지지 않음
});

test('쌍둥이 vs 원본: 쌍둥이가 생긴 뒤 산 거래만 둘 다 세고 차이를 디지스트 0-E 에 (2026-12-28)', async () => {
  const { twinBoard, roundTrip } = await import('../analyze.mjs');
  const born = at('2026-12-28', '09:00');
  const trips = [
    fill({ member: 'stk-ctl', day: '2026-12-24', pnlPct: 4 }), // 쌍둥이가 생기기 전 → 안 셈
    fill({ member: 'stk-ctl', day: '2026-12-28', time: '10:00', pnlPct: -2.5 }),
    fill({ member: 'stk-ctl', day: '2026-12-29', time: '10:00', pnlPct: 1 }),
    fill({ member: 'stk-control-vwap', day: '2026-12-28', time: '10:05', pnlPct: 1 }),
    fill({ member: 'stk-control-vwap', day: '2026-12-29', time: '10:05', pnlPct: 2 }),
  ].map(roundTrip);
  const base = { universe: { source: 'market_candidates', max: 3 }, filters: { stockMoodMin: null }, entry: {}, exit: { stopLossPct: 2.5 } };
  const members = [
    { id: 'stk-ctl', name: '대조군: 분위기 무시', active: true, rules: base, twinOf: null, createdAt: null },
    { id: 'stk-control-vwap', name: '대조군 (VWAP 자리 확인)', active: true, rules: { ...base, entry: { setup: 'vwap', vwapMaxPct: 2 } }, twinOf: 'stk-ctl', createdAt: born },
    { id: 'stk-control-wide', name: '대조군 (넓은 손절)', active: true, rules: { ...base, exit: { stopLossPct: 5 } }, twinOf: 'stk-ctl', createdAt: born },
    { id: 'stk-orphan', name: '원본 없는 쌍둥이', active: true, rules: base, twinOf: 'stk-gone', createdAt: born },
  ];
  const b = twinBoard(trips, members);
  assert.deepEqual(b.rows.map((r) => [r.memberId, r.kind, r.twin.n, r.source.n]), [['stk-control-vwap', 'vwap', 2, 2], ['stk-control-wide', 'wide', 0, 2]]);
  const v = b.rows[0];
  assert.deepEqual([v.twin.avgPct, v.source.avgPct, v.diffPct], [1.5, -0.75, 2.25]);
  assert.equal(b.rows[1].diffPct, null, '쌍둥이 거래가 없으면 차이 없음');
  const run = { day: '2026-12-29', at: at('2026-12-29', '15:40'), trigger: 'laptop', tradesWeek: 4, members: [], blockers: [], scoreDays: 14, scoreboard: [], newsDelay: { trades: 0, all: [], byMember: [] }, twinBoard: b };
  const md = digestMarkdown(digestData({ run, now: at('2026-12-29', '18:40') }));
  assert.match(md, /## 0-E\. 쌍둥이 vs 원본/);
  assert.match(md, /\| 대조군 \(VWAP 자리 확인\) \| VWAP 자리 확인 \| 2 \| \+1\.5% \| \+1% \/ \+2% \| 2 \| -0\.75% \| -2\.5% \/ \+1% \| \+2\.25% \|/);
  assert.match(md, /\| 대조군 \(넓은 손절\) \| 넓은 손절 -5%\/\+8% \| 0 \| - \|/);
  const old = digestMarkdown(digestData({ run: { ...run, twinBoard: undefined }, now: run.at }));
  assert.match(old, /0-E[^\n]*\n- 아직 없음: 노트북 mpc-improve 업데이트 뒤/);
});

// ---------------------------------------------------------------- 노트북 잠듦 (2026-12-28 저녁)
import { expectedMarketDay, marketOverlapDays, noteAwake, waitUntil } from '../agent/src/plan.js';
import { laptopData, laptopLines, laptopWarning } from '../digest.mjs';

// 가짜 시계: set 은 '켜져 있던 시간' 기준으로 기다리고, sleep(ms) 은 벽시계만 앞으로 (절전처럼)
function fakeClock(start) {
  let wall = start;
  let q = [];
  return {
    now: () => wall,
    set: (fn, ms) => { const h = { fn, left: ms }; q.push(h); return h; },
    clear: (h) => { q = q.filter((x) => x !== h); },
    sleep: (ms) => { wall += ms; },
    awake: (ms) => { // 켜진 채 ms 흐름
      let rest = ms;
      while (q.length) {
        const h = q.reduce((a, b) => (a.left <= b.left ? a : b));
        if (h.left > rest) break;
        rest -= h.left; wall += h.left;
        for (const x of q) x.left -= h.left;
        q = q.filter((x) => x !== h);
        h.fn();
      }
      for (const x of q) x.left -= rest;
      wall += rest;
    },
  };
}

test('waitUntil: 노트북이 잠들어 예약 시각이 지나면 깨어난 뒤 1분 안에 한 번 돈다 (긴 setTimeout 은 잠든 만큼 늦음)', () => {
  const c = fakeClock(at('2026-12-28', '07:11'));
  let firedAt = null;
  waitUntil(at('2026-12-28', '15:40'), () => { firedAt = c.now(); }, c);
  c.awake(30 * 60_000); // 07:41 까지 켜짐
  c.sleep(11 * 3600_000); // 18:41 까지 잠듦
  c.awake(2 * 60_000);
  assert.ok(firedAt && firedAt <= at('2026-12-28', '18:42'), `15:40 예약이 18:42 전에 돌아야 함: ${firedAt && new Date(firedAt).toISOString()}`);
  // 잠들지 않으면 제때
  const d = fakeClock(at('2026-12-28', '07:11'));
  let t2 = null;
  waitUntil(at('2026-12-28', '15:40'), () => { t2 = d.now(); }, d);
  d.awake(9 * 3600_000);
  assert.equal(t2, at('2026-12-28', '15:40'));
  // 취소
  const e = fakeClock(0);
  let n2 = 0;
  const h = waitUntil(5 * 60_000, () => { n2 += 1; }, e);
  h.cancel();
  e.awake(10 * 60_000);
  assert.equal(n2, 0);
});

test('noteAwake: 3분 넘게 시계가 건너뛰면 잠든 때로 기록, 3일 지난 기록은 버림, 처음엔 기록 없음', () => {
  const t0 = at('2026-12-28', '07:11');
  let r = noteAwake({}, t0, 'off');
  assert.equal(r.gap, null);
  r = noteAwake(r.state, t0 + 60_000);
  assert.equal(r.gap, null);
  r = noteAwake(r.state, at('2026-12-28', '18:41'));
  assert.deepEqual(r.gap, { from: t0 + 60_000, to: at('2026-12-28', '18:41'), kind: 'sleep' });
  r = noteAwake(r.state, at('2026-12-31', '19:00'), 'off');
  assert.equal(r.state.gaps.length, 1, '3일 넘은 기록은 버리고 새 기록만');
  assert.equal(r.state.gaps[0].kind, 'off');
});

test('marketOverlapDays·expectedMarketDay: 평일 09:00~15:30 겹침, 주말 제외', () => {
  assert.deepEqual(marketOverlapDays({ from: at('2026-12-28', '07:12'), to: at('2026-12-28', '18:41') }), ['2026-12-28']);
  assert.deepEqual(marketOverlapDays({ from: at('2026-12-27', '00:33'), to: at('2026-12-28', '07:10') }), [], '일요일 밤~월 장 전은 안 겹침');
  assert.deepEqual(marketOverlapDays({ from: at('2026-12-24', '16:00'), to: at('2026-12-28', '09:01') }), ['2026-12-25', '2026-12-28'], '공휴일은 모름 (평일로 셈)');
  assert.deepEqual(marketOverlapDays({ from: at('2026-12-28', '15:31'), to: at('2026-12-29', '08:59') }), []);
  assert.equal(expectedMarketDay(at('2026-12-28', '18:48')), '2026-12-28');
  assert.equal(expectedMarketDay(at('2026-12-28', '09:10')), '2026-12-25', '09:30 전이면 그 전 평일 (12/25 는 공휴일이지만 모름)');
  assert.equal(expectedMarketDay(at('2026-12-27', '12:00')), '2026-12-25');
});

test('디지스트: 마지막 평일 장 기록이 없으면 맨 위 경고 + 4장에 잠든 때', () => {
  const now = at('2026-12-28', '18:45');
  const gap = { from: at('2026-12-28', '07:12'), to: at('2026-12-28', '18:41'), kind: 'sleep', market: ['2026-12-28'] };
  const l = laptopData({ gaps: [gap, { from: 1, to: 2 }], latestReviewDay: '2026-12-24', expectedDay: '2026-12-28' }, now);
  assert.equal(l.missing, true);
  assert.equal(l.gaps.length, 1, '3일 넘은 기록 버림');
  assert.match(laptopWarning(l), /마지막 평일 장 2026-12-28 의 장중 기록이 노트북에 없어요.*12-28 07:12~18:41 잠듦/);
  assert.match(laptopLines(l).join('\n'), /07:12 ~ 2026-12-28 18:41 \(잠듦 11시간 29분\) · 평일 장 시간 겹침 2026-12-28/);
  const ok = laptopData({ gaps: [], latestReviewDay: '2026-12-28', expectedDay: '2026-12-28' }, now);
  assert.equal(laptopWarning(ok), null);
  assert.match(laptopLines(ok)[0], /없음/);
  const md = digestMarkdown(digestData({ laptop: { gaps: [gap], latestReviewDay: '2026-12-24', expectedDay: '2026-12-28' }, now }));
  assert.match(md, /⚠ 마지막 평일 장 2026-12-28/);
  assert.match(md, /## 4\. 노트북 프로그램[\s\S]*잠듦 11시간 29분/);
  assert.doesNotMatch(digestMarkdown(digestData({ now })), /잠들었거나/, '예전 노트북(기록 없음)은 줄 없음');
});

test('디지스트 0-2-하루봉: 주식 하루봉 과거 시험 결과·자동 실행 기록 (mpc-stock 상태 dailybt 칸)', () => {
  const doc = {
    made_at: '2027-01-04 17:20', stocks: 2412, from: '20220104', to: '20270104', source: 'market_daily', cost: 0.43, n_tests: 5, survivorship_free: false,
    results: {
      gh52_swing: { name: '52주 신고가 근접 스윙', kind: 'swing', n: 812, win_pct: 44.1, net_mean: 0.62, first_half: 0.4, second_half: 0.8, control_mean: 0.1, bear_n: 90, bear_mean: -1.2, hold_days: 11.3, money_x: 2.1, hold_x: 1.3, t: 2.4, t_needed: 2.9, verdict: { verdict: '보류', why: '운 보정 t 2.4 < 2.9' } },
    },
  };
  const worker = { online: true, dailybt: { running: false, date: '2027-01-04', tryAt: at('2027-01-04', '16:30'), at: at('2027-01-04', '17:20'), ok: true, sec: 3000, steps: [{ name: 'marketdaily', ok: true, sec: 2700 }, { name: 'dailybt', ok: true, sec: 300 }] } };
  const md = digestMarkdown(digestData({ dailyBt: doc, worker, now: at('2027-01-04', '18:40') }));
  assert.match(md, /## 0-2-하루봉/);
  assert.match(md, /마지막 2027-01-04 17:20 성공 · marketdaily ✓ 2700초 → dailybt ✓ 300초/);
  assert.match(md, /\| 52주 신고가 근접 스윙 \| 812 \| 44% \| \+0\.62% \| \+0\.4% \| \+0\.8% \| \+0\.1% \| 90 · -1\.2% \| 11\.3일 \| 2\.1배 vs 1\.3배 \| 2\.4 \/ 2\.9 \| \*\*보류\*\*/);
  assert.match(md, /상장 폐지 종목 빠짐/);
  const fail = digestMarkdown(digestData({ worker: { dailybt: { ok: false, at: at('2027-01-04', '16:31'), message: 'marketdaily 실패: 토스증권 키가 없어요', steps: [{ name: 'marketdaily', ok: false, sec: 1 }] } }, now: at('2027-01-04', '18:40') }));
  assert.match(fail, /\*\*실패\*\* — marketdaily 실패: 토스증권 키가 없어요/);
  assert.match(fail, /아직 결과 없음/);
  const none = digestMarkdown(digestData({ now: at('2027-01-04', '18:40') }));
  assert.match(none, /자동 실행 기록 없음/);
});
