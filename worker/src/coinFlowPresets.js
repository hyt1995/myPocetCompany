// 자본 유입·큰손·개미·외국 뉴스 전략 (사장님 지시 2026-12-25 밤: "직원들은 많이 만들어도 되니 빠르게").
// 숫자는 과거 시험을 보기 전에 정했고, 보고 나서 고치지 않는다 (고르면 과최적화). 바꾸고 싶으면 새 후보로 추가한다.
// 같은 묶음 안에서 신호 1~2개만 다르게 해서 '무엇이 돈을 버나'를 가린다. 'x:' 자료는 coinFeatures.js.

export const FLOW_SYMBOLS = ['BTC', 'ETH', 'XRP', 'SOL', 'DOGE', 'ADA', 'AVAX', 'LINK', 'TRX', 'DOT', 'BCH', 'ETC', 'SUI', 'NEAR', 'HBAR', 'XLM'].map((c) => `${c}USDT`);
const EVERY = { '5m': 5, '1h': 60, '4h': 240, '1d': 1440 };
const rules = (timeframe, conditions, exit) => ({
  market: 'binance_spot', symbols: FLOW_SYMBOLS, timeframe, checkEveryMinutes: EVERY[timeframe], position: { quoteAmountUsdt: 20, maxOpenPositions: 16 },
  entry: { logic: 'all', conditions }, exit,
});
const x = (name, op, value) => ({ indicator: `x:${name}`, op, value });
const aboveEma = (period) => ({ indicator: 'price', op: '>', value: { indicator: 'ema', params: { period } } });
const chgPct = (lookbackBars, op, value) => ({ indicator: 'price_change_pct', params: { lookbackBars }, op, value });
const bull = x('btc_trend', '>', 0);
const breakUp = x('breakout', 'crosses_above', 0);

export const FLOW_PRESETS = [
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
  { id: 'coin_whale_gap_4h', group: '큰손·개미', days: 365, name: '큰손 롱 · 개미 숏 (4시간봉)', why: '큰손은 평소보다 롱, 개미는 평소보다 숏으로 벌어지는 순간. 오르는 추세에서만.',
    rules: rules('4h', [x('whale_gap', 'crosses_above', 1.5), aboveEma(50)], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 168 }) },
  { id: 'coin_whale_turn_1h', group: '큰손·개미', days: 365, name: '큰손이 롱으로 돌아섬 (1시간봉)', why: '하루 동안 큰손 롱이 5% 늘고 개미 롱은 안 늘었을 때.',
    rules: rules('1h', [x('whale_chg24', 'crosses_above', 5), x('crowd_chg24', '<=', 0), aboveEma(100)], { stopLossPct: 4, trailingStopPct: 6, maxHoldHours: 96 }) },
  { id: 'coin_crowd_fear_4h', group: '큰손·개미', days: 365, name: '개미가 겁먹었을 때 (4시간봉)', why: '개미 롱이 평소보다 크게 줄었다가 되돌아오는 순간 (개미와 반대로).',
    rules: rules('4h', [x('crowd_z', 'crosses_above', -1.5)], { stopLossPct: 5, takeProfitPct: 8, maxHoldHours: 120 }) },
  { id: 'coin_oi_break_4h', group: '큰손·개미', days: 365, name: '새 돈이 붙은 돌파 (4시간봉)', why: '5일 고점 돌파 + 선물에 걸린 돈이 하루 5% 넘게 늘어남.',
    rules: rules('4h', [breakUp, x('oi_chg24', '>', 5)], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 240 }) },
  { id: 'coin_funding_short_4h', group: '큰손·개미', name: '숏 쏠림 되감기 (4시간봉)', why: '펀딩비가 마이너스(숏이 돈을 냄)인데 값이 20선 위로 올라설 때.',
    rules: rules('4h', [x('funding', '<', 0), { indicator: 'price', op: 'crosses_above', value: { indicator: 'ema', params: { period: 20 } } }], { stopLossPct: 5, trailingStopPct: 8, maxHoldHours: 120 }) },
  // ---- 외국 뉴스 (과거 자료가 없어 모의부터. 기사 제목을 규칙으로 분류, AI 안 씀)
  { id: 'coin_news_vol_5m', group: '뉴스', noBacktest: true, name: '외국 호재 + 거래량 (5분봉)', why: '호재 기사를 본 뒤 30분 안에 거래대금 3배 + 15분 0.5% 상승이 붙을 때만.',
    rules: rules('5m', [x('news_good_min', '<=', 30), x('vol_x', '>', 3), chgPct(3, '>', 0.5)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24 }) },
  { id: 'coin_news_flow_5m', group: '뉴스', noBacktest: true, name: '외국 호재 + 자본 유입 (5분봉)', why: '위와 같지만 거래량 대신 시장가 매수가 평소보다 많을 때.',
    rules: rules('5m', [x('news_good_min', '<=', 30), x('buy_z', '>', 1), chgPct(3, '>', 0)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24 }) },
  { id: 'coin_news_fast_5m', group: '뉴스', control: true, noBacktest: true, name: '외국 호재 바로 매수 (5분봉, 비교용)', why: '확인 없이 바로 사면 어떤지 재는 기준.',
    rules: rules('5m', [x('news_good_min', '<=', 10)], { stopLossPct: 3, trailingStopPct: 4, maxHoldHours: 24 }) },
];
