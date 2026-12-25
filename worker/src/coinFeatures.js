// 코인 전략용 자료(자본 유입·큰손·개미·펀딩비·김프·뉴스)를 봉마다 숫자로 붙인다. 순수 로직, 외부 연결 없음.
//
// 봉 { time, open, high, low, close, volume } 에 x: { 이름: 값 } 을 더한다. 규칙표는 { indicator: 'x:이름' } 로 쓴다.
// 업비트 코인 모의 직원·과거 시험에서만 쓴다. 사이트 전략 AI·바이낸스 직원의 규칙 검사(capabilities.js)는 'x:' 를 모르므로 통과하지 않는다.
//
// 미래를 안 본다: 봉이 끝난 시각(time + 봉 길이)까지 '알 수 있었던' 값만 쓴다. 평소 값(평균·표준편차)도 그 봉 앞의 것만.

import { validateRules } from './capabilities.js';
import { TIMEFRAME_MS } from './strategy.js';

export const FEATURES = {
  breakout: { label: '최근 고점보다 (%)', range: [-100, 1000] },
  buy_z: { label: '시장가 매수 비중 (평소보다 몇 배 튀었나, z)', range: [-20, 20], needs: 'flow' },
  buy_ratio: { label: '시장가 매수 비중 (%)', range: [0, 100], needs: 'flow' },
  vol_x: { label: '세계 거래대금 (앞 20봉 평균의 몇 배)', range: [0, 1000], needs: 'flow' },
  whale_gap: { label: '큰손 롱 − 개미 롱 (평소 대비, z 차이)', range: [-40, 40], needs: 'derivs' },
  whale_chg24: { label: '큰손 롱·숏 비율 24시간 변화 (%)', range: [-100, 1000], needs: 'derivs' },
  crowd_chg24: { label: '개미 롱·숏 비율 24시간 변화 (%)', range: [-100, 1000], needs: 'derivs' },
  crowd_z: { label: '개미 롱 쏠림 (평소 대비, z)', range: [-20, 20], needs: 'derivs' },
  oi_chg24: { label: '선물에 걸린 돈(미결제약정) 24시간 변화 (%)', range: [-100, 1000], needs: 'derivs' },
  funding: { label: '펀딩비 (%, 플러스 = 롱이 돈을 냄)', range: [-5, 5], needs: 'funding' },
  btc_trend: { label: '비트코인이 200일 평균보다 (%)', range: [-100, 1000], needs: 'btc' },
  kimchi_z: { label: '김치프리미엄 (평소 대비, z)', range: [-20, 20], needs: 'kimchi' },
  news_good_min: { label: '외국 호재 기사를 본 뒤 (분)', range: [0, 100000], needs: 'news' },
};

export const isFeature = (indicator) => typeof indicator === 'string' && indicator.startsWith('x:');
export const featureOf = (indicator) => indicator.slice(2);

const conditionsOf = (rules) => [...(rules.entry?.conditions || []), ...(rules.exit?.conditions || [])];
export const featuresUsed = (rules) => [...new Set(conditionsOf(rules).map((c) => c.indicator).filter(isFeature).map(featureOf))];
export const needsOf = (rules) => [...new Set(featuresUsed(rules).map((f) => FEATURES[f]?.needs).filter(Boolean))];

// 코인 규칙표 검사 = 기존 엄격 검사 + 'x:' 자료 + 따라가는 손절
export function validateCoinRules(rules) {
  const errors = [];
  const swap = (c, where) => {
    if (!isFeature(c.indicator)) return c;
    const def = FEATURES[featureOf(c.indicator)];
    if (!def) errors.push(`${where}: 모르는 자료 ${c.indicator}`);
    else if (typeof c.value !== 'number' || c.value < def.range[0] || c.value > def.range[1]) errors.push(`${where}: ${c.indicator} 비교 값이 범위 밖`);
    if (c.params) errors.push(`${where}: ${c.indicator} 는 params 를 쓰지 않음`);
    return { indicator: 'rsi', op: c.op, value: 50 };
  };
  const { trailingStopPct, ...exit } = rules.exit || {};
  if (trailingStopPct != null && !(trailingStopPct >= 0.5 && trailingStopPct <= 50)) errors.push('따라가는 손절은 0.5~50% 여야 해요.');
  const plain = {
    ...rules,
    entry: { ...rules.entry, conditions: (rules.entry?.conditions || []).map((c) => swap(c, '진입')) },
    exit: { ...exit, ...(exit.conditions ? { conditions: exit.conditions.map((c) => swap(c, '청산')) } : {}) },
  };
  return [...errors, ...validateRules(plain)];
}

const Z_BARS = { '5m': 288, '1h': 336, '4h': 126, '1d': 60 }; // '평소' = 1일·2주·3주·두 달
const HIGH_BARS = { '5m': 24, '1h': 24, '4h': 30, '1d': 20 }; // '최근 고점' = 2시간·하루·5일·20일

// 앞 n 개(자기 자신 빼고)의 평균·표준편차로 z. 값이 80% 넘게 있어야 한다.
export function rollingZ(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0; let sq = 0; let k = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v != null && k >= n * 0.8) {
      const m = sum / k;
      const sd = Math.sqrt(Math.max(0, sq / k - m * m));
      if (sd > Math.abs(m) * 1e-6 + 1e-9) out[i] = Math.max(-20, Math.min(20, (v - m) / sd));
    }
    if (v != null) { sum += v; sq += v * v; k += 1; }
    const old = i >= n ? values[i - n] : null;
    if (old != null) { sum -= old; sq -= old * old; k -= 1; }
  }
  return out;
}

