// 코인 후보 규칙표 — 과거 시험(backtest-cli.js)을 먼저 거치는 출발점. 아직 직원으로 등록하지 않는다.
//
// DIRECTIVE §4·§7: 전략 1개 = 규칙표 1개, [등록] → [과거 데이터 시험] → [모의] 순서. 코인은 업비트 공개 캔들로 먼저.
// 규칙표는 capabilities.js 형식 그대로라 validateRules 를 통과한다 (테스트로 확인).
// 종목은 지금 형식(바이낸스 USDT 이름)으로 적고, 과거 시험은 같은 코인의 업비트 원화 마켓(KRW-BTC 등)으로 한다.
// 숫자는 널리 쓰는 기본값으로 정해 두고 시험 결과를 보고 고치지 않는다 (고르면 과최적화). 판정 뒤 새 후보로 추가한다.

import { FLOW_PRESETS } from './coinFlowPresets.js';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'SOLUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT'];
const position = { quoteAmountUsdt: 20, maxOpenPositions: 8 };
// 과거 시험 기간(일): 봉이 길수록 거래가 드물어 1년으로는 100번을 못 채운다 → 길게. 1시간봉은 업비트 요청 수 때문에 1년.
export const BACKTEST_DAYS = { '1h': 365, '4h': 1095, '1d': 1825 };
export const daysOf = (preset) => preset.days ?? BACKTEST_DAYS[preset.rules.timeframe] ?? 365;
const base = (timeframe, checkEveryMinutes) => ({ market: 'binance_spot', symbols: SYMBOLS, timeframe, checkEveryMinutes, position });

export const COIN_PRESETS = [
  {
    id: 'coin_rsi_rebound',
    name: 'RSI 과매도 반등 (1시간봉)',
    why: 'RSI(14) 가 30 을 위로 다시 넘는 순간 = 많이 떨어진 뒤 되돌림. 가장 흔한 역추세 규칙의 기준값.',
    rules: {
      ...base('1h', 60),
      entry: { logic: 'all', conditions: [{ indicator: 'rsi', params: { period: 14 }, op: 'crosses_above', value: 30 }] },
      exit: { stopLossPct: 3, takeProfitPct: 4, maxHoldHours: 48, logic: 'any', conditions: [{ indicator: 'rsi', params: { period: 14 }, op: '>', value: 70 }] },
    },
  },
  {
    id: 'coin_bb_rebound',
    name: '볼린저 하단 복귀 (1시간봉)',
    why: '%B 가 0(하단선) 아래에서 안으로 다시 들어오면 산다, 중간선(0.5) 위면 판다.',
    rules: {
      ...base('1h', 60),
      entry: { logic: 'all', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: 'crosses_above', value: 0 }] },
      exit: { stopLossPct: 3, takeProfitPct: 4, maxHoldHours: 24, logic: 'any', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: '>=', value: 0.5 }] },
    },
  },
  {
    id: 'coin_ema_cross',
    name: '이동평균 골든크로스 (1시간봉)',
    why: 'EMA20 이 EMA60 을 위로 넘으면 추세 시작으로 보고 사고, 아래로 넘으면 판다. 추세 추종 기준.',
    rules: {
      ...base('1h', 60),
      entry: { logic: 'all', conditions: [{ indicator: 'ema', params: { period: 20 }, op: 'crosses_above', value: { indicator: 'ema', params: { period: 60 } } }] },
      exit: { stopLossPct: 4, maxHoldHours: 240, logic: 'any', conditions: [{ indicator: 'ema', params: { period: 20 }, op: 'crosses_below', value: { indicator: 'ema', params: { period: 60 } } }] },
    },
  },
  {
    id: 'coin_volume_breakout',
    name: '거래량 급증 돌파 (1시간봉)',
    why: '주식 거래량 급증 직원과 같은 생각: 앞 20봉 평균의 3배 거래량 + 1% 넘게 오른 봉 + EMA50 위. 짧게 +4% / −2.5%.',
    rules: {
      ...base('1h', 60),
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
    name: 'MACD 추세 (4시간봉, EMA200 위)',
    why: '큰 추세(4시간봉 EMA200) 위에서 MACD 히스토그램이 0 을 위로 넘으면 산다, 아래로 넘으면 판다.',
    rules: {
      ...base('4h', 240),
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
    name: '4주 모멘텀 (일봉)',
    why: '28일 전보다 비싸지는 순간 사고, 다시 싸지면 판다. 시계열 모멘텀의 기본형.',
    rules: {
      ...base('1d', 1440),
      entry: { logic: 'all', conditions: [{ indicator: 'price_change_pct', params: { lookbackBars: 28 }, op: 'crosses_above', value: 0 }] },
      exit: { stopLossPct: 10, logic: 'any', conditions: [{ indicator: 'price_change_pct', params: { lookbackBars: 28 }, op: '<', value: 0 }] },
    },
  },
  {
    id: 'coin_sma20_1d',
    name: '20일선 추세 (일봉)',
    why: '종가가 20일 이동평균 위로 올라서면 사고, 아래로 내려가면 판다. 가장 단순한 추세 추종.',
    rules: {
      ...base('1d', 1440),
      entry: { logic: 'all', conditions: [{ indicator: 'price', op: 'crosses_above', value: { indicator: 'sma', params: { period: 20 } } }] },
      exit: { stopLossPct: 10, logic: 'any', conditions: [{ indicator: 'price', op: '<', value: { indicator: 'sma', params: { period: 20 } } }] },
    },
  },
  {
    id: 'coin_bb_break_1d',
    name: '볼린저 상단 돌파 (일봉)',
    why: '평소 폭(20일, 표준편차 2배)을 위로 뚫은 강한 상승만 사고, 중간선(20일 평균) 아래로 내려가면 판다.',
    rules: {
      ...base('1d', 1440),
      entry: { logic: 'all', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: 'crosses_above', value: 1 }] },
      exit: { stopLossPct: 10, logic: 'any', conditions: [{ indicator: 'bollinger_pct_b', params: { period: 20, stdDev: 2 }, op: '<', value: 0.5 }] },
    },
  },
  ...FLOW_PRESETS,
];

// 'BTCUSDT' → 'KRW-BTC' (과거 시험은 업비트 원화 마켓)
export function upbitMarketOf(symbol) {
  if (!/^[A-Z0-9]{2,15}USDT$/.test(symbol)) throw new Error(`종목 이름이 올바르지 않아요: ${symbol}`);
  return `KRW-${symbol.slice(0, -4)}`;
}
