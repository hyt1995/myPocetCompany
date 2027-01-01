// 기본 전략 (직원) 목록. 노트북 mpc-coin 이 Firestore 에 없는 것만 만들어 넣고, 그 뒤로는 사이트 /coins 에서 고친 것이 기준이다.
// 여기 숫자를 바꿔도 이미 만들어진 직원은 안 바뀐다. 새 전략은 새 id 로 더한다.
// 숫자는 널리 쓰는 값으로 과거 시험을 보기 전에 정했다. 결과를 보고 숫자를 맞추면 과거에만 맞는 전략이 된다 (과최적화).
// 같은 묶음 안에서 신호 1~2개만 다르게 해서 '무엇이 돈을 버나'를 가린다. control = 비교용 (져도 안 꺼짐).

import { SURGE, validateRules } from './rules.mjs';

const MAJOR = ['BTC', 'ETH', 'XRP', 'SOL', 'DOGE', 'ADA', 'AVAX', 'LINK'];
const WIDE = [...MAJOR, 'TRX', 'DOT', 'BCH', 'ETC', 'SUI', 'NEAR', 'HBAR', 'XLM'];
// 2027-01-01 코인 30개 (규칙표 한도): WIDE + 업비트 원화에서 거래가 꾸준한 14개. 오늘 거래대금을 보고 골라 생존·선택 편향이 더 있다.
const WIDE30 = [...WIDE, 'ATOM', 'ALGO', 'AAVE', 'SHIB', 'STX', 'IMX', 'CKB', 'MINA', 'ARB', 'SEI', 'APT', 'ONDO', 'WLD', 'ENA'];
const rules = (timeframe, conditions, exit) => ({ coins: WIDE, timeframe, entry: { logic: 'all', conditions }, exit });
const x = (name, op, value) => ({ indicator: name, op, value });
const aboveEma = (period) => ({ indicator: 'price', op: '>', value: { indicator: 'ema', params: { period } } });
const aboveSma = (period) => ({ indicator: 'price', op: '>', value: { indicator: 'sma', params: { period } } });
const chgPct = (lookbackBars, op, value) => ({ indicator: 'price_change_pct', params: { lookbackBars }, op, value });
const bull = x('btc_trend', '>', 0);
const breakUp = x('breakout', 'crosses_above', 0);

const goodNews = (min) => x('news_good_min', '<=', min);
const noBad = x('news_bad_min', '>', 60); // 1시간 안에 악재가 없을 때만
const sellOnBad = (min) => ({ logic: 'any', conditions: [x('news_bad_min', '<=', min)] });

const sellAt9 = { logic: 'any', conditions: [x('day_hour', '>=', 24)] }; // 다음 날 오전 9시

// 지금까지 시험해 본 규칙·숫자 조합의 수 (docs/STRATEGY_BOOK.md 와 같이 고친다). 많이 시험할수록 우연히 좋아 보이는 것이 섞이므로 운 보정 기준이 올라간다
export const RULES_TRIED = 98; // 2027-01-02 추세가 쉬는 달용 11개(횡보장 볼린저·RSI, 하락장 신저가·하루 −10%·BTC·ETH만·깊은 하락장, 하락장 강한 코인·50일 신고가, 거래량 급증 3개), 2027-01-01 하락장 되돌림·코인 30개 등 11개, 12/30 RSI(2) 되돌림 4개, 12/31 MACD 일봉 확인 2·일봉 MACD·거래량 확인 신고가 4개, 12/31 2~3일 보유 12개 더함

// 팀장이 내보내는 직원. 2026-12-31 사장님: 재직 상한(15명)을 없앰 → 비움 (노트북은 돈이 안 든다).
//   예전 목록(12/29 상한으로 뺀 3명, 12/30·31 ifPassed)은 git 기록에. 과거 시험 탈락으로 끄는 것도 관문을 끄면서(paper.mjs BACKTEST_GATE) 멈춤.
//   진 직원은 모의 판정(거래 20번 또는 2주, 비용 뺀 평균 ≤ 0)으로 꺼진다.
export const RETIRE = [];

// 팀장이 다시 켜는 직원 (한 번만, 팀장이 끈 것만 — paper.mjs reviveList). 2026-12-31: 상한·과거 시험 관문을 없애면서
//   - 상한 때문에만 끈 4명
//   - 웹 전략 3가지 판(원본·검증·맞춤) 중 '우리 맞춤'인데 과거 시험 탈락으로 꺼진 RSI(2)
//   - 그 밖에 팀장이 끈 직원 전부 ('*', 사장님 2026-12-31: '끄지 마, 비트코인 장이 올라갈 것 같다') — 과거 시험 탈락으로 꺼진 1시간봉·5분봉·큰손 등.
//   다시 켠 시각부터 모의를 새로 세고, 2주 모의 판정으로만 끈다.
const CAP_WHY = '재직 상한 15명을 없앰 (사장님 2026-12-31)';
export const REVIVE = [
  { id: '*', why: '과거 시험으로 거르지 않음 — 2주 모의로 판정 (사장님 2026-12-31)' },
  { id: 'coin_oi_break_4h', why: CAP_WHY },
  { id: 'coin_flow_cool_4h', why: CAP_WHY },
  { id: 'coin_break_4h', why: CAP_WHY },
  { id: 'coin_flow_bull_1d', why: CAP_WHY },
  { id: 'coin_rsi2_dip_bull_1d', why: '웹 전략 RSI(2) 되돌림의 우리 맞춤판 — 과거 시험으로 거르지 않음 (사장님 2026-12-31)' },
];

