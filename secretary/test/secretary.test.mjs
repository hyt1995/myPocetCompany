// 실행: npm run test:secretary   (외부 의존 없음)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  boardPostFor,
  calendarLines,
  clean,
  cleanScheduleInput,
  commandStatus,
  dateLabel,
  isDate,
  kstDate,
  kstTime,
  newCommandId,
  pairLegacyMessages,
  sortSchedule,
  totalCost,
  weekday,
  weekRange,
} from '../fields.js';
import {
  buildSystemPrompt,
  DEFAULT_PROMPT,
  historyMessages,
  scheduleFromTool,
  SECRETARY_TOOLS,
  WORK_RULES,
} from '../prompts.js';

// 2026-12-10 12:30 한국 시간 = 03:30 UTC
const NOON_KST = Date.UTC(2026, 11, 10, 3, 30);

test('한국 날짜·시각: UTC 15시는 한국 다음 날 0시', () => {
  assert.equal(kstDate(NOON_KST), '2026-12-10');
  assert.equal(kstTime(NOON_KST), '12:30');
  assert.equal(kstDate(Date.UTC(2026, 11, 10, 15, 0)), '2026-12-11');
});

test('날짜 계산: 달·해 넘김, 요일, 이번 주(월~일)', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(weekday('2026-12-10'), '목');
  assert.deepEqual(weekRange('2026-12-10'), { from: '2026-12-07', to: '2026-12-13' });
  assert.deepEqual(weekRange('2026-12-13'), { from: '2026-12-07', to: '2026-12-13' }); // 일요일
  assert.deepEqual(weekRange('2026-12-14'), { from: '2026-12-14', to: '2026-12-20' }); // 월요일
});

test('달력: 오늘·내일·이번 주·다음 주 표시를 프로그램이 붙인다', () => {
  const lines = calendarLines('2026-12-10', 14);
  assert.equal(lines[0], '2026-12-10(목) 오늘');
  assert.equal(lines[1], '2026-12-11(금) 내일');
  assert.equal(lines[3], '2026-12-13(일) 이번 주');
  assert.equal(lines[4], '2026-12-14(월) 다음 주');
  assert.equal(lines[11], '2026-12-21(월)');
  assert.equal(dateLabel('2026-12-11', '2026-12-10'), '내일 12-11(금)');
});

test('날짜 검사: 없는 날짜는 거부', () => {
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2028-02-29'), true);
  assert.equal(isDate('2026-1-5'), false);
  assert.equal(isDate(null), false);
});

test('일정 값 검사: 엄격 (잘못된 날짜·시각·순서는 저장 안 함)', () => {
  assert.deepEqual(cleanScheduleInput({ title: ' 치과 ', date: '2026-12-15', time: '15:00' }), {
    title: '치과',
    date: '2026-12-15',
    time: '15:00',
    endTime: null,
    memo: '',
    done: false,
  });
  assert.throws(() => cleanScheduleInput({ title: '', date: '2026-12-15' }), /제목/);
  assert.throws(() => cleanScheduleInput({ title: 'a', date: '2026-13-01' }), /날짜/);
  assert.throws(() => cleanScheduleInput({ title: 'a', date: '2026-12-15', time: '3pm' }), /시각/);
  assert.throws(() => cleanScheduleInput({ title: 'a', date: '2026-12-15', time: '15:00', endTime: '14:00' }), /끝나는/);
});

test('일정 수정: 넘어온 항목만, 빈 시각은 지우기', () => {
  assert.deepEqual(cleanScheduleInput({ done: true }, { partial: true }), { done: true });
  assert.deepEqual(cleanScheduleInput({ time: '' }, { partial: true }), { time: null });
  assert.throws(() => cleanScheduleInput({}, { partial: true }), /바꿀 내용/);
});

test('일정 정렬: 날짜 → 시각(없으면 뒤) 순', () => {
  const sorted = sortSchedule([
    { id: 'c', date: '2026-12-11', time: null },
    { id: 'b', date: '2026-12-11', time: '09:00' },
    { id: 'a', date: '2026-12-10', time: '18:00' },
  ]);
  assert.deepEqual(sorted.map((s) => s.id), ['a', 'b', 'c']);
});

test('AI 도구 입력 → 일정 저장 형식 (end_time → endTime)', () => {
  assert.deepEqual(scheduleFromTool({ title: '회식', date: '2026-12-11', time: '19:00', end_time: '21:00' }), {
    title: '회식',
    date: '2026-12-11',
    time: '19:00',
    endTime: '21:00',
  });
  assert.deepEqual(scheduleFromTool({ id: 'x', done: true }, { partial: true }), { done: true });
});

test('명령 id 는 게시판 글 id 규칙(소문자·숫자)에 맞는다', () => {
  const id = newCommandId(NOON_KST, () => 0.5);
  assert.match(`secretary-${id}`, /^[a-z0-9][a-z0-9_-]{2,120}$/);
  assert.notEqual(newCommandId(NOON_KST, () => 0.1), newCommandId(NOON_KST, () => 0.2));
});

