// 시장 현황판 리스너 감시 (2026-12-29). 순수 함수만 — 노트북 mpc-stock(worker/src/index.js)이 5분 판단 때 부른다.
//
// 왜: 12/29 장 운영일에 mpc-market 은 하루 40번쯤 현황판을 새로 썼는데(뉴스 본문 318건), mpc-stock 직원 거의 전부가
// 하루 내내 '시장 현황판 자료가 #분보다 오래돼서 새로 사지 않음'(240분 직원까지) → 거래 0. 같은 날 0-D 수혜주 반응도
// 오늘 AI 테마가 하나도 없이 '테마 사전'만 → mpc-stock 이 받은 현황판·AI 분석 문서가 어제 것에서 멈춰 있었다.
// Firestore 리스너는 ① 오류가 나면 그 자리에서 영영 끝나고(다시 붙이는 코드가 없었다) ② 노트북 네트워크가 바뀌거나
// 잠들었다 깨면 오류 없이 조용히 멈출 수 있다. → 장중에 현황판 자료가 오래되면 연결을 다시 하고, 그래도 오래되면
// 'mpc-market 이 안 쓰는 것'이라고 상태에 남긴다. 주기적으로 읽지 않는다 (다시 연결할 때 리스너 첫 읽기만, 20분에 한 번까지).

import { kst } from './protocol.mjs';

export const MARKET_STALE_MIN = 25; // 장중 빠른 갱신이 10분마다라 25분이면 확실히 늦은 것 (전체 갱신이 몇 분 걸려도)
export const RECONNECT_GAP_MIN = 20; // 다시 연결은 20분에 한 번까지 (mpc-market 이 정말 멈춘 날 읽기 한도 보호)
export const WATCH_FROM_MIN = 9 * 60 + 20; // 09:10 첫 빠른 갱신 뒤
export const WATCH_TO_MIN = 15 * 60 + 15;

// stockAt: 리스너로 받은 mpc_mw_latest/stock 의 at (ms 또는 null). open: 오늘 장 운영일인지.
// 돌려줌: { check: 장중 감시 시간인지, stale, ageMin, reconnect: 지금 다시 연결할지 }
export function marketWatch({ stockAt, nowMs, open, lastReconnectAt = 0 }) {
  const t = kst(nowMs);
  const check = Boolean(open) && t.minutes >= WATCH_FROM_MIN && t.minutes <= WATCH_TO_MIN;
  const ageMin = stockAt ? Math.round((nowMs - stockAt) / 60000) : null;
  const stale = check && (ageMin == null || ageMin > MARKET_STALE_MIN);
  const reconnect = stale && nowMs - (lastReconnectAt || 0) >= RECONNECT_GAP_MIN * 60000;
  return { check, stale, ageMin, reconnect };
}

// 다시 연결한 뒤 결과 문장 (상태 문서 errors 에 남겨 디지스트 4장에 보이게)
export function reconnectOutcome({ beforeAt, afterAt, nowMs }) {
  const age = (at) => (at ? `${Math.round((nowMs - at) / 60000)}분 전` : '없음');
  if (afterAt && (!beforeAt || afterAt > beforeAt) && nowMs - afterAt <= MARKET_STALE_MIN * 60000) {
    return { ok: true, message: `다시 연결하니 새 현황판 자료를 받음 (받고 있던 것 ${age(beforeAt)} → ${age(afterAt)}) — 리스너가 멈춰 있었음` };
  }
  return { ok: false, message: `다시 연결해도 현황판 자료가 ${age(afterAt || beforeAt)} 것 — mpc-market 이 새로 안 쓰는 것으로 보임 (/market 마지막 수집·노트북 mpc-market 확인)` };
}

// 리스너 오류 뒤 다시 붙일 때까지 기다릴 시간: 1분, 2분, 4분 … 최대 15분
export const resubscribeDelayMs = (failures) => Math.min(15, 2 ** Math.max(0, (failures || 1) - 1)) * 60000;
