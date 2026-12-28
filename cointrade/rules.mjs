// 코인 전략 = 규칙표(JSON). 할 수 있는 일을 여기 한 곳에서 정한다 → 사이트 편집 화면·저장 검사·노트북 실행 검사·사람 말 설명이 모두 이 표에서 나온다.
// 화면에서도 읽으므로 node 전용 기능을 넣지 않는다. 표에 없는 칸·지표·범위 밖 값은 저장도 실행도 안 된다.
//
// coins 가 ['@SURGE'] 면 고정 목록 대신 업비트 원화 코인 전체에서 거래대금이 갑자기 늘어난 코인 (surge.mjs).
// { coins: ['BTC'], timeframe: '4h',
//   entry: { logic: 'all', conditions: [{ indicator, params?, op, value }] },
//   exit: { stopLossPct, takeProfitPct?, trailingStopPct?, maxHoldHours?, logic?, conditions? } }

export const TIMEFRAMES = { '5m': '5분봉', '15m': '15분봉', '1h': '1시간봉', '4h': '4시간봉', '1d': '일봉' };
export const TIMEFRAME_MS = { '5m': 300e3, '15m': 900e3, '1h': 3600e3, '4h': 4 * 3600e3, '1d': 24 * 3600e3 };
export const SURGE = '@SURGE';
export const OPERATORS = { '>': '보다 큼', '>=': '이상', '<': '보다 작음', '<=': '이하', crosses_above: '위로 넘는 순간', crosses_below: '아래로 내려가는 순간' };
export const LIMITS = {
  coins: 30, conditions: 8,
  stopLossPct: [0.5, 50], takeProfitPct: [0.5, 1000], trailingStopPct: [0.5, 50], maxHoldHours: [1, 8760],
};
// 과거 시험 기간(일): 봉이 길수록 거래가 드물어 길게. 큰손·개미 자료를 쓰면 1년 (파일을 하루씩 받아서).
export const BACKTEST_DAYS = { '5m': 45, '15m': 120, '1h': 365, '4h': 2200, '1d': 2200 }; // 4시간봉·일봉은 2021 강세장·2022 하락장까지
export const SURGE_BT_DAYS = 30; // 급증 전략 과거 시험 기간: 업비트 원화 코인 전체의 5분봉 (처음 한 번 약 1만 번 요청, 그 뒤엔 새 봉만)

const int = (label, min, max, dflt) => ({ label, int: true, min, max, default: dflt });
const num = (label, min, max, dflt) => ({ label, min, max, default: dflt });
const feature = (label, range, needs, help) => ({ label, params: {}, unit: null, range, feature: true, needs, help });

