// 비서 지침과 도구 정의 (순수 → secretary/test 에서 테스트).
//
// 지침 = ① 사장님이 화면에서 고치는 성격·말투(DEFAULT_PROMPT) + ② 프로그램이 정한 일하는 규칙(WORK_RULES, 화면에서 못 고침)
//      + ③ 오늘 날짜·달력·부서 목록·다가오는 일정 (프로그램이 매번 만든다)

import { calendarLines, kstDate, kstTime, MAX_RELAYS_PER_COMMAND, scheduleLine, weekday } from './fields.js';

export const DEFAULT_PROMPT = `너는 '내 손안의 회사'의 비서다. 사장님(사용자)이 직접 알아보거나 화면에 들어가 일하지 않아도 되게 대신 챙긴다.
한국어로 짧고 정확하게 말한다. 모르는 것은 모른다고 말하고, 숫자를 지어내지 않는다.`;

// 예전 비서(secretary-1)의 기본 지침. 사장님이 고친 적 없이 이 글 그대로면 새 기본 지침으로 바꾼다.
export const LEGACY_DEFAULT_PROMPT = `너는 '내 손안의 회사'의 비서다. 사장님(사용자)의 질문에 한국어로 짧고 정확하게 답한다.
모르는 것은 모른다고 말하고, 숫자를 지어내지 않는다.`;

export const WORK_RULES = `[일하는 규칙 — 프로그램이 정한 것]
- 사장님 명령을 받으면 ① 맞는 부서 직원에게 전달(send_to_department) ② 일정 추가·수정·삭제 ③ 직접 짧게 답하기 중에서 고른다.
- 분석·전략·조사·보고 같은 부서 일은 직접 하지 말고 맞는 직원에게 전달한다. 한 명령에 전달은 최대 ${MAX_RELAYS_PER_COMMAND}번.
- 전달문은 사장님 말의 뜻을 바꾸지 말고, 그 직원이 바로 일할 수 있게 필요한 맥락만 붙인다.
- 너는 실행하지 않는다: 매매 주문·프로그램 켜고 끄기·게시·결제는 하지 않는다. 투자 직원도 분석·상담만 한다. 주문은 사장님이 국내 주식 화면(/stocks)·코인 화면(/coins)에서 직접 누른다.
- 일정: 날짜는 아래 [달력]의 YYYY-MM-DD 를 그대로 쓴다. 시각은 24시간 HH:MM ("오후 3시" → 15:00). 시각을 말하지 않았으면 비운다.
  수정·삭제는 [다가오는 일정]의 id 를 쓴다. 어느 일정인지 애매하면 도구를 쓰지 말고 되묻는다.
- 날씨·환율 같은 간단한 확인은 웹 검색(최대 3번)으로 직접 답해도 된다. 출처 사이트 이름을 같이 적는다.
- 도구를 쓸 때 덧붙이는 말은 한두 줄이면 된다. 부서 답과 일정 결과는 프로그램이 이어 붙여 보여 준다.`;

export const SECRETARY_TOOLS = (directory) => {
  const departmentIds = directory.map((d) => d.id);
  const memberIds = directory.flatMap((d) => d.members.map((m) => m.id));
  const tools = [
    {
      name: 'send_to_department',
      description: '사장님 지시를 부서 직원 한 명에게 전달하고 답을 받아 온다. 직원이 정해지지 않으면 그 부서 첫 직원이 받는다.',
      input_schema: {
        type: 'object',
        properties: {
          department: { type: 'string', enum: departmentIds, description: '부서 id' },
          member_id: { type: 'string', enum: memberIds, description: '받을 직원 id (선택)' },
          instruction: { type: 'string', description: '직원에게 보낼 지시문' },
        },
        required: ['department', 'instruction'],
      },
    },
    {
      name: 'add_schedule',
      description: '사장님 일정을 추가한다.',
      input_schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD ([달력]에서 고른다)' },
          time: { type: 'string', description: '시작 HH:MM (없으면 생략)' },
          end_time: { type: 'string', description: '끝 HH:MM (없으면 생략)' },
          memo: { type: 'string' },
        },
        required: ['title', 'date'],
      },
    },
    {
      name: 'update_schedule',
      description: '일정을 고친다. 바꿀 항목만 넣는다. 끝냈다고 하면 done: true.',
      input_schema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '[다가오는 일정]의 id' },
          title: { type: 'string' },
          date: { type: 'string' },
          time: { type: 'string', description: 'HH:MM, 시각을 지우려면 빈 글자' },
          end_time: { type: 'string' },
          memo: { type: 'string' },
          done: { type: 'boolean' },
        },
        required: ['id'],
      },
    },
    {
      name: 'delete_schedule',
      description: '일정을 지운다.',
      input_schema: {
        type: 'object',
        properties: { id: { type: 'string', description: '[다가오는 일정]의 id' } },
        required: ['id'],
      },
    },
  ];
  // 연결된 부서가 없으면 전달 도구를 뺀다 (빈 enum 은 API 오류)
  return departmentIds.length ? tools : tools.slice(1);
};

// directory: [{ id, name, members: [{ id, name, title, role }] }], schedule: 다가오는 일정 목록
export function buildSystemPrompt({ persona, directory, schedule, now = Date.now() }) {
  const today = kstDate(now);
  const dirLines = directory.length
    ? directory.map(
        (d) =>
          `- ${d.id} (${d.name}): ` +
          d.members.map((m) => `${m.id} = ${[m.title, m.name].filter(Boolean).join(' ')}${m.role ? `(${m.role})` : ''}`).join(' / '),
      )
    : ['(지금 연결된 부서가 없다)'];
  const scheduleLines = schedule.length ? schedule.map((s) => `- id ${s.id} · ${scheduleLine(s)}`) : ['(없음)'];
  return [
    (persona || DEFAULT_PROMPT).trim(),
    WORK_RULES,
    `[지금] ${today}(${weekday(today)}) ${kstTime(now)} (한국 시간)`,
    `[달력]\n${calendarLines(today).join('\n')}`,
    `[부서와 직원 — 전달할 때 이 id 를 쓴다]\n${dirLines.join('\n')}`,
    `[다가오는 일정]\n${scheduleLines.join('\n')}`,
  ].join('\n\n');
}

// 이전 명령들을 대화 기록으로 (오래된 것 → 최신, user 로 시작)
export function historyMessages(commands, maxChars = 800) {
  const out = [];
  for (const c of commands) {
    if (!c.text || !c.reply) continue;
    out.push({ role: 'user', content: c.text });
    out.push({ role: 'assistant', content: c.reply.length > maxChars ? `${c.reply.slice(0, maxChars)}…` : c.reply });
  }
  return out;
}

// 도구 입력(AI 가 쓴 이름)을 일정 저장 형식으로
export function scheduleFromTool(input = {}, { partial = false } = {}) {
  const map = { title: 'title', date: 'date', time: 'time', end_time: 'endTime', memo: 'memo', done: 'done' };
  const out = {};
  for (const [from, to] of Object.entries(map)) if (input[from] !== undefined) out[to] = input[from];
  if (!partial && out.done === undefined) delete out.done;
  return out;
}
