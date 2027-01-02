import assert from 'node:assert/strict';
import test from 'node:test';
import { DAILYBT_RETRY_MS, DAILYBT_STEPS, dailyJobDue, errorLine, inTickWindow, tailLines, tickWindow } from '../daywork.mjs';
import { ROSTER_RETIRE, rosterRetirements } from '../protocol.mjs';

// 한국 시간 → ms
const at = (date, hhmm) => Date.parse(`${date}T${hhmm}:00+09:00`);

test('판단 시간: 보통 날 09:05~15:15, 장 운영 정보가 없으면 같은 기본값', () => {
  assert.deepEqual(tickWindow({ startMin: 540, endMin: 930 }), { from: 545, to: 915 });
  assert.deepEqual(tickWindow(null), { from: 545, to: 915 });
  assert.deepEqual(tickWindow({ open: true }), { from: 545, to: 915 });
});

test('판단 시간: 10시 개장일(새해 첫 거래일·수능)은 10:05 부터, 끝이 늦으면 끝도 늦게', () => {
  const s = { startMin: 600, endMin: 930 };
  assert.equal(inTickWindow(9 * 60 + 5, s), false); // 09:05 에 어제 종가로 사던 문제
  assert.equal(inTickWindow(9 * 60 + 55, s), false);
  assert.equal(inTickWindow(10 * 60 + 5, s), true);
  assert.equal(inTickWindow(15 * 60 + 15, s), true);
  assert.deepEqual(tickWindow({ startMin: 600, endMin: 990 }), { from: 605, to: 975 }); // 수능날 16:30 마감
  assert.deepEqual(tickWindow({ startMin: 600, endMin: 500 }), { from: 605, to: 915 }); // 이상한 값이면 기본 끝
});

test('하루봉 시험 자동 실행: 평일 16:30 뒤 하루 한 번, 실패하면 3시간 뒤', () => {
  const d = '2027-01-04'; // 월요일
  assert.equal(dailyJobDue({ nowMs: at(d, '16:29') }), false);
  assert.equal(dailyJobDue({ nowMs: at(d, '16:30') }), true);
  assert.equal(dailyJobDue({ nowMs: at(d, '23:01') }), false);
  assert.equal(dailyJobDue({ nowMs: at(d, '17:00'), last: { date: d } }), false); // 오늘 이미 성공
  assert.equal(dailyJobDue({ nowMs: at(d, '17:00'), last: { date: '2026-12-30' } }), true);
  const tryAt = at(d, '16:31');
  assert.equal(dailyJobDue({ nowMs: at(d, '18:00'), last: { tryAt } }), false);
  assert.equal(dailyJobDue({ nowMs: tryAt + DAILYBT_RETRY_MS, last: { tryAt } }), true);
  assert.equal(dailyJobDue({ nowMs: at(d, '17:00'), running: true }), false);
  const ok = { date: '2026-12-30' }; // 한 번 성공한 뒤
  assert.equal(dailyJobDue({ nowMs: at(d, '17:00'), open: false, last: ok }), false); // 휴장일
  assert.equal(dailyJobDue({ nowMs: at('2027-01-02', '17:00'), last: ok }), false); // 토요일
  assert.equal(dailyJobDue({ nowMs: at('2027-01-03', '17:00'), last: ok }), false); // 일요일
});

test('하루봉 시험 자동 실행: 한 번도 성공 못 했으면 주말·공휴일에도 09:00~23:00 (첫 결과를 장 운영일 전에)', () => {
  assert.equal(dailyJobDue({ nowMs: at('2027-01-01', '08:59'), open: false }), false);
  assert.equal(dailyJobDue({ nowMs: at('2027-01-01', '09:00'), open: false }), true); // 신정
  assert.equal(dailyJobDue({ nowMs: at('2027-01-02', '13:00') }), true); // 토요일
  assert.equal(dailyJobDue({ nowMs: at('2027-01-03', '23:01') }), false);
  const tryAt = at('2027-01-02', '13:00');
  assert.equal(dailyJobDue({ nowMs: at('2027-01-02', '15:00'), last: { tryAt } }), false); // 실패 뒤 3시간
  assert.equal(dailyJobDue({ nowMs: tryAt + DAILYBT_RETRY_MS, last: { tryAt } }), true);
  assert.equal(dailyJobDue({ nowMs: at('2027-01-04', '10:00') }), false); // 장 운영일 장중엔 안 돎 (토스 호출 겹침)
});

test('하루봉 시험 자동 실행: 일봉 받기 → 공시 이력 → 과거 시험 순서, 주문 명령 없음', () => {
  assert.deepEqual(DAILYBT_STEPS.map((s) => s.args.join(' ')), ['-m stocklab marketdaily', '-m stocklab marketevents', '-m stocklab dailybt']);
  assert.deepEqual(DAILYBT_STEPS.filter((s) => s.optional).map((s) => s.name), ['marketevents']); // 공시 이력 실패는 과거 시험을 막지 않음
  for (const s of DAILYBT_STEPS) assert.ok(s.timeoutMs > 0 && s.timeoutMs <= 3 * 3600_000);
});

test('자식 출력 꼬리: 마지막 줄만, 키처럼 긴 글자는 가림', () => {
  const out = tailLines('a\n\nb\nc\ntoken=abcdefghijklmnopqrstuvwxyz0123456789ABCD 끝\n', 2);
  assert.deepEqual(out, ['c', 'token=… 끝']);
});

test('퇴사: 켜져 있고 퇴사 기록 없는 직원만 한 번 끄고, 규칙표는 그대로', () => {
  const now = 1_800_000_000_000;
  const members = [
    { id: 'stk-ai-watch', active: true, rules: { x: 1 } },
    { id: 'stk-early-trend', active: true, retiredAt: 1 }, // 이미 퇴사 → 사장님이 다시 켠 것으로 보고 건드리지 않음
    { id: 'stk-news-flash-strong', active: false }, // 이미 꺼짐
    { id: 'stk-theme-leader', active: true },
  ];
  const out = rosterRetirements(members, now);
  assert.deepEqual(out.map((r) => r.id), ['stk-ai-watch']);
  assert.equal(out[0].patch.active, false);
  assert.equal(out[0].patch.retiredAt, now);
  assert.ok(out[0].patch.retireReason.length > 10);
  assert.equal('rules' in out[0].patch, false);
  assert.equal(rosterRetirements([{ id: 'stk-theme-leader', active: true }]).length, 0);
});

test('퇴사 목록: id 겹침 없음, 이유·날짜 있음, 판정 전 원본(대조군·테마 대장주)은 없음', () => {
  const ids = ROSTER_RETIRE.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of ROSTER_RETIRE) assert.ok(r.reason && /^\d{4}-\d\d-\d\d$/.test(r.at));
  assert.equal(ids.includes('stk-theme-leader'), false);
});

test('자식 출력 오류 한 줄: stocklab 의 "오류:" 줄을 traceback 보다 먼저', () => {
  const out = '시작\n오류: 토스증권에 연결하지 못했어요: Forbidden\nTraceback (most recent call last):\n  File "x.py", line 1\nstocklab.sources.toss.TossError: 토스증권에 연결하지 못했어요\n';
  assert.equal(errorLine(out), '오류: 토스증권에 연결하지 못했어요: Forbidden');
  assert.equal(errorLine('a\nValueError: bad\n'), 'ValueError: bad');
  assert.equal(errorLine('ok\n'), null);
});