// 급증 코인 전략 (업비트 전체에서 5분마다 찾은 코인, 5분봉)
const surged = (min) => x('surge_min', '<=', min);
const surgeRules = (conditions, exit) => ({ coins: [SURGE], timeframe: '5m', entry: { logic: 'all', conditions }, exit });
const aboveEma20 = { indicator: 'price', op: 'crosses_above', value: { indicator: 'ema', params: { period: 20 } } };

export const PRESETS = [
  {
    id: 'coin_rsi_rebound',
    group: '추세',
    name: 'RSI 과매도 반등 (1시간봉)',
    why: 'RSI(14) 가 30 을 위로 다시 넘는 순간 = 많이 떨어진 뒤 되돌림. 가장 흔한 역추세 규칙의 기준값.',
    rules: {
      coins: MAJOR, timeframe: '1h',
      entry: { logic: 'all', conditions: [{ indicator: 'rsi', params: { period: 14 }, op: 'crosses_above', value: 30 }] },
      exit: { stopLossPct: 3, takeProfitPct: 4, maxHoldHours: 48, logic: 'any', conditions: [{ indicator: 'rsi', params: { period: 14 }, op: '>', value: 70 }] },
    },
  },
  {
    id: 'coin_bb_rebound',
    group: '추세',
    name: '볼린저 하단 복귀 (1시간봉)',
    why: '%B 가 0(하단선) 아래에서 안으로 다시 들어오면 산다, 중간선(0.5) 위면 판다.',
    rules: {
      coins: MAJOR, timeframe: '1h',
      entry: { logic: 'all', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: 'crosses_above', value: 0 }] },
      exit: { stopLossPct: 3, takeProfitPct: 4, maxHoldHours: 24, logic: 'any', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: '>=', value: 0.5 }] },
    },
  },
  {
    id: 'coin_ema_cross',
    group: '추세',
    name: '이동평균 골든크로스 (1시간봉)',
    why: 'EMA20 이 EMA60 을 위로 넘으면 추세 시작으로 보고 사고, 아래로 넘으면 판다. 추세 추종 기준.',
    rules: {
      coins: MAJOR, timeframe: '1h',
      entry: { logic: 'all', conditions: [{ indicator: 'ema', params: { period: 20 }, op: 'crosses_above', value: { indicator: 'ema', params: { period: 60 } } }] },
      exit: { stopLossPct: 4, maxHoldHours: 240, logic: 'any', conditions: [{ indicator: 'ema', params: { period: 20 }, op: 'crosses_below', value: { indicator: 'ema', params: { period: 60 } } }] },
    },
  },
  {
    id: 'coin_volume_breakout',
    group: '추세',
    name: '거래량 급증 돌파 (1시간봉)',
    why: '주식 거래량 급증 직원과 같은 생각: 앞 20봉 평균의 3배 거래량 + 1% 넘게 오른 봉 + EMA50 위. 짧게 +4% / −2.5%.',
    rules: {
      coins: MAJOR, timeframe: '1h',
      entry: {
        logic: 'all',
        conditions: [
          { indicator: 'volume_change_pct', params: { lookbackBars: 20 }, op: '>', value: 200 },
          { indicator: 'price_change_pct', params: { lookbackBars: 1 }, op: '>', value: 1 },
          { indicator: 'price', op: '>', value: { indicator: 'ema', params: { period: 50 } } },
        ],
      },
      exit: { stopLossPct: 2.5, takeProfitPct: 4, maxHoldHours: 12 },
    },
  },
  {
    id: 'coin_macd_trend_4h',
    group: '추세',
    name: 'MACD 추세 (4시간봉, EMA200 위)',
    why: '큰 추세(4시간봉 EMA200) 위에서 MACD 히스토그램이 0 을 위로 넘으면 산다, 아래로 넘으면 판다.',
    rules: {
      coins: MAJOR, timeframe: '4h',
      entry: {
        logic: 'all',
        conditions: [
          { indicator: 'macd_hist', params: { fast: 12, slow: 26, signal: 9 }, op: 'crosses_above', value: 0 },
          { indicator: 'price', op: '>', value: { indicator: 'ema', params: { period: 200 } } },
        ],
      },
      exit: { stopLossPct: 5, maxHoldHours: 336, logic: 'any', conditions: [{ indicator: 'macd_hist', params: { fast: 12, slow: 26, signal: 9 }, op: 'crosses_below', value: 0 }] },
    },
  },
  // ---- 일봉 추세 3개 (2026-12-25 밤). 1시간봉보다 거래가 적어 왕복 비용 0.2% 의 짐이 작고, 비용을 넣고도 코인 추세·시계열 모멘텀이
  // 남는다는 연구가 있다 (Zarattini 외 2025 "Catching Crypto Trends", Han·Kang·Ryu "Time-Series and Cross-Sectional Momentum…").
  // 업비트 일봉은 한국 시간 09:00 에 끝난다. 승률은 20~35% 로 낮고 가끔 크게 버는 모양이라 연속 손실이 흔하다.
  {
    id: 'coin_mom28_1d',
    group: '추세',
    name: '4주 모멘텀 (일봉)',
    why: '28일 전보다 비싸지는 순간 사고, 다시 싸지면 판다. 시계열 모멘텀의 기본형.',
    rules: {
      coins: MAJOR, timeframe: '1d',
      entry: { logic: 'all', conditions: [{ indicator: 'price_change_pct', params: { lookbackBars: 28 }, op: 'crosses_above', value: 0 }] },
      exit: { stopLossPct: 10, logic: 'any', conditions: [{ indicator: 'price_change_pct', params: { lookbackBars: 28 }, op: '<', value: 0 }] },
    },
  },
  {
    id: 'coin_sma20_1d',
    group: '추세',
    name: '20일선 추세 (일봉)',
    why: '종가가 20일 이동평균 위로 올라서면 사고, 아래로 내려가면 판다. 가장 단순한 추세 추종.',
    rules: {
      coins: MAJOR, timeframe: '1d',
      entry: { logic: 'all', conditions: [{ indicator: 'price', op: 'crosses_above', value: { indicator: 'sma', params: { period: 20 } } }] },
      exit: { stopLossPct: 10, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'sma', params: { period: 20 } } }] },
    },
  },
  {
    id: 'coin_bb_break_1d',
    group: '추세',
    name: '볼린저 상단 돌파 (일봉)',
    why: '평소 폭(20일, 표준편차 2배)을 위로 뚫은 강한 상승만 사고, 중간선(20일 평균) 아래로 내려가면 판다.',
    rules: {
      coins: MAJOR, timeframe: '1d',
      entry: { logic: 'all', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: 'crosses_above', value: 1 }] },
      exit: { stopLossPct: 10, logic: 'any', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: '<', value: 0.5 }] },
    },
  },
  // 2026-12-28 코인팀장 채용 후보. 출처: Zarattini·Pagani·Barbon 2025 "Catching Crypto Trends" (SSRN 5209907).
  // 20·10·30·60·90일 중 앞 기간(2020-12~2023-12, 바이낸스 6개 코인)에서 거래 100번 넘고 앞·뒤 절반 플러스인 것 중 가장 나은 20일을 골라 뒤 기간에서 확인. 원문의 변동성별 금액 조절은 못 옮김
  // 2026-12-29 코인팀장: 20일 신고가인 날만 들고 있기 + 비트코인 200일선 위일 때만 (단타, 보통 1~5일). 20일 신고가 추세의 '빨리 파는' 쌍둥이.
  //   출처 Quantpedia "Trend-following and Mean-reversion in Bitcoin" (x일 최고가인 날만 보유, 짧은 기간이 가장 나음) + 하락장 쉬기.
  //   바이낸스 6개 코인 미리 보기: 앞 기간(2020-12~2023-12)에서 10일·20일 중 20일을 고름 (뒤 절반 +0.3 vs +0.08, 낙폭 −26% vs −39%) → 뒤 기간 268번 +2.13%, 2.6배 vs 보유 1.2배.
  //   앞 기간·전체는 그냥 보유(2021 강세장)를 못 이겨 바이낸스 기준 탈락. 업비트 시험에서 통과해야 산다.
  { id: 'coin_maxday20_bull_1d', group: '하락장 쉬기', name: '20일 신고가인 날만 보유 · 상승장만 (일봉)', why: '종가가 20일 중 가장 높고 비트코인이 200일선 위면 사고, 신고가가 아닌 날이나 비트코인이 200일선 아래로 가면 다음 날 판다. 며칠씩 드는 단타.',
    rules: rules('1d', [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 20 } } }, bull], { stopLossPct: 20, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'donchian_high', params: { period: 20 } } }, x('btc_trend', '<', 0)] }) },
  { id: 'coin_donchian20_1d', group: '추세', name: '20일 신고가 추세 (일봉)', why: '종가가 20일 중 가장 높으면 사고, 20일 종가의 최고·최저 가운데 아래로 내려가면 판다. 몇 주씩 드는 스윙.',
    rules: rules('1d', [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 20 } } }], { stopLossPct: 20, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'donchian_mid', params: { period: 20 } } }] }) },
  // 2026-12-30 코인팀장: 오르는 코인이 잠깐 많이 빠진 날 사서 되돌면 판다 (단타, 보통 3~6일). 일봉 추세 직원들과 다른 베팅 (보유일 겹침 43%).
  //   출처: Larry Connors RSI(2) (고전) · setup4alpha "this is how an algorithmic crypto realtest" (50일선 위 + RSI(2) 30 아래, RSI(2) 80 위에 팜, 바이낸스 선물 일봉).
  //   바이낸스 현물 6개 코인 미리 보기: 앞 기간(2020-12~2023-12)에서 4개(200일선+RSI2<10 / 50일선+RSI2<30, 각각 상승장만 있고 없고) 중 고름 —
  //   상승장 조건 없는 2개는 앞 기간 뒤 절반이 마이너스, 남은 2개 중 거래 많고 t 높은 50일선 쪽 → 뒤 기간 215번 +0.55% (+0.51/+0.58). 2022 하락장은 쉼(0번).
  //   바이낸스 기준 그냥 보유는 못 이김 (2021 강세장) → 업비트 시험에서 통과해야 산다.
  { id: 'coin_rsi2_dip_bull_1d', group: '되돌림', name: 'RSI(2) 되돌림 · 상승장만 (일봉)', why: '50일선 위에 있는 코인의 RSI(2)가 30 아래로 빠진 날 사고, RSI(2)가 80 위로 되돌면 판다. 비트코인이 200일선 위일 때만. 손절 10%, 최대 10일.',
    rules: rules('1d', [aboveSma(50), { indicator: 'rsi', params: { period: 2 }, op: '<', value: 30 }, bull], { stopLossPct: 10, maxHoldHours: 240, logic: 'any', conditions: [{ indicator: 'rsi', params: { period: 2 }, op: '>', value: 80 }] }) },
  // 2026-12-31 코인팀장: MACD 추세(4시간봉)의 쌍둥이 — 큰 추세 확인을 'EMA200 위' 대신 '일봉 MACD 가 신호선 위'로 (원본은 그대로, 판정 전 원본 안 바꿈).
  //   출처: Quantpedia "How to Design a Simple Multi-Timeframe Trend Strategy on Bitcoin" (https://quantpedia.com/?p=43320, 2018-12~2025-11 비트코인,
  //   일봉 MACD 위일 때만 1시간봉 MACD 상향 교차에 삼 → 샤프 0.33→0.80 보고, 비용 언급·표본 밖 시험 없음). 우리 1시간봉은 비용을 못 넘어 4시간봉에 붙임.
  //   일봉 MACD(12·26·9) ≈ 4시간봉 MACD(72·156·48) (6배, 신호 54 는 한도 50 이라 48). 세션 업비트 시험 (8개 코인, 2020-12~): 앞 기간(2023-12-20 전)에서
  //   2개(EMA200 + 일봉 확인 / 일봉 확인만) 중 앞 기간 t 3.00·돈 4.49배로 '일봉 확인만' 고름 → 뒤 기간 880번 +0.31% (+0.60/+0.05) 확인.
  //   전체 1639번 +0.93%, 6.66배 vs 보유 1.27배, 2022 하락장 +1.13%(288번), t 2.88. 원본과 보유 51% 겹침.
  { id: 'coin_macd_d1f_4h', group: '추세', name: 'MACD 추세 · 일봉 MACD 확인 (4시간봉)', why: '4시간봉 MACD 힘이 0 을 위로 넘고 일봉 MACD 가 신호선 위(4시간봉 MACD 72·156·48 힘 0 위)면 사고, 4시간봉 MACD 힘이 0 아래로 내려가면 판다. 손절 5%, 최대 14일. MACD 추세(EMA200 위)의 쌍둥이.',
    rules: {
      coins: MAJOR, timeframe: '4h',
      entry: { logic: 'all', conditions: [
        { indicator: 'macd_hist', params: { fast: 12, slow: 26, signal: 9 }, op: 'crosses_above', value: 0 },
        { indicator: 'macd_hist', params: { fast: 72, slow: 156, signal: 48 }, op: '>', value: 0 },
      ] },
      exit: { stopLossPct: 5, maxHoldHours: 336, logic: 'any', conditions: [{ indicator: 'macd_hist', params: { fast: 12, slow: 26, signal: 9 }, op: 'crosses_below', value: 0 }] },
    } },
  // 2026-12-31 코인팀장 (사장님: 월 15만 원부터, 한 번 사면 2~3일 들어도 됨): 20일 신고가인 날 사서 최대 3일(72시간) 들고 판다. 손절 8%.
  //   세션 업비트 시험 (16개 코인, 2020-12~): 2~3일 보유 규칙 12개를 앞 기간(2025-07 전 산 거래)에서 운 보정 t 로 고름 → 이것이 t 3.73 (처음으로 기준 3.1 넘음).
  //   뒤 기간(2025-07~) 341번 +0.85% (+0.40/+1.48). 최근 1년(2026) +175만 원 (100만 원씩, 207번) — 다만 큰 거래 5번이 +156만 원 몫이라 달마다 들쭉날쭉 (2025년은 +61만 원).
  //   재직 중인 20일 신고가 추세(가운데선 아래에 팜, 몇 주)와 사는 날이 같고 파는 때만 다르다 → 판정 뒤 둘 중 나은 쪽만 남긴다.
  { id: 'coin_hi20_3d_1d', group: '단타', name: '20일 신고가 → 최대 3일 보유 (일봉)', why: '종가가 20일 중 가장 높은 날 사고, 3일(72시간) 뒤 판다. 손절 8%. 오르기 시작한 코인의 첫 2~3일만 먹는 단타.',
    rules: rules('1d', [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 20 } } }], { stopLossPct: 8, maxHoldHours: 72 }) },
  // 2027-01-01 팀장: 앞 기간(2025-07 전)의 '돈'(거래 수 × 평균)으로 고르고 뒤 기간(2025-07~)으로 확인 (장부 10장)
  { id: 'coin_hi20_3d_30c_1d', group: '단타', name: '20일 신고가 → 최대 3일 보유 · 코인 30개 (일봉)', why: '재직 중인 20일 신고가 3일 단타의 쌍둥이 — 규칙은 같고 코인만 16개 → 30개. 거래가 늘어 월 손익이 덜 들쭉날쭉한지 본다 (원본과 보유 68% 겹침).',
    rules: { ...rules('1d', [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 20 } } }], { stopLossPct: 8, maxHoldHours: 72 }), coins: WIDE30 } },
  { id: 'coin_bear_drop15_3d_1d', group: '하락장', name: '하락장 급락 되돌림 → 최대 3일 (일봉)', why: '비트코인이 200일 평균 아래(하락장)일 때 3일 동안 15% 넘게 빠진 코인을 사서 최대 3일 들고 판다. 손절 10%. 추세 직원들이 쉬는 날에 사는 직원 (20일 신고가 3일과 겹침 0%). 2022 같은 긴 하락장에선 졌다.',
    rules: rules('1d', [x('btc_trend', '<', 0), chgPct(3, '<', -15)], { stopLossPct: 10, maxHoldHours: 72 }) },
  // ==== 웹 전략 3가지 판 (사장님 2026-12-31): 같은 웹 전략을 ① 원본(출처 규칙 그대로, 업비트 코인·비용만) ② 검증(누가 코인에서 다시 확인한 판 / 우리 과거 시험 통과판)
  //   ③ 우리 맞춤(업비트에 맞게 고친 판)으로 나란히 모의 → 지금 장에서 어느 판이 버는지 모의 결과로 가린다. 과거 시험은 참고만 (관문 끔).
  //   보유 기간은 묶지 않는다 (단타·스윙 섞임). 한 묶음 = 같은 group. 출처는 docs/STRATEGY_BOOK.md 9장.
  // [RSI(2) 되돌림] ① Connors 원본 ② setup4alpha 코인 시험판 ③ coin_rsi2_dip_bull_1d (다시 켬)
  { id: 'coin_web_rsi2_orig_1d', group: '웹 RSI2', name: '① 원본 RSI(2) 되돌림 — Connors (일봉)', why: 'Larry Connors 원본: 200일선 위 코인의 RSI(2)가 10 아래인 날 사고, 종가가 5일선 위로 오면 판다. 원본에 손절이 없어 최대치(50%)만 둠.',
    rules: rules('1d', [aboveSma(200), { indicator: 'rsi', params: { period: 2 }, op: '<', value: 10 }], { stopLossPct: 50, logic: 'any', conditions: [aboveSma(5)] }) },
  { id: 'coin_web_rsi2_check_1d', group: '웹 RSI2', name: '② 검증 RSI(2) 되돌림 — 코인 시험판 (일봉)', why: 'setup4alpha 가 바이낸스 코인 500개 일봉으로 다시 시험한 판: 50일선 위·RSI(2) 30 아래에 사고 RSI(2) 80 위에 판다. 손절 없음(최대치 50%).',
    rules: rules('1d', [aboveSma(50), { indicator: 'rsi', params: { period: 2 }, op: '<', value: 30 }], { stopLossPct: 50, logic: 'any', conditions: [{ indicator: 'rsi', params: { period: 2 }, op: '>', value: 80 }] }) },
  // [신고가 추세] ① Zarattini 원본(가까운 판) ② coin_donchian20_1d(우리 과거 시험 통과·재직) ③ coin_hi20_3d_1d·coin_maxday20_bull_1d(재직)
  { id: 'coin_web_dc20_orig_1d', group: '웹 신고가', name: '① 원본 신고가 추세 — Zarattini (일봉)', why: 'Zarattini·Pagani·Barbon 2025: 종가가 20일 최고면 사고, 20일 종가 최고·최저의 가운데 아래로 가면 판다. 원본에 고정 손절이 없어 최대치(50%)만. (원본은 9개 기간을 섞고 금액을 변동성으로 나누는데 그건 규칙표로 못 함)',
    rules: rules('1d', [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 20 } } }], { stopLossPct: 50, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'donchian_mid', params: { period: 20 } } }] }) },
  // [시계열 모멘텀] ① Han·Kang·Ryu 원본 ② coin_mom28_1d(우리 과거 시험 통과·재직) ③ coin_mom28_bull_1d(재직)
  { id: 'coin_web_mom28_orig_1d', group: '웹 모멘텀', name: '① 원본 28일 모멘텀 5일 보유 — Han·Kang·Ryu (일봉)', why: '논문 원본: 28일 전보다 비싸면 사서 5일 들고 판다 (5일 뒤에도 비싸면 다음 날 다시 삼). 손절 없음(최대치 50%).',
    rules: rules('1d', [chgPct(28, '>', 0)], { stopLossPct: 50, maxHoldHours: 120 }) },
  // [최고가인 날 보유] ① Quantpedia 원본(비트코인만, 10일) ② 같은 규칙을 코인 16개로 (Quantpedia 가 '짧은 기간이 낫다'고 한 것을 여러 코인으로 다시 확인) ③ coin_maxday20_bull_1d(재직)
  { id: 'coin_web_maxday10_btc_1d', group: '웹 최고가 보유', name: '① 원본 10일 최고가인 날만 보유 — 비트코인 (일봉)', why: 'Quantpedia 원본: 비트코인 종가가 10일 중 가장 높은 날 사고, 아닌 날 판다. 손절 없음(최대치 50%).',
    rules: { coins: ['BTC'], timeframe: '1d', entry: { logic: 'all', conditions: [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 10 } } }] }, exit: { stopLossPct: 50, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'donchian_high', params: { period: 10 } } }] } } },
  { id: 'coin_web_maxday10_1d', group: '웹 최고가 보유', name: '② 검증 10일 최고가인 날만 보유 — 코인 16개 (일봉)', why: '같은 규칙을 업비트 코인 16개에. 비트코인 한 개에서만 맞은 것인지 확인하는 판.',
    rules: rules('1d', [{ indicator: 'price', op: '>=', value: { indicator: 'donchian_high', params: { period: 10 } } }], { stopLossPct: 50, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'donchian_high', params: { period: 10 } } }] }) },
  // ---- 자본 유입 (바이낸스 현물 시장가 매수 비중)
  { id: 'coin_break_1h', group: '자본', control: true, name: '고점 돌파만 (1시간봉, 비교용)', why: '자본 유입 조건이 값을 하는지 재는 기준.',
    rules: rules('1h', [breakUp], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 72 }) },
  { id: 'coin_flow_break_1h', group: '자본', name: '자본 유입 돌파 (1시간봉)', why: '하루 고점을 넘는 순간 시장가 매수가 평소보다 많고 거래대금이 2배.',
    rules: rules('1h', [breakUp, x('buy_z', '>', 1), x('vol_x', '>', 2)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 72 }) },
  { id: 'coin_break_4h', group: '자본', control: true, name: '고점 돌파만 (4시간봉, 비교용)', why: '자본 유입 조건이 값을 하는지 재는 기준.',
    rules: rules('4h', [breakUp], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 240 }) },
  { id: 'coin_flow_break_4h', group: '자본', name: '자본 유입 돌파 (4시간봉)', why: '5일 고점 돌파 + 시장가 매수 우위 + 거래대금 1.5배.',
    rules: rules('4h', [breakUp, x('buy_z', '>', 1), x('vol_x', '>', 1.5)], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 240 }) },
  { id: 'coin_flow_break_1d', group: '자본', name: '자본 유입 돌파 (일봉)', why: '20일 고점 돌파 + 시장가 매수 우위. 거래가 적어 비용 짐이 작다.',
    rules: rules('1d', [breakUp, x('buy_z', '>', 0.5)], { stopLossPct: 10, trailingStopPct: 15, maxHoldHours: 960 }) },
  { id: 'coin_flow_quiet_4h', group: '자본', name: '조용한 매집 (4시간봉)', why: '하루 동안 값은 거의 그대로(±2%)인데 시장가 매수만 크게 늘어난 때.',
    rules: rules('4h', [x('buy_z', 'crosses_above', 1.5), chgPct(6, '>', -2), chgPct(6, '<', 2), aboveEma(50)], { stopLossPct: 4, trailingStopPct: 6, maxHoldHours: 120 }) },
  { id: 'coin_flow_dip_1h', group: '자본', name: '눌림 매수세 (1시간봉)', why: '많이 떨어졌는데(RSI 35 아래) 시장가 매수가 평소보다 크게 들어올 때.',
    rules: rules('1h', [{ indicator: 'rsi', params: { period: 14 }, op: '<', value: 35 }, x('buy_z', 'crosses_above', 1.5)], { stopLossPct: 3, takeProfitPct: 5, maxHoldHours: 48 }) },
  { id: 'coin_flow_cool_4h', group: '자본', name: '자본 유입 돌파 + 김프 과열 피하기 (4시간봉)', why: '위 4시간봉 직원에 국내 개미 과열(김프가 평소보다 높음)일 때 안 사기만 더함.',
    rules: rules('4h', [breakUp, x('buy_z', '>', 1), x('vol_x', '>', 1.5), x('kimchi_z', '<', 1)], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 240 }) },
  // ---- 하락장에 쉬기: 업비트는 사는 것만 되므로 비트코인이 200일 평균 위일 때만 산다.
  //      (위 후보들의 과거 시험을 본 뒤에 더한 후보 — 200일은 널리 쓰는 값 하나만 시험함. 그만큼 과거 숫자는 덜 믿는다)
  { id: 'coin_flow_bull_1h', group: '하락장 쉬기', name: '자본 유입 돌파 · 상승장만 (1시간봉)', why: '1시간봉 자본 유입 돌파 + 비트코인 200일선 위.',
    rules: rules('1h', [breakUp, x('buy_z', '>', 1), x('vol_x', '>', 2), bull], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 72 }) },
  { id: 'coin_flow_bull_4h', group: '하락장 쉬기', name: '자본 유입 돌파 · 상승장만 (4시간봉)', why: '4시간봉 자본 유입 돌파 + 비트코인 200일선 위.',
    rules: rules('4h', [breakUp, x('buy_z', '>', 1), x('vol_x', '>', 1.5), bull], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 240 }) },
  { id: 'coin_flow_bull_1d', group: '하락장 쉬기', name: '자본 유입 돌파 · 상승장만 (일봉)', why: '일봉 자본 유입 돌파 + 비트코인 200일선 위.',
    rules: rules('1d', [breakUp, x('buy_z', '>', 0.5), bull], { stopLossPct: 10, trailingStopPct: 15, maxHoldHours: 960 }) },
  { id: 'coin_mom28_bull_1d', group: '하락장 쉬기', name: '4주 모멘텀 · 상승장만 (일봉)', why: '4주 모멘텀 + 비트코인 200일선 위.',
    rules: rules('1d', [chgPct(28, 'crosses_above', 0), bull], { stopLossPct: 10, logic: 'any', conditions: [chgPct(28, '<', 0)] }) },
  // ---- 큰손·개미 (바이낸스 선물)
  { id: 'coin_whale_gap_4h', group: '큰손·개미', name: '큰손 롱 · 개미 숏 (4시간봉)', why: '큰손은 평소보다 롱, 개미는 평소보다 숏으로 벌어지는 순간. 오르는 추세에서만.',
    rules: rules('4h', [x('whale_gap', 'crosses_above', 1.5), aboveEma(50)], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 168 }) },
  { id: 'coin_whale_turn_1h', group: '큰손·개미', name: '큰손이 롱으로 돌아섬 (1시간봉)', why: '하루 동안 큰손 롱이 5% 늘고 개미 롱은 안 늘었을 때.',
    rules: rules('1h', [x('whale_chg24', 'crosses_above', 5), x('crowd_chg24', '<=', 0), aboveEma(100)], { stopLossPct: 4, trailingStopPct: 6, maxHoldHours: 96 }) },
  { id: 'coin_crowd_fear_4h', group: '큰손·개미', name: '개미가 겁먹었을 때 (4시간봉)', why: '개미 롱이 평소보다 크게 줄었다가 되돌아오는 순간 (개미와 반대로).',
    rules: rules('4h', [x('crowd_z', 'crosses_above', -1.5)], { stopLossPct: 5, takeProfitPct: 8, maxHoldHours: 120 }) },
  { id: 'coin_oi_break_4h', group: '큰손·개미', name: '새 돈이 붙은 돌파 (4시간봉)', why: '5일 고점 돌파 + 선물에 걸린 돈이 하루 5% 넘게 늘어남.',
    rules: rules('4h', [breakUp, x('oi_chg24', '>', 5)], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 240 }) },
  { id: 'coin_funding_short_4h', group: '큰손·개미', name: '숏 쏠림 되감기 (4시간봉)', why: '펀딩비가 마이너스(숏이 돈을 냄)인데 값이 20선 위로 올라설 때.',
    rules: rules('4h', [x('funding', '<', 0), { indicator: 'price', op: 'crosses_above', value: { indicator: 'ema', params: { period: 20 } } }], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 120 }) },
  // ---- 외국 뉴스: 호재에 사고 악재에 판다 (과거 자료가 없어 모의부터. 기사 제목을 규칙으로 분류, AI 안 씀)
  { id: 'coin_news_vol_5m', group: '뉴스', name: '외국 호재 + 거래량, 악재에 팔기 (5분봉)', why: '호재 기사를 본 뒤 30분 안에 거래대금 3배 + 15분 0.5% 상승이 붙으면 사고, 악재가 뜨면 바로 판다.',
    rules: rules('5m', [goodNews(30), noBad, x('vol_x', '>', 3), chgPct(3, '>', 0.5)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24, ...sellOnBad(15) }) },
  { id: 'coin_news_flow_5m', group: '뉴스', name: '외국 호재 + 자본 유입, 악재에 팔기 (5분봉)', why: '위와 같지만 거래량 대신 시장가 매수가 평소보다 많을 때.',
    rules: rules('5m', [goodNews(30), noBad, x('buy_z', '>', 1), chgPct(3, '>', 0)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24, ...sellOnBad(15) }) },
  { id: 'coin_news_fast_5m', group: '뉴스', control: true, name: '외국 호재 바로 매수, 악재에 팔기 (5분봉, 비교용)', why: '다른 확인 없이 뉴스만 보고 사고팔면 어떤지 재는 기준.',
    rules: rules('5m', [goodNews(10), noBad], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24, ...sellOnBad(15) }) },
  { id: 'coin_news_scalp_5m', group: '뉴스', name: '외국 호재 짧게 먹기 (5분봉)', why: '호재를 보고 값이 움직이기 시작하면 사서 +2% 에 빨리 팔고, 악재나 6시간이면 나온다. 자주 거래하는 쪽.',
    rules: rules('5m', [goodNews(20), noBad, chgPct(1, '>', 0.2)], { stopLossPct: 1.5, takeProfitPct: 2, maxHoldHours: 6, ...sellOnBad(15) }) },
  { id: 'coin_news_break_15m', group: '뉴스', name: '외국 호재 + 고점 돌파, 악재에 팔기 (15분봉)', why: '호재 뒤 1시간 안에 8시간 고점을 넘으면 사서 며칠 들고 가고, 악재가 뜨면 판다.',
    rules: rules('15m', [goodNews(60), noBad, breakUp], { stopLossPct: 4, trailingStopPct: 5, maxHoldHours: 72, ...sellOnBad(30) }) },
  { id: 'coin_news_keep_5m', group: '뉴스', control: true, name: '외국 호재 + 거래량, 악재에 안 팔기 (5분봉, 비교용)', why: '첫 번째 뉴스 전략에서 악재 매도만 뺀 것. 악재에 파는 게 값을 하는지 재는 기준.',
    rules: rules('5m', [goodNews(30), noBad, x('vol_x', '>', 3), chgPct(3, '>', 0.5)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24 }) },
  // ---- 변동성 돌파 (래리 윌리엄스, 국내 코인 자동매매에서 널리 쓰는 형태. 거의 매일 거래. 0.5 배는 흔히 쓰는 값 하나만)
  { id: 'coin_volbreak_15m', group: '변동성', control: true, name: '변동성 돌파 기본형 (15분봉, 비교용)', why: '오전 9시 가격에서 어제 움직인 폭의 절반을 넘게 오르면 사고, 다음 날 오전 9시에 판다.',
    rules: rules('15m', [x('vol_break', 'crosses_above', 0.5)], { stopLossPct: 5, ...sellAt9 }) },
  { id: 'coin_volbreak_money_15m', group: '변동성', name: '변동성 돌파 + 돈이 들어올 때만 (15분봉)', why: '위와 같지만 비트코인 ETF 5일 순유입과 스테이블코인 7일 변화가 둘 다 플러스일 때만 산다.',
    rules: rules('15m', [x('vol_break', 'crosses_above', 0.5), x('etf_5d', '>', 0), x('stable_7d', '>', 0)], { stopLossPct: 5, ...sellAt9 }) },
  // ---- 급증: 고정 16개가 아니라 업비트 원화 코인 전체에서 거래대금이 갑자기 늘어난 코인 (2026-12-26 사장님: 오른 코인은 많은데 산 게 없다)
  { id: 'coin_surge_now_5m', group: '급증', control: true, name: '급증 코인 바로 사기 (비교용)', why: '다른 확인 없이 거래대금 급증만 보고 사면 어떤지 재는 기준. 아래 전략은 이것보다 나아야 한다.',
    rules: surgeRules([surged(10)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 6 }) },
  { id: 'coin_surge_early_5m', group: '급증', name: '급증 초반에 사기 (5분봉)', why: '급증을 찾은 지 20분 안에 계속 오르고 있고, 오늘 아직 10% 넘게 오르지 않은 코인만. 고점에서 4% 빠지면 판다.',
    rules: surgeRules([surged(20), chgPct(1, '>', 0.3), chgPct(6, '>', 1), x('day_pct', '<', 10)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 12 }) },
  { id: 'coin_surge_scalp_5m', group: '급증', name: '급증 짧게 먹기 (5분봉)', why: '급증 초반에 사서 +3% 에 바로 판다. 급등은 금방 꺼지는 일이 많아 길게 안 든다. 자주 거래하는 쪽.',
    rules: surgeRules([surged(15), chgPct(1, '>', 0), x('day_pct', '<', 15)], { stopLossPct: 2, takeProfitPct: 3, maxHoldHours: 2 }) },
  { id: 'coin_surge_pullback_5m', group: '급증', name: '급증 뒤 쉬었다 다시 오를 때 (5분봉)', why: '급등을 따라 사지 않고, 한 번 내려와 20봉 평균 아래로 갔다가 다시 올라설 때 산다. 오늘 오른 상태가 남아 있는 코인만.',
    rules: surgeRules([surged(360), x('surge_min', '>=', 30), aboveEma20, x('day_pct', '>', 2), x('day_pct', '<', 25)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 12 }) },
  { id: 'coin_surge_break_5m', group: '급증', name: '급증 뒤 고점 다시 넘기 (5분봉)', why: '급증을 찾은 지 30분~3시간 사이에 앞 2시간 고점을 다시 넘으면 산다. 힘이 남은 코인만 고르려는 것.',
    rules: surgeRules([surged(180), x('surge_min', '>=', 30), breakUp, x('day_pct', '<', 25)], { stopLossPct: 3, trailingStopPct: 5, maxHoldHours: 24 }) },
];

