// 사기 직전 위험 점검 (순수 함수, 외부 의존 없음 → stocktrade/test 에서 테스트).
// day-trader-skill-kr(MIT) trader-kr-risk/check.py 의 종목 상태 부분(status_reasons·active·BLOCK_WARNINGS)을 옮겼다. 출처 THIRD_PARTY_NOTICES.md.
//
// 노트북(mpc-stock)이 다른 살 조건을 다 통과한 종목만 토스증권 종목 정보(/api/v1/stocks)·유의사항(/api/v1/stocks/{종목}/warnings)을 받아
// riskOfStatus() 로 { always, warn } 를 만들고, 엔진 decideTick 의 마지막 관문(riskGate)이 막는다.
//   always = 규칙표와 상관없이 항상 안 삼: 거래정지·정리매매·상장 상태 이상·VI 발동 중·종목 상태를 못 받음
//            (그 순간 그 가격에 실제로 살 수 없어서 모의 체결이 거짓이 되는 경우 — 원본도 상태를 못 받으면 막는다)
//   warn   = 규칙표 filters.excludeWarnings 가 true 일 때만 안 삼: 오늘 걸린 투자경고·투자위험·단기과열·신주인수권·투자주의 등 그 밖의 유의사항
// 원본과 다른 점: ETF·우선주는 막지 않는다(기존 직원 동작이 바뀌어서, 사장님 결정 뒤에), 상·하한가·호가창·DART 공시·손익비 점검은 아직 안 옮겼다.

export const RISK_STATUS_TTL_MS = 10 * 60_000; // 종목 정보(거래정지·상장 상태)는 10분 기억
export const RISK_WARN_TTL_MS = 60_000; // 유의사항(VI 포함)은 1분만 기억 (VI 는 보통 2분)

// 원본 BLOCK_WARNINGS 그대로 (+ 이름을 모르는 유형은 그 유형 이름으로)
export const WARNING_NAMES = {
  INVESTMENT_WARNING: '투자경고종목',
  INVESTMENT_RISK: '투자위험종목',
  OVERHEATED: '단기과열종목',
  LIQUIDATION_TRADING: '정리매매',
  STOCK_WARRANTS: '신주인수권',
  VI_STATIC: '정적 VI 발동 중',
  VI_DYNAMIC: '동적 VI 발동 중',
  VI_STATIC_AND_DYNAMIC: '정적·동적 VI 발동 중',
  INVESTMENT_CAUTION: '투자주의종목',
};
const ALWAYS_WARNINGS = new Set(['VI_STATIC', 'VI_DYNAMIC', 'VI_STATIC_AND_DYNAMIC', 'LIQUIDATION_TRADING']);

// '2026-10-28', '20261028', '2026-10-28T00:00:00+09:00' → 'YYYY-MM-DD', 못 읽으면 null (원본 krx.parse_day)
export function parseDay(text) {
  const s = String(text ?? '').trim();
  let d = null;
  if (/^\d{8}$/.test(s)) d = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  else if (/^\d{4}-\d{2}-\d{2}/.test(s)) d = s.slice(0, 10);
  if (!d) return null;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d ? d : null;
}

// 오늘 걸린 유의사항인가. 날짜를 못 읽으면 걸린 것으로 본다 (막는 쪽, 원본 active())
export function activeOn(w, date) {
  const sRaw = w?.startDate;
  const eRaw = w?.endDate;
  const s = sRaw ? parseDay(sRaw) : null;
  const e = eRaw ? parseDay(eRaw) : null;
  const t = parseDay(date);
  if ((sRaw && !s) || (eRaw && !e) || !t) return true;
  return (!s || s <= t) && (!e || t <= e);
}

// st = { stock: 토스 종목 정보 | null, warnings: [토스 유의사항] | null, error?: 문자열 }
// 반환 { always: [이유], warn: [이유] } — 둘 다 비면 통과
export function riskOfStatus(st, date) {
  const always = [];
  const warn = [];
  if (!st || st.error || !st.stock) {
    always.push(`종목 상태를 못 받음 (${String(st?.error || '자료 없음').slice(0, 60)})`);
    return { always, warn };
  }
  const s = st.stock;
  if (s.status && s.status !== 'ACTIVE') always.push(`상장 상태 ${s.status}`);
  const kd = s.koreanMarketDetail || {};
  if (kd.krxTradingSuspended) always.push('KRX 거래정지 중');
  if (kd.liquidationTrading) always.push('정리매매 중');
  const seen = new Set();
  for (const w of Array.isArray(st.warnings) ? st.warnings : []) {
    const k = w?.warningType;
    if (!k || seen.has(k) || !activeOn(w, date)) continue;
    seen.add(k);
    const name = WARNING_NAMES[k] || `유의사항 ${String(k).slice(0, 30)}`;
    if (ALWAYS_WARNINGS.has(k)) {
      if (!(k === 'LIQUIDATION_TRADING' && kd.liquidationTrading)) always.push(name);
    } else warn.push(name);
  }
  return { always, warn };
}

// 규칙표 기준으로 막는 이유 하나 (없으면 null)
export function riskBlockReason(rules, r) {
  if (!r) return null;
  if (r.always?.length) return r.always[0];
  if (rules?.filters?.excludeWarnings && r.warn?.length) return r.warn[0];
  return null;
}
