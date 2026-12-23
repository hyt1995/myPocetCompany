// 사는 순간(진입 셋업) — 순수 함수, 외부 의존 없음 → stocktrade/test 에서 테스트한다.
//
// 시가 범위 돌파(ORB): day-trader-skill-kr (sinkytiger, MIT) 의 trader-kr-entry/entry.py `evaluate()` 와
// krcommon/bars.py `session_slots()` 를 Node 로 옮겼다 (커밋 7abdd656b8e3, 2026-12-16). 출처·라이선스는 stocktrade/THIRD_PARTY_NOTICES.md.
//   - 토스 1분봉(시각 = 봉이 끝나는 시각)을 개장 시각 기준 5분봉으로 묶는다. 안의 1분봉 5개가 다 있고 끝난 봉만 센다.
//   - 시가 범위 = 개장 뒤 orMinutes 분(기본 15분: 09:00·09:05·09:10 봉)의 고가.
//   - 신호 = 범위가 끝난 뒤 처음으로 범위 고가 "위에서 끝난" 완성 5분봉 (꼬리만 넘은 봉, 같은 가격에서 끝난 봉은 아님). 하루 1번.
//   - minVolumeX > 0 이면 신호 봉 거래량이 범위 봉 평균의 그 배수 이상이어야 한다 (모자라면 다음 봉을 본다).
//   - 접속매매(개장 ~ 15:20) 봉만. 15:20 부터는 종가 단일가.
// 바꾼 것: 원본의 '진입 금지 시각(09:15·14:50)' 은 규칙표의 사는 시간(entry.windowStart·windowEnd)이 대신하고,
// 신호가 ORB_MAX_SIGNAL_AGE_MIN 분보다 오래됐으면 늦은 진입이라 엔진이 사지 않는다 (원본: "늦은 진입은 다른 거래다").
// 원본처럼 주문은 내지 않는다. 신호는 모의매매 판단 재료일 뿐이다.

import { kst } from './protocol.mjs';

const STEP_S = 300; // 5분봉
const KST_MS = 9 * 3600_000;
export const CONTINUOUS_END_MIN = 15 * 60 + 20; // 접속매매 끝 (종가 단일가 시작)

const dayStartSec = (date) => (Date.parse(`${date}T00:00:00Z`) - KST_MS) / 1000;
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const round2 = (x) => Math.round(x * 100) / 100;

// 토스 캔들 1개 → { t: 봉 시작 유닉스 초, o, h, l, c, v } (형식이 이상하면 null)
export function candleBar(c) {
  const end = Date.parse(String(c?.timestamp || ''));
  const o = Number(c?.openPrice);
  const h = Number(c?.highPrice);
  const l = Number(c?.lowPrice);
  const cl = Number(c?.closePrice);
  if (!Number.isFinite(end) || ![o, h, l, cl].every((x) => Number.isFinite(x) && x > 0)) return null;
  return { t: Math.round(end / 1000) - 60, o, h, l, c: cl, v: Number(c?.volume) || 0 };
}

// 1분봉 → 개장 기준 5분봉 [{ slot, startMin, endMin, o, h, l, c, v, n, complete }] (오늘 것만, 슬롯 순)
export function fiveMinuteSlots(bars, { nowMs, openMin = 9 * 60, endMin = CONTINUOUS_END_MIN } = {}) {
  const date = kst(nowMs).date;
  const d0 = dayStartSec(date);
  const openS = d0 + openMin * 60;
  const endS = d0 + endMin * 60;
  const nowS = Math.floor(nowMs / 1000);
  const groups = new Map();
  for (const b of bars || []) {
    if (!b || !(b.t >= openS && b.t < endS)) continue;
    if (b.t + 60 > nowS) continue; // 아직 안 끝난 1분봉
    const k = Math.floor((b.t - openS) / STEP_S);
    if (!groups.has(k)) groups.set(k, new Map());
    groups.get(k).set(b.t, b); // 같은 봉이 두 번 와도 하나만
  }
  const out = [];
  for (const k of [...groups.keys()].sort((a, b) => a - b)) {
    const g = [...groups.get(k).values()].sort((a, b) => a.t - b.t);
    const start = openS + k * STEP_S;
    const startMin = openMin + k * 5;
    out.push({
      slot: k,
      startMin,
      endMin: startMin + 5,
      o: g[0].o,
      h: Math.max(...g.map((x) => x.h)),
      l: Math.min(...g.map((x) => x.l)),
      c: g[g.length - 1].c,
      v: g.reduce((s, x) => s + x.v, 0),
      n: g.length,
      complete: g.length === STEP_S / 60 && start + STEP_S <= nowS,
    });
  }
  return out;
}

