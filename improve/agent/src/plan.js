// 노트북 mpc-improve 의 일정 판단 (순수 함수 → improve/test 에서 테스트). Firebase 를 가져오지 않는다.

import { RUN_AT_MIN, kstMinutes } from '../../protocol.mjs';

// 다음 한국 시간 HH:MM(분)까지 남은 ms (지났으면 내일)
export function msUntilKst(minute, nowMs = Date.now()) {
  const nowMin = kstMinutes(nowMs);
  const sec = new Date(nowMs).getUTCSeconds() * 1000 + new Date(nowMs).getUTCMilliseconds();
  let diff = (minute - nowMin) * 60_000 - sec;
  if (diff <= 0) diff += 24 * 60 * 60_000;
  return diff;
}

// 그 장 운영일의 분석 시각 (한국 시간 15:40)을 ms 로
export const runAtMs = (day) => Date.parse(`${day}T00:00:00Z`) - 9 * 3600_000 + RUN_AT_MIN * 60_000;

// 개선 분석을 지금 해야 하나.
//   latestDay: 노트북 파일에 있는 가장 최근 장중 기록 날짜 (= 마지막 장 운영일)
//   lockAt:    마지막으로 분석한 시각 (mpc_imp_status/run.at)
// 그 장 운영일 15:40 이 지났는데 그 뒤로 분석을 안 했으면 한다. (장중에 [지금 분석]을 눌러도 장 마감 뒤 분석은 따로 한다.
// 노트북이 15:40 에 꺼져 있었으면 켤 때 따라잡는다.)
export function analysisDue({ latestDay, lockAt, nowMs = Date.now() }) {
  if (!latestDay) return false;
  const due = runAtMs(latestDay);
  return nowMs >= due && !(lockAt >= due);
}

// 요청 문서 → 처리할 요청인가 (다시 켰을 때 이미 처리한 요청을 또 하지 않게)
export function freshRequest(req, lastHandledAt) {
  if (!req || !['run', 'digest'].includes(req.action) || !Number.isFinite(req.at)) return null;
  return req.at > (lastHandledAt || 0) ? req : null;
}
