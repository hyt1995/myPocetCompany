// 노트북 mpc-improve 의 일정 판단 (순수 함수 → improve/test 에서 테스트). Firebase 를 가져오지 않는다.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_AT_MIN, kstMinutes } from '../../protocol.mjs';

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

// ---------------------------------------------------------------- 노트북이 잠들었다 깨도 예약이 제때 (2026-12-28 저녁)
// Node 타이머(setTimeout)는 리눅스에서 '켜져 있던 시간'만 센다 (절전 중에는 시계가 멈춤). 그래서 07:11 에 건 15:40 예약은
// 노트북이 낮에 10시간 잠들면 다음 날 01:40 에야 돈다. → 한 번에 최대 1분만 기다리고 벽시계(Date.now)로 다시 확인한다.
// 지난 예약은 깨어난 뒤 1분 안에 한 번 돈다 (여러 날 밀려도 한 번). 돌려주는 값의 cancel() 로 취소.
export function waitUntil(atMs, fn, { now = Date.now, set = setTimeout, clear = clearTimeout, chunkMs = 60_000 } = {}) {
  let handle = null;
  let done = false;
  const step = () => {
    if (done) return;
    const left = atMs - now();
    if (left <= 0) {
      done = true;
      fn();
      return;
    }
    handle = set(step, Math.min(left, chunkMs));
  };
  step();
  return { cancel: () => { done = true; if (handle != null) clear(handle); } };
}

// 잠든 시간 재기: 1분마다 벽시계를 보고, 앞 확인보다 GAP_MS 넘게 지났으면 그 사이 노트북이 잠들었거나(프로그램은 살아 있음)
// 꺼져 있었던 것(켤 때 파일의 마지막 깨어 있던 시각과 비교). 기록은 노트북 파일에만 (Firestore 안 씀), 디지스트에 지난 3일만 싣는다.
export const AWAKE_GAP_MS = 3 * 60_000;
export const AWAKE_KEEP_MS = 3 * 86400_000;
export function noteAwake(state, nowMs, kind = 'sleep') {
  const prev = Number(state?.awakeAt) || 0;
  let gaps = Array.isArray(state?.gaps) ? state.gaps.filter((g) => g && g.to >= nowMs - AWAKE_KEEP_MS) : [];
  let gap = null;
  if (prev && nowMs - prev > AWAKE_GAP_MS) {
    gap = { from: prev, to: nowMs, kind }; // kind: 'sleep' = 프로그램은 살아 있었는데 시계가 건너뜀, 'off' = 켤 때 발견 (꺼짐·재부팅·프로그램 멈춤)
    gaps = [...gaps, gap].slice(-30);
  }
  return { state: { awakeAt: nowMs, gaps }, gap };
}

const KST_MS = 9 * 3600_000;
const OPEN_MIN = 9 * 60;
const CLOSE_MIN = 15 * 60 + 30;
const weekday = (day) => { const w = new Date(`${day}T00:00:00Z`).getUTCDay(); return w !== 0 && w !== 6; };
const kstAt = (day, min) => Date.parse(`${day}T00:00:00Z`) - KST_MS + min * 60_000;

// 잠든 시간과 겹친 평일 장 시간(09:00~15:30) 날짜들 (공휴일은 모름 → '평일'이라고만 쓴다)
export function marketOverlapDays(gap) {
  const out = [];
  if (!gap || !(gap.to > gap.from)) return out;
  for (let t = gap.from - 86400_000; t <= gap.to + 86400_000; t += 86400_000) {
    const day = new Date(t + KST_MS).toISOString().slice(0, 10);
    if (out.includes(day) || !weekday(day)) continue;
    if (gap.from < kstAt(day, CLOSE_MIN) && gap.to > kstAt(day, OPEN_MIN)) out.push(day);
  }
  return out;
}

// 지금 기준 '마지막 평일 장' 날짜: 오늘이 평일이고 09:30 이 지났으면 오늘, 아니면 그 전 평일 (공휴일은 모름)
export function expectedMarketDay(nowMs) {
  for (let back = 0; back < 10; back += 1) {
    const day = new Date(nowMs + KST_MS - back * 86400_000).toISOString().slice(0, 10);
    if (!weekday(day)) continue;
    if (back === 0 && nowMs < kstAt(day, OPEN_MIN + 30)) continue;
    return day;
  }
  return null;
}