// 시가 범위 돌파 상태.
// 반환: { status: 'pre-open'|'forming'|'no-data'|'waiting'|'triggered', level, range: {high, low, bars, of, avgVolume},
//         trigger: { barStartMin, endMin, price, volumeX, pctOver } | null, last: { close, vsLevelPct, barStartMin } | null, reason }
export function orbSignal({ bars, nowMs, openMin = 9 * 60, orMinutes = 15, minVolumeX = 0 }) {
  const nowMin = kst(nowMs).minutes;
  const nOr = Math.round(orMinutes / 5);
  const orEnd = openMin + orMinutes;
  const res = { status: 'waiting', level: null, range: null, trigger: null, last: null, reason: '' };
  if (nowMin < openMin) return { ...res, status: 'pre-open', reason: `개장(${hhmm(openMin)}) 전` };
  const done = fiveMinuteSlots(bars, { nowMs, openMin }).filter((b) => b.complete);
  const orBars = done.filter((b) => b.slot < nOr);
  const avgVol = orBars.length ? orBars.reduce((s, b) => s + b.v, 0) / orBars.length : null;
  if (orBars.length) res.range = { high: Math.max(...orBars.map((b) => b.h)), low: Math.min(...orBars.map((b) => b.l)), bars: orBars.length, of: nOr, avgVolume: Math.round(avgVol) };
  if (nowMin < orEnd) return { ...res, status: 'forming', reason: `시가 범위 형성 중 (${hhmm(orEnd)} 에 정해짐)` };
  if (orBars.length < nOr) return { ...res, status: 'no-data', reason: `시가 범위 봉이 비어 있음 (${orBars.length}/${nOr})` };
  const lvl = res.range.high;
  res.level = lvl;
  let trig = null;
  for (const b of done) {
    if (b.slot < nOr || !(b.c > lvl)) continue;
    const vx = avgVol ? b.v / avgVol : null;
    if (minVolumeX > 0 && (vx == null || vx < minVolumeX)) continue;
    trig = b;
    break;
  }
  const last = done[done.length - 1];
  res.last = { close: last.c, vsLevelPct: round2((last.c / lvl - 1) * 100), barStartMin: last.startMin };
  if (trig) {
    const vx = avgVol ? trig.v / avgVol : null;
    return {
      ...res,
      status: 'triggered',
      trigger: { barStartMin: trig.startMin, endMin: trig.endMin, price: trig.c, volumeX: vx == null ? null : round2(vx), pctOver: round2((trig.c / lvl - 1) * 100) },
      reason: `${hhmm(trig.startMin)} 봉이 시가 범위 고가 ${lvl.toLocaleString('ko-KR')} 위에서 끝남`,
    };
  }
  const thin = minVolumeX > 0 && last.c > lvl;
  return {
    ...res,
    reason: thin
      ? `${hhmm(last.startMin)} 봉이 범위 고가 위에서 끝났지만 거래량이 범위 평균의 ${minVolumeX}배보다 적음`
      : `시가 범위 고가 ${lvl.toLocaleString('ko-KR')} 아직 안 넘음 (마지막 종가 ${round2((last.c / lvl - 1) * 100)}%)`,
  };
}

export { hhmm };

// 거래량 급증 (2026-12-24, 사장님 지시 "거래량 등 고려해서 매매"): 가장 최근에 끝난 5분봉 거래량이 그날 그 앞 완성 봉 평균의 surgeX 배 이상이고
// 오른 봉(종가 ≥ 시가)이면 신호. 앞 봉이 2개 이상 있어야 판단 (장 시작 직후 거래량은 원래 많다). 엔진이 신호 나이(ORB_MAX_SIGNAL_AGE_MIN)를 본다.
// 반환: { status: 'pre-open'|'forming'|'no-data'|'waiting'|'triggered', trigger: { barStartMin, endMin, price, volumeX } | null, reason }
export function volSignal({ bars, nowMs, openMin = 9 * 60, surgeX = 3 }) {
  const nowMin = kst(nowMs).minutes;
  if (nowMin < openMin) return { status: 'pre-open', trigger: null, reason: `개장(${hhmm(openMin)}) 전` };
  const done = fiveMinuteSlots(bars, { nowMs, openMin }).filter((b) => b.complete);
  if (!done.length) return { status: 'no-data', trigger: null, reason: '오늘 완성된 5분봉 없음' };
  if (done.length < 3) return { status: 'forming', trigger: null, reason: `5분봉 ${done.length}개 — 3개부터 판단` };
  const last = done[done.length - 1];
  const prev = done.slice(0, -1);
  const avg = prev.reduce((s, b) => s + b.v, 0) / prev.length;
  const vx = avg > 0 ? last.v / avg : null;
  if (vx == null) return { status: 'no-data', trigger: null, reason: '앞 봉 거래량 0' };
  if (vx >= surgeX && last.c >= last.o) {
    return { status: 'triggered', trigger: { barStartMin: last.startMin, endMin: last.endMin, price: last.c, volumeX: round2(vx) }, reason: `${hhmm(last.startMin)} 봉 거래량이 앞 평균의 ${round2(vx)}배 (오른 봉)` };
  }
  return { status: 'waiting', trigger: null, reason: last.c < last.o ? `${hhmm(last.startMin)} 봉 거래량 ${round2(vx)}배지만 내린 봉` : `거래량 ${round2(vx)}배 < ${surgeX}배` };
}