// unit 이 같은 지표끼리만 서로 비교할 수 있다. feature = 봉 밖의 자료(features.mjs), 숫자하고만 비교.
export const INDICATORS = {
  price: { label: '가격', params: {}, unit: 'price', range: [0, 1e12], help: '끝난 봉의 종가 (원)' },
  sma: { label: '이동평균', params: { period: int('기간(봉)', 2, 300, 20) }, unit: 'price', range: [0, 1e12], help: '최근 N봉 평균 가격' },
  ema: { label: '지수이동평균', params: { period: int('기간(봉)', 2, 300, 20) }, unit: 'price', range: [0, 1e12], help: '최근 값에 더 무게를 둔 평균 가격' },
  price_change_pct: { label: '가격 변화(%)', params: { lookbackBars: int('몇 봉 전보다', 1, 300, 1) }, unit: 'price_change_pct', range: [-100, 10000], help: 'N봉 전 종가보다 몇 % 변했나' },
  donchian_high: { label: '최근 최고 종가', params: { period: int('기간(봉)', 2, 365, 20) }, unit: 'price', range: [0, 1e12], help: '이번 봉까지 N봉 중 가장 높은 종가. 가격이 이것 이상 = 신고가' },
  donchian_mid: { label: '최근 종가 가운데', params: { period: int('기간(봉)', 2, 365, 20) }, unit: 'price', range: [0, 1e12], help: '이번 봉까지 N봉 종가의 최고와 최저 가운데. 신고가 추세 전략이 파는 선' },
  donchian_low: { label: '최근 최저 종가', params: { period: int('기간(봉)', 2, 365, 10) }, unit: 'price', range: [0, 1e12], help: '이번 봉까지 N봉 중 가장 낮은 종가. 가격이 이것 이하 = 신저가 (떨어진 뒤 되돌림을 노리는 전략)' },
  rsi: { label: 'RSI', params: { period: int('기간(봉)', 2, 100, 14) }, unit: 'rsi', range: [0, 100], help: '0~100. 30 아래면 많이 떨어짐, 70 위면 많이 오름' },
  volume_change_pct: { label: '업비트 거래량 변화(%)', params: { lookbackBars: int('앞 몇 봉 평균보다', 1, 300, 20) }, unit: 'volume_change_pct', range: [-100, 100000], help: '200 이면 평균의 3배' },
  bollinger_pct_b: { label: '볼린저 위치', params: { period: int('기간(봉)', 2, 300, 20), stdDev: num('폭', 0.5, 4, 2) }, unit: 'bollinger_pct_b', range: [-2, 3], help: '0 = 아래선, 0.5 = 가운데, 1 = 위선' },
  macd_hist: { label: 'MACD 힘', params: { fast: int('빠른', 2, 100, 12), slow: int('느린', 3, 200, 26), signal: int('신호', 2, 50, 9) }, unit: 'macd_hist', range: [-1e12, 1e12], help: '0 위면 오르는 힘이 셈' },
  breakout: feature('최근 고점보다(%)', [-100, 1000], null, '0 을 위로 넘으면 최근 고점 돌파 (고점 = 5분봉 2시간·15분봉 8시간·1시간봉 하루·4시간봉 5일·일봉 20일)'),
  buy_z: feature('시장가 매수 쏠림', [-20, 20], 'flow', '자본 유입. 0 = 평소, 1 이상 = 평소보다 뚜렷하게 많이 삼 (바이낸스 현물)'),
  buy_ratio: feature('시장가 매수 비중(%)', [0, 100], 'flow', '50 이면 사는 힘과 파는 힘이 같음 (바이낸스 현물)'),
  vol_x: feature('세계 거래대금 배수', [0, 1000], 'flow', '앞 20봉 평균의 몇 배 (바이낸스 현물)'),
  whale_gap: feature('큰손 롱 − 개미 롱', [-40, 40], 'derivs', '플러스 = 큰손은 평소보다 사고 개미는 덜 삼 (바이낸스 선물)'),
  whale_chg24: feature('큰손 롱 비율 하루 변화(%)', [-100, 1000], 'derivs', '바이낸스 선물 상위 20% 계좌'),
  crowd_chg24: feature('개미 롱 비율 하루 변화(%)', [-100, 1000], 'derivs', '바이낸스 선물 전체 계좌'),
  crowd_z: feature('개미 롱 쏠림', [-20, 20], 'derivs', '0 = 평소, 1 이상 = 개미가 많이 삼'),
  oi_chg24: feature('선물에 걸린 돈 하루 변화(%)', [-100, 1000], 'derivs', '미결제약정. 플러스 = 새 돈이 들어옴'),
  funding: feature('펀딩비(%)', [-5, 5], 'funding', '플러스 = 오른다에 건 쪽이 돈을 냄'),
  btc_trend: feature('비트코인이 200일 평균보다(%)', [-100, 1000], 'btc', '0 위면 상승장, 아래면 하락장'),
  kimchi_z: feature('김치프리미엄 쏠림', [-20, 20], 'kimchi', '0 = 평소, 1 이상 = 국내가 과열'),
  vol_break: feature('변동성 돌파(배)', [-100, 100], null, '오늘 오전 9시 가격에서 어제 움직인 폭(고가−저가)의 몇 배 올랐나. 0.5 를 위로 넘으면 흔히 쓰는 변동성 돌파. 일봉에는 못 씀'),
  day_hour: feature('오전 9시부터 지난 시간', [0, 24], null, '24 이상 = 하루가 끝나는 다음 날 오전 9시. 파는 조건에 쓰면 매일 9시에 팜. 일봉에는 못 씀'),
  day_pct: feature('오늘 오전 9시보다(%)', [-100, 10000], null, '오늘 이미 얼마나 올랐나. 사는 조건에 "10 보다 작음" = 많이 오른 코인은 안 삼. 일봉에는 못 씀'),
  surge_min: feature('거래대금 급증 발견 뒤(분)', [0, 1440], 'surge', '30 이하 = 거래대금이 앞 하루 평균의 5배로 늘고 값도 오른 것을 본 지 30분 안. 사는 조건에만. 과거 시험은 업비트 5분봉에서 같은 기준으로 급증을 다시 찾아서 한다'),
  etf_5d: feature('비트코인 ETF 5일 순유입(백만 달러)', [-100000, 100000], 'etf', '플러스 = 최근 거래일 5일 동안 미국 비트코인 ETF 에 돈이 들어옴 (SoSoValue·TFTC, 하루 넘게 늦음)'),
  stable_7d: feature('스테이블코인 7일 변화(%)', [-100, 1000], 'stable', '플러스 = 코인을 살 수 있는 달러 코인이 늘어남 (DefiLlama)'),
  news_good_min: feature('외국 호재 기사 뒤(분)', [0, 100000], 'news', '30 이하 = 호재를 본 지 30분 안. 과거 자료가 없어 과거 시험 없이 모의만'),
  news_bad_min: feature('외국 악재 기사 뒤(분)', [0, 100000], 'news', '파는 조건에 "15 이하" = 악재를 보면 바로 팜 (봉 길이 이상으로). 사는 조건에 "60 보다 큼" = 1시간 안에 악재가 없을 때만. 거래소 해킹 같은 시장 전체 악재도 포함'),
};