// 시각 순 [{ at, ... }] 에서 t 까지 알 수 있었던 마지막 것 (maxAge 보다 오래됐으면 null)
export function asOf(rows, maxAgeMs) {
  let j = -1;
  let prev = -Infinity;
  return (t) => {
    if (t < prev) j = -1;
    prev = t;
    while (j + 1 < rows.length && rows[j + 1].at <= t) j += 1;
    return j >= 0 && t - rows[j].at <= maxAgeMs ? rows[j] : null;
  };
}

const H = 3600e3;
const chg = (a, b) => (a != null && b ? (a / b - 1) * 100 : null);

// data: { flow: Map(봉 시각 → { qv, tbq, close }), derivs: [{ at, top, all, oi }], funding: [{ at, rate }], usdt: Map(봉 시각 → 원), news: [{ at, good }], btc: 비트코인 일봉 }
export function addFeatures(candles, timeframe, { flow = null, derivs = null, funding = null, usdt = null, news = null, btc = null } = {}) {
  const tf = TIMEFRAME_MS[timeframe];
  const n = candles.length;
  const zBars = Z_BARS[timeframe];
  const hb = HIGH_BARS[timeframe];
  const col = Object.fromEntries(Object.keys(FEATURES).map((k) => [k, new Array(n).fill(null)]));

  for (let i = hb; i < n; i += 1) {
    let hi = 0;
    for (let j = i - hb; j < i; j += 1) hi = Math.max(hi, candles[j].high);
    col.breakout[i] = (candles[i].close / hi - 1) * 100;
  }
  if (flow?.size) {
    const f = candles.map((c) => flow.get(c.time) || null);
    for (let i = 2; i < n; i += 1) {
      const w = [f[i], f[i - 1], f[i - 2]];
      if (w.every(Boolean)) {
        const qv = w.reduce((s, x) => s + x.qv, 0);
        if (qv > 0) col.buy_ratio[i] = (w.reduce((s, x) => s + x.tbq, 0) / qv) * 100;
      }
      if (i >= 20 && f[i]) {
        let s = 0; let k = 0;
        for (let j = i - 20; j < i; j += 1) if (f[j]) { s += f[j].qv; k += 1; }
        if (k >= 16 && s > 0) col.vol_x[i] = f[i].qv / (s / k);
      }
    }
    col.buy_z = rollingZ(col.buy_ratio, zBars);
    if (usdt?.size) {
      const kp = candles.map((c, i) => (f[i]?.close && usdt.get(c.time) ? (c.close / (f[i].close * usdt.get(c.time)) - 1) * 100 : null));
      col.kimchi_z = rollingZ(kp, zBars);
    }
  }
  if (derivs?.length) {
    const now = asOf(derivs, 8 * H);
    const before = asOf(derivs, 8 * H);
    const top = new Array(n).fill(null); const all = new Array(n).fill(null);
    for (let i = 0; i < n; i += 1) {
      const end = candles[i].time + tf;
      const a = now(end);
      const b = before(end - 24 * H);
      if (!a) continue;
      if (a.top > 0) top[i] = Math.log(a.top);
      if (a.all > 0) all[i] = Math.log(a.all);
      col.whale_chg24[i] = chg(a.top, b?.top);
      col.crowd_chg24[i] = chg(a.all, b?.all);
      col.oi_chg24[i] = chg(a.oi, b?.oi);
    }
    const tz = rollingZ(top, zBars);
    col.crowd_z = rollingZ(all, zBars);
    col.whale_gap = tz.map((z, i) => (z == null || col.crowd_z[i] == null ? null : z - col.crowd_z[i]));
  }
  if (funding?.length) {
    const at = asOf(funding, 12 * H);
    for (let i = 0; i < n; i += 1) col.funding[i] = at(candles[i].time + tf)?.rate ?? null;
    col.funding = col.funding.map((r) => (r == null ? null : r * 100));
  }
  if (btc?.length) {
    // 끝난 일봉만: 그날 봉은 하루가 지나야 알 수 있다
    const rows = [];
    let sum = 0;
    btc.forEach((c, i) => {
      sum += c.close - (i >= 200 ? btc[i - 200].close : 0);
      if (i >= 199) rows.push({ at: c.time + 24 * H, v: (c.close / (sum / 200) - 1) * 100 });
    });
    const at = asOf(rows, 48 * H);
    for (let i = 0; i < n; i += 1) col.btc_trend[i] = at(candles[i].time + tf)?.v ?? null;
  }
  if (news) {
    const at = asOf(news, 24 * H);
    for (let i = 0; i < n; i += 1) {
      const end = candles[i].time + tf;
      const a = at(end);
      if (a?.good) col.news_good_min[i] = (end - a.at) / 60e3; // 마지막 기사가 악재면 null = 안 삼
    }
  }
  return candles.map((c, i) => ({ ...c, x: Object.fromEntries(Object.entries(col).map(([k, v]) => [k, v[i]])) }));
}

// 규칙이 쓰는 자료가 처음으로 다 있는 봉부터만 시험한다 (자료 없는 앞쪽이 '앞 절반'에 들어가 거래 0 으로 탈락하지 않게). 자료가 아예 없으면 []
export function trimToFeatures(candles, rules) {
  const names = featuresUsed(rules).filter((f) => FEATURES[f].needs !== 'news');
  if (!names.length) return candles;
  const i = candles.findIndex((c) => names.every((f) => c.x?.[f] != null));
  return i < 0 ? [] : candles.slice(i);
}
