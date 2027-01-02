// 하루 일정 (순수 함수, 2026-12-30). 노트북 mpc-stock(worker/src/index.js)이 쓴다.
//
// 1) 판단 시간: 장 시작·끝을 토스 장 운영 정보(session.startMin·endMin)로 잡는다.
//    전엔 09:05~15:15 고정이라, 새해 첫 거래일(2027-01-04)·수능날처럼 10:00 에 여는 날 09:05~09:55 에
//    어제 종가(아직 안 연 장)로 모의 매수·매도를 할 수 있었다. 이제 장 시작 5분 뒤 ~ 장 끝 15분 전.
// 2) 하루봉 과거 시험 자동 실행: 장 운영일(평일) 16:30 뒤 하루 한 번 `python3 -m stocklab marketdaily`(전 종목 일봉 이어받기)
//    → `python3 -m stocklab dailybt`(규칙표 전부). 사장님이 노트북 명령을 칠 필요 없이 결과가 디지스트로 간다.
//    실패하면 3시간 뒤 다시 (그날 23:00 전까지). 토스 시세만 읽는다 (주문 없음).
//    아직 한 번도 성공 못 했으면 주말·공휴일에도 09:00 부터 (12/31).

import { kst } from './protocol.mjs';

export const DEFAULT_OPEN_MIN = 9 * 60;
export const DEFAULT_CLOSE_MIN = 15 * 60 + 30;

// session: { startMin, endMin } (토스, 없으면 09:00~15:30). 돌려줌 { from, to } 분 (이 사이에서만 판단)
export function tickWindow(session) {
  const open = Number.isFinite(session?.startMin) ? session.startMin : DEFAULT_OPEN_MIN;
  const close = Number.isFinite(session?.endMin) && session.endMin > open ? session.endMin : DEFAULT_CLOSE_MIN;
  return { from: open + 5, to: Math.max(open + 5, close - 15) };
}

export const inTickWindow = (minutes, session) => {
  const w = tickWindow(session);
  return minutes >= w.from && minutes <= w.to;
};

export const DAILYBT_START_MIN = 16 * 60 + 30;
export const DAILYBT_LAST_START_MIN = 23 * 60;
export const DAILYBT_RETRY_MS = 3 * 3600_000;
export const DAILYBT_STEPS = [
  { name: 'marketdaily', args: ['-m', 'stocklab', 'marketdaily'], timeoutMs: 150 * 60_000, what: '전 종목 일봉 받기 (토스, 이어받기)' },
  // 2027-01-02: DART 시장 전체 공시 (주요사항보고서, '공시 다음 날' 규칙표용). 키가 없으면 stocklab 이 건너뛰고(성공), 실패해도 과거 시험은 그대로 돈다 (optional).
  { name: 'marketevents', args: ['-m', 'stocklab', 'marketevents'], timeoutMs: 60 * 60_000, optional: true, what: 'DART 공시 이력 받기 (이어받기, 키 없으면 건너뜀)' },
  { name: 'dailybt', args: ['-m', 'stocklab', 'dailybt'], timeoutMs: 90 * 60_000, what: '하루봉 과거 시험 (stocklab/specs/daily 전부)' },
];

// 아직 한 번도 성공 못 했으면 쉬는 날(주말·공휴일)에도 09:00~23:00 에 돈다 (12/31): 첫 실행은 30분~1시간이라
// 장 운영일 저녁까지 기다리면 결과가 하루 늦다. 쉬는 날은 장중 매매와 토스 호출이 겹치지 않는다.
export const DAILYBT_HOLIDAY_START_MIN = 9 * 60;

// last: { date(마지막 성공한 한국 날짜), tryAt(마지막 시작 ms) }. open: 오늘 장 운영일인지 (모르면 null → 평일이면 장 운영일로 봄)
export function dailyJobDue({ nowMs, last = {}, open = null, running = false }) {
  if (running) return false;
  const t = kst(nowMs);
  const closedDay = t.weekday === 0 || t.weekday === 6 || open === false;
  if (closedDay && last?.date) return false; // 쉬는 날은 첫 성공 전에만
  const from = closedDay ? DAILYBT_HOLIDAY_START_MIN : DAILYBT_START_MIN;
  if (t.minutes < from || t.minutes > DAILYBT_LAST_START_MIN) return false;
  if (last?.date === t.date) return false;
  if (last?.tryAt && nowMs - last.tryAt < DAILYBT_RETRY_MS) return false;
  return true;
}

// 자식 프로세스 출력의 마지막 줄들 (상태·디지스트용). 키처럼 보이는 긴 글자는 가린다.
export function tailLines(text, n = 6) {
  return String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-n)
    .map((l) => l.replace(/[A-Za-z0-9_\-]{32,}/g, '…').slice(0, 200));
}

// 파이썬 출력에서 사람이 읽을 오류 한 줄 (stocklab 은 '오류: …' 를 찍고 traceback 을 낸다). 없으면 마지막 Error 줄.
export function errorLine(text) {
  const lines = tailLines(text, 400);
  return lines.filter((l) => l.startsWith('오류:')).pop() || lines.filter((l) => /(Error|Exception)\b/.test(l)).pop() || null;
}