const isObject = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const conditionsOf = (rules) => [...(rules?.entry?.conditions || []), ...(rules?.exit?.conditions || [])];
export const paramsOf = (spec) => Object.fromEntries(Object.entries(INDICATORS[spec?.indicator]?.params || {}).map(([k, s]) => [k, spec.params?.[k] ?? s.default]));
export const featuresUsed = (rules) => [...new Set(conditionsOf(rules).map((c) => c.indicator).filter((i) => INDICATORS[i]?.feature))];
export const needsOf = (rules) => [...new Set(featuresUsed(rules).map((f) => INDICATORS[f].needs).filter(Boolean))];
// 뉴스는 과거 자료가 없다. 악재에 파는 조건(하나라도)만 뉴스면 그것만 빼고 과거 시험을 한다.
const isNews = (c) => INDICATORS[c?.indicator]?.needs === 'news';
const isSurge = (c) => c?.indicator === 'surge_min';
export const usesSurge = (rules) => rules?.coins?.[0] === SURGE;
export const hasBacktest = (rules) => !usesSurge(rules) && !(rules?.entry?.conditions || []).some((c) => isNews(c) || isSurge(c)) && !(rules?.exit?.logic === 'all' && (rules.exit.conditions || []).some(isNews));
// 급증 전략 과거 시험 (surgebt.mjs): 5분봉 거래대금으로 급증을 다시 찾을 수 있는 것만. 사는 조건에 뉴스·바이낸스 등 다른 자료가 없어야 한다 (악재에 파는 조건은 빼고 시험)
export const surgeBacktestable = (rules) => usesSurge(rules) && !(rules?.entry?.conditions || []).some(isNews) && needsOf(rules).every((n) => n === 'surge' || n === 'news') && !(rules?.exit?.logic === 'all' && (rules.exit.conditions || []).some(isNews));
export const daysOf = (rules) => Math.min(BACKTEST_DAYS[rules.timeframe] ?? 365, needsOf(rules).includes('derivs') ? 365 : Infinity);
export const rulesKeyOf = (rules) => JSON.stringify(rules);

