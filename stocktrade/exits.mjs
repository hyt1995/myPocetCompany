// 사기 전에 정하는 청산 계획 (손절가·목표가·비용 뺀 손익비) — 순수 함수, 외부 의존 없음 → stocktrade/test 에서 테스트한다.
//
// day-trader-skill-kr (sinkytiger, MIT) 의 trader-kr-exit/exit.py `compute()` 와 krcommon/krx.py `round_tick()`·`price_limits()`·
// `cost_per_share()` 를 Node 로 옮겼다 (커밋 7abdd656b8e3, 2026-12-16). 출처·라이선스는 stocktrade/THIRD_PARTY_NOTICES.md.
//   - 손절가: 시가 범위 중간값(or_mid) / 시가 범위 저가(or_low) / 산 값 아래 %(pct) → 호가 단위로 내림 (산 값에서 멀어지는 쪽).
//   - 목표가: 산 값 + R × 위험(산 값 − 손절가), 또는 산 값 위 % → 호가 단위로 반올림.
//   - 순손익비 = (목표 − 산 값 − 목표 때 비용) / (위험 + 손절 때 비용). 비용 = 매수·매도 수수료 + 매도세 (주당, 버림 없이).
//   - 거절(= 안 삼): 손절가가 산 값 이상, 위험이 호가 2칸 또는 산 값의 0.05% 보다 좁음, 목표가가 상한가(전일 종가로 추정)보다 높음.
// 바꾼 것: 규칙표 exit.stopLossPct 를 '손절 최대 폭'으로 같이 써서 범위 손절이 이보다 멀면 안 산다 (원본은 수량을 줄이는데 우리는 금액이 고정),
// 순손익비가 exit.minRewardRisk 보다 낮으면 안 산다 (원본은 trader-kr-risk 가 막음), ATR·직접 정한 가격 손절은 옮기지 않음.
// 정한 손절가·목표가는 보유 종목에 붙여 두고, 산 뒤에는 바꾸지 않는다 (원본: "손절가를 더 멀리 옮기지 마세요").
// 손절은 계획이지 보장이 아니다: 확인이 1분마다라 갭·급락·VI 중에는 손절가보다 나쁘게 체결될 수 있다. 순손익비에는 모의 체결의 ±0.1% 가 안 들어간다.

import { COMMISSION_RATE, SELL_TAX_RATE, STOP_RULES, exitPlanOf, floorTick, tickSize } from './protocol.mjs';

export const MIN_RISK_TICKS = 2;
export const MIN_RISK_PCT = 0.05;

const round2 = (x) => Math.round(x * 100) / 100;
const clean = (x) => Math.round(x * 1e6) / 1e6; // 9699.999999999998 같은 소수 찌꺼기로 한 칸 더 내려가지 않게
const won = (x) => Number(x).toLocaleString('ko-KR');

export const roundTick = (p) => {
  const t = tickSize(p);
  return Math.floor(clean(p / t) + 0.5) * t;
};
// 전일 종가 ±30% 의 상·하한가 추정값 (폭은 기준가 호가 단위로 버림)
export function priceLimits(base) {
  const t = tickSize(base);
  const width = Math.floor(clean((base * 0.3) / t)) * t;
  return { lower: Math.floor(base - width), upper: Math.floor(base + width) };
}
export const costPerShare = (entry, exit) => entry * COMMISSION_RATE + exit * (COMMISSION_RATE + SELL_TAX_RATE);

// entry: 모의 체결 매수가(호가 단위), range: { high, low } 시가 범위 (orbSignal 결과), base: 전일 종가 (없으면 상한가 확인 안 함)
// 반환: { ok: true, plan } | { ok: true, plan: null }(계획을 안 쓰는 규칙표) | { ok: false, why }
export function exitPlan(rules, { entry, range = null, base = null }) {
  const po = exitPlanOf(rules);
  if (!po) return { ok: true, plan: null };
  const x = rules.exit;
  const no = (why) => ({ ok: false, why: `청산 계획: ${why}` });
  let raw;
  if (po.stopRule === 'pct') raw = entry * (1 - x.stopLossPct / 100);
  else {
    if (!(range?.high > 0) || !(range?.low > 0)) return no('시가 범위 저가 자료 없음 (손절가를 정할 수 없음)');
    raw = po.stopRule === 'or_mid' ? (range.high + range.low) / 2 : range.low;
  }
  const stop = floorTick(clean(raw));
  if (!(stop > 0) || stop >= entry) return no(`손절가 ${won(stop)} 가 산 값 ${won(entry)} 아래가 아님`);
  const risk = entry - stop;
  if (risk < Math.max(MIN_RISK_TICKS * tickSize(stop), (entry * MIN_RISK_PCT) / 100)) return no(`손절 폭 ${won(risk)}원이 너무 좁음 (호가 ${MIN_RISK_TICKS}칸·${MIN_RISK_PCT}% 미만)`);
  const riskPct = round2((risk / entry) * 100);
  // pct 손절은 호가 단위로 내리면서 최대 폭을 조금 넘을 수 있어 범위 손절만 본다
  if (po.stopRule !== 'pct' && (risk / entry) * 100 > x.stopLossPct) return no(`손절 폭 ${riskPct}% 가 최대 ${x.stopLossPct}% 보다 넓음`);
  const target = roundTick(po.targetR ? entry + po.targetR * risk : entry * (1 + x.takeProfitPct / 100));
  if (target <= entry) return no(`목표가 ${won(target)} 가 산 값 이하`);
  if (base > 0) {
    const { upper } = priceLimits(base);
    if (target > upper) return no(`목표가 ${won(target)} 가 오늘 상한가(추정 ${won(upper)})보다 높아 닿을 수 없음`);
  }
  const rr = round2((target - entry) / risk);
  const rrNet = round2((target - entry - costPerShare(entry, target)) / (risk + costPerShare(entry, stop)));
  if (po.minRewardRisk && rrNet < po.minRewardRisk) return no(`비용 뺀 손익비 ${rrNet} 가 최소 ${po.minRewardRisk} 보다 낮음`);
  return { ok: true, plan: { stopRule: po.stopRule, stop, target, targetR: po.targetR || null, riskPct, rr, rrNet } };
}

// 보유 종목에 붙은 계획으로 팔지 판단 (목표 → 손절, 계획이 없으면 null 이 아니라 부르지 않는다)
export function planExitReason(plan, price) {
  if (price >= plan.target) return `목표가 ${won(plan.target)}원 도달${plan.targetR ? ` (위험의 ${plan.targetR}배)` : ''}`;
  if (price <= plan.stop) return `손절가 ${won(plan.stop)}원 (${STOP_RULES[plan.stopRule] || plan.stopRule})`;
  return null;
}