test('Firestore 에 넣기 전에 undefined 를 뺀다', () => {
  assert.deepEqual(clean({ a: 1, b: undefined, c: [{ d: undefined, e: 2 }], f: null }), { a: 1, c: [{ e: 2 }], f: null });
});

test('명령 상태: 전부 성공=완료, 일부 실패=일부 실패, 전부 실패·오류=실패', () => {
  assert.equal(commandStatus([]), 'done');
  assert.equal(commandStatus([{ status: 'done' }, { status: 'failed' }]), 'partial');
  assert.equal(commandStatus([{ status: 'failed' }]), 'failed');
  assert.equal(commandStatus([], { error: 'x' }), 'failed');
  assert.equal(totalCost([0.001, null, 0.002, undefined, NaN]), 0.003);
});

test('예전 비서 대화를 명령 기록으로 묶는다 (답 없는 질문도 남긴다)', () => {
  const pairs = pairLegacyMessages([
    { id: 'a', role: 'assistant', content: '혼자 남은 답', at: 1 },
    { id: 'u1', role: 'user', content: '질문1', at: 2 },
    { id: 'r1', role: 'assistant', content: '답1', at: 3 },
    { id: 'u2', role: 'user', content: '질문2', at: 4 },
    { id: 'u3', role: 'user', content: '질문3', at: 5 },
    { id: 'r3', role: 'assistant', content: '답3', at: 6 },
  ]);
  assert.deepEqual(
    pairs.map((p) => [p.legacyId, p.text, p.reply]),
    [
      ['u1', '질문1', '답1'],
      ['u2', '질문2', ''],
      ['u3', '질문3', '답3'],
    ],
  );
});

test('게시판 글: 부서에 전달한 명령만 올린다', () => {
  const base = { id: 'cabc123', text: '투자부에 전략 점검시켜', at: NOON_KST, status: 'done', reply: '전달했어요.' };
  assert.equal(boardPostFor({ ...base, actions: [{ type: 'schedule', op: 'add', status: 'done' }] }), null);

  const post = boardPostFor({
    ...base,
    actions: [
      {
        type: 'relay',
        departmentName: '투자운영사업부',
        memberName: '투자 분석가',
        instruction: '오늘 전략 점검',
        status: 'done',
        reply: '결론: 유지',
        link: '/dept/investment/investment-analyst-1',
        sources: [{ url: 'https://example.com', title: '예시' }],
      },
    ],
  });
  assert.equal(post.id, 'secretary-cabc123');
  assert.equal(post.kind, 'note');
  assert.match(post.title, /^비서 명령: /);
  assert.match(post.summary, /투자운영사업부 전달 · 완료/);
  assert.match(post.body, /결론: 유지/);
  assert.match(post.body, /2026-12-10 12:30/);
  assert.equal(post.sources.length, 1);
});

const DIRECTORY = [
  { id: 'investment', name: '투자운영사업부', members: [{ id: 'investment-analyst-1', name: '투자 분석가', title: '', role: '전략' }] },
  { id: 'marketing', name: '마케팅사업부', members: [{ id: 'mkt-analyst', name: '데이터 분석가', title: '팀원1', role: '' }] },
];

test('비서 도구: 부서·직원 id 는 연결된 목록 안에서만 고를 수 있다', () => {
  const tools = SECRETARY_TOOLS(DIRECTORY);
  const send = tools.find((t) => t.name === 'send_to_department');
  assert.deepEqual(send.input_schema.properties.department.enum, ['investment', 'marketing']);
  assert.deepEqual(send.input_schema.properties.member_id.enum, ['investment-analyst-1', 'mkt-analyst']);
  // 연결된 부서가 없으면 전달 도구를 뺀다 (빈 enum 은 API 오류)
  assert.equal(SECRETARY_TOOLS([]).some((t) => t.name === 'send_to_department'), false);
  assert.deepEqual(SECRETARY_TOOLS([]).map((t) => t.name), ['add_schedule', 'update_schedule', 'delete_schedule']);
});

test('비서 지침: 성격 + 규칙 + 오늘·달력·부서·일정', () => {
  const system = buildSystemPrompt({
    persona: '',
    directory: DIRECTORY,
    schedule: [{ id: 's1', title: '치과', date: '2026-12-15', time: '15:00', memo: '' }],
    now: NOON_KST,
  });
  assert.ok(system.startsWith(DEFAULT_PROMPT));
  assert.ok(system.includes(WORK_RULES));
  assert.match(system, /\[지금\] 2026-12-10\(목\) 12:30/);
  assert.match(system, /2026-12-15\(화\) 다음 주/);
  assert.match(system, /investment \(투자운영사업부\): investment-analyst-1 = 투자 분석가\(전략\)/);
  assert.match(system, /mkt-analyst = 팀원1 데이터 분석가/);
  assert.match(system, /id s1 · 2026-12-15\(화\) 15:00 치과/);
});

test('지난 명령은 user/assistant 쌍으로, 긴 답은 줄인다', () => {
  const msgs = historyMessages(
    [
      { text: 'a', reply: 'x'.repeat(10) },
      { text: 'b', reply: '' }, // 답 없는 것은 뺀다
    ],
    5,
  );
  assert.deepEqual(msgs, [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'xxxxx…' },
  ]);
});