// 검사 + 정리. { ok, problems, rules } — rules 는 기본값을 채우고 칸 순서를 맞춘 것 (같은 전략이면 글자까지 같다)
export function validateRules(input) {
  const problems = [];
  const bad = (m) => problems.push(m);
  if (!isObject(input)) return { ok: false, problems: ['규칙표가 비어 있어요.'], rules: null };
  const unknown = (o, keys, where) => { const x = Object.keys(o).filter((k) => !keys.includes(k)); if (x.length) bad(`${where}: 모르는 칸 ${x.join(', ')}`); };
  const inRange = (v, [min, max], label, required) => {
    if (v == null) { if (required) bad(`${label}: 값이 없어요.`); return undefined; }
    if (typeof v !== 'number' || !Number.isFinite(v)) { bad(`${label}: 숫자여야 해요.`); return undefined; }
    if (v < min || v > max) bad(`${label}: ${min}~${max} 사이여야 해요 (지금 ${v}).`);
    return v;
  };
  const indicator = (spec, where) => {
    const def = Object.hasOwn(INDICATORS, spec.indicator) ? INDICATORS[spec.indicator] : null;
    if (!def) { bad(`${where}: 모르는 지표 ${spec.indicator}`); return null; }
    if (spec.params != null && !isObject(spec.params)) { bad(`${where}: params 형식 오류`); return null; }
    unknown(spec.params || {}, Object.keys(def.params), `${where} ${def.label}`);
    const p = paramsOf(spec);
    for (const [k, s] of Object.entries(def.params)) {
      inRange(p[k], [s.min, s.max], `${where} ${def.label} ${s.label}`, true);
      if (s.int && typeof p[k] === 'number' && !Number.isInteger(p[k])) bad(`${where} ${def.label} ${s.label}: 정수여야 해요.`);
    }
    if (spec.indicator === 'macd_hist' && !(p.fast < p.slow)) bad(`${where}: MACD 빠른 값은 느린 값보다 작아야 해요.`);
    return { def, out: { indicator: spec.indicator, ...(Object.keys(p).length ? { params: p } : {}) } };
  };
  const condition = (c, where) => {
    if (!isObject(c)) { bad(`${where}: 형식 오류`); return null; }
    unknown(c, ['indicator', 'params', 'op', 'value'], where);
    const l = indicator(c, where);
    if (!Object.hasOwn(OPERATORS, c.op)) bad(`${where}: 모르는 비교 ${c.op}`);
    let value = c.value;
    if (isObject(c.value)) {
      unknown(c.value, ['indicator', 'params'], `${where} 비교 대상`);
      const r = indicator(c.value, `${where} 비교 대상`);
      if (l && r && (l.def.unit == null || l.def.unit !== r.def.unit)) bad(`${where}: ${l.def.label} 와 ${r.def.label} 는 서로 비교할 수 없어요.`);
      value = r?.out;
    } else inRange(c.value, l?.def.range || [-1e12, 1e12], `${where} ${l?.def.label || ''} 비교 값`, true);
    return l ? { ...l.out, op: c.op, value } : null;
  };
  const list = (cs, where, required) => {
    if (cs == null && !required) return [];
    if (!Array.isArray(cs)) { bad(`${where} 조건이 목록이 아니에요.`); return []; }
    if (required && !cs.length) bad(`${where} 조건이 하나도 없어요.`);
    if (cs.length > LIMITS.conditions) bad(`${where} 조건은 최대 ${LIMITS.conditions}개예요.`);
    return cs.slice(0, LIMITS.conditions).map((c, i) => condition(c, `${where} 조건 ${i + 1}`));
  };
  const logic = (v, where) => { if (!['all', 'any'].includes(v)) bad(`${where} logic 은 all(모두) 또는 any(하나라도)여야 해요.`); return v; };

  unknown(input, ['coins', 'timeframe', 'entry', 'exit'], '규칙표');
  const coins = Array.isArray(input.coins) ? input.coins : [];
  if (!coins.length) bad('코인이 없어요.');
  if (coins.length > LIMITS.coins) bad(`코인은 최대 ${LIMITS.coins}개예요.`);
  const surge = coins.length === 1 && coins[0] === SURGE;
  const badCoins = surge ? [] : coins.filter((c) => typeof c !== 'string' || !/^[A-Z0-9]{1,15}$/.test(c) || ['KRW', 'USDT'].includes(c));
  if (badCoins.length) bad(`코인 이름이 이상해요: ${badCoins.join(', ')} (예: BTC)`);
  if (new Set(coins).size !== coins.length) bad('같은 코인이 두 번 들어 있어요.');
  if (!Object.hasOwn(TIMEFRAMES, input.timeframe)) bad(`봉은 ${Object.values(TIMEFRAMES).join('·')} 중 하나여야 해요.`);
  const en = isObject(input.entry) ? input.entry : {};
  const ex = isObject(input.exit) ? input.exit : {};
  unknown(en, ['logic', 'conditions'], '사는 조건');
  unknown(ex, ['stopLossPct', 'takeProfitPct', 'trailingStopPct', 'maxHoldHours', 'logic', 'conditions'], '파는 조건');
  const entry = { logic: logic(en.logic ?? 'all', '사는'), conditions: list(en.conditions, '사는', true) };
  const exit = {};
  for (const [k, label, req] of [['stopLossPct', '손절(%)', true], ['takeProfitPct', '익절(%)'], ['trailingStopPct', '따라가는 손절(%)'], ['maxHoldHours', '최대 보유시간']]) {
    const v = inRange(ex[k], LIMITS[k], label, req);
    if (v != null) exit[k] = v;
  }
  const exitConds = list(ex.conditions, '파는', false);
  if (exitConds.length) Object.assign(exit, { logic: logic(ex.logic ?? 'any', '파는'), conditions: exitConds });
  if (exit.takeProfitPct == null && exit.trailingStopPct == null && exit.maxHoldHours == null && !exitConds.length) bad('이익일 때 파는 방법이 없어요 (익절·따라가는 손절·최대 보유시간·파는 조건 중 하나).');
  if (exitConds.some(isSurge)) bad('거래대금 급증은 사는 조건에만 쓸 수 있어요.');
  if (surge) {
    if (entry.logic !== 'all' || !entry.conditions.some((c) => isSurge(c) && ['<', '<='].includes(c.op))) bad('급증 코인 자동 선택에는 사는 조건에 "거래대금 급증 발견 뒤(분) ○○ 이하"가 있어야 하고, 조건이 모두 맞을 때 사야 해요.');
    if (!(exit.maxHoldHours <= 168)) bad('급증 코인 자동 선택에는 최대 보유시간(168시간 이하)이 있어야 해요.');
  }
  for (const c of exitConds.filter(isNews)) {
    if (c.indicator === 'news_good_min') bad('호재는 사는 조건에만 쓸 수 있어요. 악재에 팔려면 "외국 악재 기사 뒤(분)"를 고르세요.');
    else if (['<', '<='].includes(c.op) && c.value < TIMEFRAME_MS[input.timeframe] / 60e3) bad(`악재에 파는 시간은 봉 길이(${TIMEFRAME_MS[input.timeframe] / 60e3}분) 이상이어야 해요. 짧으면 악재를 놓쳐요.`);
  }
  if (input.timeframe === '1d' && featuresUsed({ entry: { conditions: entry.conditions.filter(Boolean) }, exit: { conditions: exitConds.filter(Boolean) } }).some((f) => ['vol_break', 'day_hour', 'day_pct', 'surge_min'].includes(f))) bad('변동성 돌파·시각·오늘 오른 폭·급증은 일봉에 쓸 수 없어요. 15분봉이나 1시간봉으로 고르세요.');
  const ok = problems.length === 0;
  return { ok, problems, rules: ok ? { coins: [...coins], timeframe: input.timeframe, entry, exit } : null };
}

