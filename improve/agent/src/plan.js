// 노트북 mpc-improve 의 일정 판단 (순수 함수 → improve/test 에서 테스트). Firebase 를 가져오지 않는다.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COIN_BT_MAX_AGE_H, COIN_BT_RETRY_H, RUN_AT_MIN, kstMinutes } from '../../protocol.mjs';

// 켤 때의 코드 버전 = 저장소 git 커밋 앞 7자리 (git 명령 없이 .git 파일만 읽음, 실패하면 null).
// 디지스트 맨 위에 적어서, 개발 세션·사장님이 GitHub main 맨 위 커밋과 비교해 노트북 [업데이트] 가 들어갔는지 바로 본다 (2026-12-26).
export function gitHead(repoDir) {
  const hex = (v) => (/^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : null);
  try {
    const head = readFileSync(join(repoDir, '.git', 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return hex(head);
    const ref = head.slice(4).trim();
    if (!/^refs\/[\w./-]+$/.test(ref) || ref.includes('..')) return null;
    try {
      return hex(readFileSync(join(repoDir, '.git', ref), 'utf8').trim());
    } catch {
      const line = readFileSync(join(repoDir, '.git', 'packed-refs'), 'utf8').split('\n').find((l) => l.trim().endsWith(` ${ref}`));
      return line ? hex(line.trim().split(' ')[0]) : null;
    }
  } catch {
    return null;
  }
}

// 다음 한국 시간 HH:MM(분)까지 남은 ms (지났으면 내일)
export function msUntilKst(minute, nowMs = Date.now()) {
  const nowMin = kstMinutes(nowMs);
  const sec = new Date(nowMs).getUTCSeconds() * 1000 + new Date(nowMs).getUTCMilliseconds();
  let diff = (minute - nowMin) * 60_000 - sec;
  if (diff <= 0) diff += 24 * 60 * 60_000;
  return diff;
}

// 다음 정각 + N분 (매시간, 지금이 그 분이면 다음 시간)까지 남은 ms
export function msUntilMinuteOfHour(minuteOfHour, nowMs = Date.now()) {
  const H = 3600_000;
  const target = Math.floor(nowMs / H) * H + minuteOfHour * 60_000;
  return target > nowMs ? target - nowMs : target + H - nowMs;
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

// 코인 과거 시험을 지금 돌려야 하나.
//   summaryAt: 결과 파일(coin_summary.json)을 마지막으로 쓴 시각 (없으면 0)
//   lastTryAt: 마지막으로 자동 실행을 시도한 시각 (성공·실패 모두, 노트북 state 파일)
// 결과가 없거나 20시간보다 오래됐고, 6시간 안에 시도한 적이 없으면 돌린다.
export function coinBacktestDue({ summaryAt = 0, lastTryAt = 0, nowMs = Date.now() }) {
  const H = 3600_000;
  if (summaryAt && nowMs - summaryAt < COIN_BT_MAX_AGE_H * H) return false;
  return !(lastTryAt && nowMs - lastTryAt < COIN_BT_RETRY_H * H);
}

// 자식 프로세스 출력 → 상태에 남길 짧은 한 줄 (마지막 의미 있는 줄, 300자)
export function lastLine(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return (lines.at(-1) || '').slice(0, 300);
}