// 아직 없는 기본 직원 → 만들 문서. ids = 지금 있는 직원 id
export function missingMembers(ids, now = Date.now()) {
  const have = new Set(ids);
  return PRESETS.filter((p) => !have.has(p.id)).map((p) => ({
    id: p.id, name: p.name, group: p.group, why: p.why, control: Boolean(p.control), presetId: p.id,
    rules: validateRules(p.rules).rules, rulesVersion: 1, active: true, activatedAt: now, createdAt: now,
  }));
}

// 이미 만들어진 직원 중 새 기본 전략으로 바꿀 것 (2026-12-26 뉴스: 악재에 팔기). 사장님이 고친 적 있으면(버전 2 이상) 안 건드린다.
const UPGRADE_IDS = ['coin_news_vol_5m', 'coin_news_flow_5m', 'coin_news_fast_5m'];
export function presetUpgrades(members) {
  return members.flatMap((m) => {
    const p = UPGRADE_IDS.includes(m.id) && (m.rulesVersion || 1) === 1 ? PRESETS.find((q) => q.id === m.id) : null;
    if (!p) return [];
    const next = validateRules(p.rules).rules;
    return JSON.stringify(validateRules(m.rules).rules) === JSON.stringify(next) ? [] : [{ id: m.id, name: p.name, why: p.why, rules: next, reason: '호재에 사고 악재에 팔기 (2026-12-26 사장님 지시)' }];
  });
}