// ---- 규칙표 → 사람 말 (프로그램이 실제로 하는 일)
const n = (x) => Number(x).toLocaleString('ko-KR', { maximumFractionDigits: 6 });
export function indicatorText(spec) {
  const def = INDICATORS[spec?.indicator];
  if (!def) return String(spec?.indicator);
  const p = paramsOf(spec);
  const ps = Object.entries(def.params).map(([k, s]) => `${s.label} ${p[k]}`).join(', ');
  return ps ? `${def.label}[${ps}]` : def.label;
}
export const conditionText = (c) => `${indicatorText(c)} 이(가) ${typeof c.value === 'number' ? n(c.value) : indicatorText(c.value)} ${OPERATORS[c.op] || c.op}`;

export function describeRules(r) {
  const ex = r.exit;
  return [
    usesSurge(r) ? `${TIMEFRAMES[r.timeframe]}이 끝날 때마다, 업비트 원화 코인 전체에서 거래대금이 갑자기 늘어난 코인을 봐요 (5분마다 찾음)` : `${TIMEFRAMES[r.timeframe]}이 끝날 때마다 코인 ${r.coins.length}개를 봐요: ${r.coins.join(', ')}`,
    `사는 조건 (${r.entry.logic === 'any' ? '하나라도' : '모두'} 맞으면 다음 봉 시작 가격에 삼):`,
    ...r.entry.conditions.map((c) => `· ${conditionText(c)}`),
    `손절: 산 값보다 ${n(ex.stopLossPct)}% 떨어지면`,
    ...(ex.takeProfitPct != null ? [`익절: 산 값보다 ${n(ex.takeProfitPct)}% 오르면`] : []),
    ...(ex.trailingStopPct != null ? [`따라가는 손절: 산 뒤 가장 높았던 값보다 ${n(ex.trailingStopPct)}% 떨어지면`] : []),
    ...(ex.maxHoldHours != null ? [`최대 보유: ${n(ex.maxHoldHours)}시간`] : []),
    ...(ex.conditions ? [`파는 조건 (${ex.logic === 'all' ? '모두' : '하나라도'} 맞으면):`, ...ex.conditions.map((c) => `· ${conditionText(c)}`)] : []),
    hasBacktest(r) ? `과거 시험: 최근 ${daysOf(r)}일${needsOf(r).includes('news') ? ' (악재에 파는 조건은 빼고)' : ''}`
      : surgeBacktestable(r) ? `과거 시험: 최근 ${SURGE_BT_DAYS}일 업비트 5분봉에서 같은 기준으로 급증을 다시 찾아서${needsOf(r).includes('news') ? ' (악재에 파는 조건은 빼고)' : ''} (탈락하면 새로 안 삼)`
        : '과거 시험: 없음 (뉴스·바이낸스 자료는 과거 기록이 없어 모의만)',
    ...(usesSurge(r) ? ['비용: 왕복 0.4%로 계산 (작은 코인은 사고팔 때 손해가 더 커서 다른 전략의 2배)'] : []),
  ];
}
