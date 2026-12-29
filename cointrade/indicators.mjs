// 지표 계산과 조건 확인 (외부 라이브러리 없음). 지표 목록·기본값은 rules.mjs.
// 모든 지표는 봉 배열과 같은 길이. 값을 못 구하는 자리는 null. 앞쪽 봉만 쓰므로 미래를 보지 않는다 (테스트로 확인).
// RSI 는 pandas ewm(com=period-1, min_periods=period, adjust=True) 방식 (예전 파이썬 봇 GetRSI 와 같은 값).

import { INDICATORS, conditionText, paramsOf } from './rules.mjs';

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

// 일반적인 지수이동평균 (첫 값에서 시작, period-1 번째부터 유효)
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const alpha = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v == null) continue;
    prev = prev == null ? v : alpha * v + (1 - alpha) * prev;
    if (i >= period - 1) out[i] = prev;
  }
  return out;
}

// pandas ewm(com, adjust=True, min_periods) 와 같은 계산. null 은 건너뛴다.
function ewmAdjusted(values, com, minPeriods) {
  const out = new Array(values.length).fill(null);
  const decay = 1 - 1 / (1 + com);
  let num = 0;
  let den = 0;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v == null) {
      // pandas 기본값(ignore_na=False): 빈 자리도 가중치가 줄어든다
      if (count > 0) {
        num *= decay;
        den *= decay;
      }
      continue;
    }
    num = v + decay * num;
    den = 1 + decay * den;
    count += 1;
    if (count >= minPeriods) out[i] = num / den;
  }
  return out;
}

export function rsi(closes, period) {
  const gains = closes.map((c, i) => (i === 0 ? null : Math.max(c - closes[i - 1], 0)));
  const losses = closes.map((c, i) => (i === 0 ? null : Math.max(closes[i - 1] - c, 0)));
  const g = ewmAdjusted(gains, period - 1, period);
  const l = ewmAdjusted(losses, period - 1, period);
  return closes.map((_, i) => {
    if (g[i] == null || l[i] == null) return null;
    if (l[i] === 0) return g[i] === 0 ? null : 100;
    return 100 - 100 / (1 + g[i] / l[i]);
  });
}

// 이번 봉까지 period 봉 종가의 최고·최저
export function highLow(closes, period) {
  return closes.map((_, i) => {
    if (i < period - 1) return null;
    let hi = -Infinity; let lo = Infinity;
    for (let j = i - period + 1; j <= i; j += 1) { hi = Math.max(hi, closes[j]); lo = Math.min(lo, closes[j]); }
    return { hi, lo };
  });
}

export function priceChangePct(closes, lookback) {
  return closes.map((c, i) => (i >= lookback && closes[i - lookback] ? (c / closes[i - lookback] - 1) * 100 : null));
}

export function volumeChangePct(volumes, lookback) {
  return volumes.map((v, i) => {
    if (i < lookback) return null;
    let sum = 0;
    for (let j = i - lookback; j < i; j += 1) sum += volumes[j];
    const avg = sum / lookback;
    return avg > 0 ? (v / avg - 1) * 100 : null;
  });
}

// 볼린저 %B (표본표준편차, pandas rolling().std() 와 같음)
export function bollingerPctB(closes, period, stdDev) {
  const mid = sma(closes, period);
  return closes.map((c, i) => {
    if (mid[i] == null || period < 2) return null;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j += 1) sq += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(sq / (period - 1));
    const upper = mid[i] + stdDev * sd;
    const lower = mid[i] - stdDev * sd;
    return upper === lower ? null : (c - lower) / (upper - lower);
  });
}

export function macdHist(closes, fast, slow, signal) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const macd = closes.map((_, i) => (f[i] == null || s[i] == null ? null : f[i] - s[i]));
  const firstValid = macd.findIndex((x) => x != null);
  if (firstValid < 0) return macd;
  const sig = ema(macd.slice(firstValid), signal);
  return macd.map((m, i) => {
    const sv = i >= firstValid ? sig[i - firstValid] : null;
    return m == null || sv == null ? null : m - sv;
  });
}

export function series(candles, spec) {
  const def = INDICATORS[spec.indicator];
  if (!def) throw new Error(`지원하지 않는 지표: ${spec.indicator}`);
  if (def.feature) return candles.map((c) => c.x?.[spec.indicator] ?? null); // features.mjs 가 봉에 붙여 둔 자료
  const closes = candles.map((c) => c.close);
  const p = paramsOf(spec);
  switch (spec.indicator) {
    case 'price': return closes;
    case 'price_change_pct': return priceChangePct(closes, p.lookbackBars);
    case 'sma': return sma(closes, p.period);
    case 'ema': return ema(closes, p.period);
    case 'donchian_high': return highLow(closes, p.period).map((x) => x && x.hi);
    case 'donchian_low': return highLow(closes, p.period).map((x) => x && x.lo);
    case 'donchian_mid': return highLow(closes, p.period).map((x) => x && (x.hi + x.lo) / 2);
    case 'rsi': return rsi(closes, p.period);
    case 'volume_change_pct': return volumeChangePct(candles.map((c) => c.volume), p.lookbackBars);
    case 'bollinger_pct_b': return bollingerPctB(closes, p.period, p.stdDev);
    case 'macd_hist': return macdHist(closes, p.fast, p.slow, p.signal);
    default: throw new Error(`계산이 없는 지표: ${spec.indicator}`);
  }
}

function valueAt(candles, spec, cache) {
  const key = JSON.stringify([spec.indicator, spec.params || {}]);
  if (!cache.has(key)) cache.set(key, series(candles, spec));
  return cache.get(key);
}

// 봉 t 에서 조건 하나가 맞나. cache 에 지표를 한 번만 계산해 둔다.
export function checkCondition(candles, cond, cache = new Map(), t = candles.length - 1) {
  const left = valueAt(candles, cond, cache);
  const right = typeof cond.value === 'number' ? null : valueAt(candles, cond.value, cache);
  const r = (i) => (right ? right[i] ?? null : cond.value);
  const a = left[t];
  const b = r(t);
  if (a == null || b == null) return false;
  switch (cond.op) {
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    case 'crosses_above':
    case 'crosses_below': {
      const a1 = left[t - 1];
      const b1 = r(t - 1);
      if (a1 == null || b1 == null) return false;
      return cond.op === 'crosses_above' ? a1 <= b1 && a > b : a1 >= b1 && a < b;
    }
    default: throw new Error(`지원하지 않는 비교: ${conditionText(cond)}`);
  }
}
