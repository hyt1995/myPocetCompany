// 코인 전략용 자료(자본 유입·큰손·개미·펀딩비·김프·뉴스)를 봉마다 숫자로 붙인다. 순수 로직, 외부 연결 없음.
//
// 봉 { time, open, high, low, close, volume } 에 x: { 이름: 값 } 을 더한다. 이름·설명은 rules.mjs INDICATORS 의 feature.
//
// 미래를 안 본다: 봉이 끝난 시각(time + 봉 길이)까지 '알 수 있었던' 값만 쓴다. 평소 값(평균·표준편차)도 그 봉 앞의 것만.

import { INDICATORS, TIMEFRAME_MS, featuresUsed } from './rules.mjs';

const FEATURES = Object.keys(INDICATORS).filter((k) => INDICATORS[k].feature);

const Z_BARS = { '5m': 288, '15m': 480, '1h': 336, '4h': 126, '1d': 60 }; // '평소' = 1일·5일·2주·3주·두 달
const HIGH_BARS = { '5m': 24, '15m': 32, '1h': 24, '4h': 30, '1d': 20 }; // '최근 고점' = 2시간·8시간·하루·5일·20일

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

// data: { flow: Map(봉 시각 → { qv, tbq, close }), derivs: [{ at, top, all, oi }], funding: [{ at, rate }], usdt: Map(봉 시각 → 원), news: [{ at, good }], surge: [{ at }], btc: 비트코인 일봉, etf·stable: money.mjs 줄 }
export function addFeatures(candles, timeframe, { flow = null, derivs = null, funding = null, usdt = null, news = null, surge = null, btc = null, etf = null, stable = null } = {}) {
  const tf = TIMEFRAME_MS[timeframe];
  const n = candles.length;
  const zBars = Z_BARS[timeframe];
  const hb = HIGH_BARS[timeframe];
  const col = Object.fromEntries(FEATURES.map((k) => [k, new Array(n).fill(null)]));

  for (let i = hb; i < n; i += 1) {
    let hi = 0;
    for (let j = i - hb; j < i; j += 1) hi = Math.max(hi, candles[j].high);
    col.breakout[i] = (candles[i].close / hi - 1) * 100;
  }
  // 변동성 돌파·시각: 하루 = 업비트 일봉과 같은 한국 시간 09:00 ~ 다음 날 09:00
  if (tf < 24 * H) {
    let day = null; let prev = null; // { d, open, hi, lo, n }
    for (let i = 0; i < n; i += 1) {
      const c = candles[i];
      const d = Math.floor(c.time / (24 * H));
      if (day?.d !== d) { prev = day; day = { d, open: c.open, hi: c.high, lo: c.low, n: 0 }; }
      day.hi = Math.max(day.hi, c.high); day.lo = Math.min(day.lo, c.low); day.n += 1;
      col.day_hour[i] = (c.time + tf - d * 24 * H) / H;
      if (prev || c.time === d * 24 * H) col.day_pct[i] = (c.close / day.open - 1) * 100; // 하루 중간부터 있는 첫날은 모름
      const range = prev && prev.d === d - 1 && prev.n * tf >= 0.8 * 24 * H ? prev.hi - prev.lo : 0; // 전날 봉이 거의 다 있을 때만
      if (range > 0) col.vol_break[i] = Math.max(-100, Math.min(100, (c.close - day.open) / range));
    }
  }
  for (const [name, rows, age] of [['etf_5d', etf, 6 * 24 * H], ['stable_7d', stable, 4 * 24 * H]]) {
    if (!rows?.length) continue;
    const at = asOf(rows, age);
    for (let i = 0; i < n; i += 1) col[name][i] = at(candles[i].time + tf)?.v ?? null;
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
  if (surge?.length) {
    const at = asOf(surge, 24 * H);
    for (let i = 0; i < n; i += 1) { const s = at(candles[i].time + tf); if (s) col.surge_min[i] = (candles[i].time + tf - s.at) / 60e3; }
  }
  if (news) {
    const at = asOf(news, 24 * H); // 이 코인 + 시장 전체('ALL') 기사
    const badAt = asOf(news.filter((x) => !x.good && !x.weak), 24 * H);
    for (let i = 0; i < n; i += 1) {
      const end = candles[i].time + tf;
      const a = at(end);
      if (a?.good) col.news_good_min[i] = (end - a.at) / 60e3; // 마지막 기사가 악재면 null = 안 삼
      const b = badAt(end);
      col.news_bad_min[i] = b ? (end - b.at) / 60e3 : 1440; // 하루 안에 악재가 없으면 1440
    }
  }
  return candles.map((c, i) => ({ ...c, x: Object.fromEntries(Object.entries(col).map(([k, v]) => [k, v[i]])) }));
}

// 규칙이 쓰는 자료가 처음으로 다 있는 봉부터만 시험한다 (자료 없는 앞쪽이 '앞 절반'에 들어가 거래 0 으로 탈락하지 않게). 자료가 아예 없으면 []
export function trimToFeatures(candles, rules) {
  const names = featuresUsed(rules).filter((f) => INDICATORS[f].needs !== 'news');
  if (!names.length) return candles;
  const i = candles.findIndex((c) => names.every((f) => c.x?.[f] != null));
  return i < 0 ? [] : candles.slice(i);
}
