// 비서 모듈의 순수 로직 (DB·외부 의존 없음 → secretary/test 에서 테스트).
// 컬렉션 이름, 한국 날짜 계산, 일정 값 검사, 명령 기록 모양, 게시판 글 만들기.

// 비서 전용 Firestore 컬렉션. 전부 'mpc_sec_' 로 시작한다. 공용 COL 에 넣지 않는다.
export const SEC_COL = {
  settings: 'mpc_sec_settings', // 문서 'main': 비서 지침·모델, 예전 비서(secretary-1) 이전 기록
  commands: 'mpc_sec_commands', // 사장님 명령 1개 = 문서 1개 (명령·비서 답·부서 전달 결과)
  schedule: 'mpc_sec_schedule', // 일정 1개 = 문서 1개 (date YYYY-MM-DD, time HH:MM)
};
export const SETTINGS_DOC = 'main';

export const MAX_COMMAND_CHARS = 2000;
export const MAX_RELAYS_PER_COMMAND = 3;
export const MAX_SCHEDULE_OPS_PER_COMMAND = 10;

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

// ---- 한국 날짜 ----

export function kstDate(ms = Date.now()) {
  return new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
}

export function kstTime(ms = Date.now()) {
  return new Date(ms + 9 * 3600_000).toISOString().slice(11, 16);
}

export function isDate(value) {
  const m = typeof value === 'string' && value.match(DATE_RE);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function isTime(value) {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function weekday(date) {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

// 이번 주 (월~일)
export function weekRange(date) {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = 일
  const monday = addDays(date, dow === 0 ? -6 : 1 - dow);
  return { from: monday, to: addDays(monday, 6) };
}

// AI 에게 주는 달력: "2026-12-10(목) 오늘" 처럼 날짜를 프로그램이 계산해 준다 (AI 가 요일 계산을 틀리지 않게).
export function calendarLines(today, days = 21) {
  const thisWeek = weekRange(today);
  const lines = [];
  for (let i = 0; i < days; i += 1) {
    const date = addDays(today, i);
    let tag = '';
    if (i === 0) tag = ' 오늘';
    else if (i === 1) tag = ' 내일';
    else if (i === 2) tag = ' 모레';
    else if (date <= thisWeek.to) tag = ' 이번 주';
    else if (date <= addDays(thisWeek.to, 7)) tag = ' 다음 주';
    lines.push(`${date}(${weekday(date)})${tag}`);
  }
  return lines;
}

export function dateLabel(date, today) {
  if (date === today) return `오늘 ${date.slice(5)}(${weekday(date)})`;
  if (date === addDays(today, 1)) return `내일 ${date.slice(5)}(${weekday(date)})`;
  if (date === addDays(today, -1)) return `어제 ${date.slice(5)}(${weekday(date)})`;
  return `${date.slice(5)}(${weekday(date)})`;
}

// ---- 일정 ----

// 엄격: 날짜·시각 형식이 틀리면 저장하지 않는다. partial 이면 넘어온 항목만 검사(수정용).
export function cleanScheduleInput(input = {}, { partial = false } = {}) {
  const out = {};
  const has = (k) => input[k] !== undefined;

  if (!partial || has('title')) {
    const title = String(input.title ?? '').trim().slice(0, 80);
    if (!title) throw new Error('일정 제목이 비어 있어요.');
    out.title = title;
  }
  if (!partial || has('date')) {
    if (!isDate(input.date)) throw new Error(`날짜 형식이 잘못됐어요 (YYYY-MM-DD): ${input.date}`);
    out.date = input.date;
  }
  for (const key of ['time', 'endTime']) {
    if (!partial || has(key)) {
      const v = input[key];
      if (v === null || v === undefined || v === '') out[key] = null;
      else if (isTime(v)) out[key] = v;
      else throw new Error(`시각 형식이 잘못됐어요 (HH:MM): ${v}`);
    }
  }
  if (out.time && out.endTime && out.endTime <= out.time) throw new Error('끝나는 시각이 시작 시각보다 빨라요.');
  if (!partial || has('memo')) out.memo = String(input.memo ?? '').trim().slice(0, 500);
  if (has('done')) out.done = Boolean(input.done);
  else if (!partial) out.done = false;
  if (partial && Object.keys(out).length === 0) throw new Error('바꿀 내용이 없어요.');
  return out;
}

export function sortSchedule(items) {
  return [...items].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.time || '99:99').localeCompare(b.time || '99:99') || (a.createdAt || 0) - (b.createdAt || 0),
  );
}

export function scheduleLine(item) {
  const time = item.time ? `${item.time}${item.endTime ? `~${item.endTime}` : ''}` : '시각 없음';
  return `${item.date}(${weekday(item.date)}) ${time} ${item.title}${item.memo ? ` (${item.memo})` : ''}${item.done ? ' [완료]' : ''}`;
}

// ---- 명령 기록 ----

// 명령 id: 소문자·숫자만 (게시판 글 id 규칙과 맞춘다)
export function newCommandId(now = Date.now(), rand = Math.random) {
  const tail = Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0');
  return `c${now.toString(36)}${tail}`;
}

// Firestore 는 undefined 를 저장하지 못한다 → null 로 바꾸거나 뺀다.
export function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = clean(v);
    return out;
  }
  return value === undefined ? null : value;
}

// 명령 전체 상태: 하나라도 실패하면 '일부 실패', 전부 실패면 '실패'
export function commandStatus(actions = [], { error } = {}) {
  if (error) return 'failed';
  const failed = actions.filter((a) => a.status === 'failed').length;
  if (failed === 0) return 'done';
  return failed === actions.length ? 'failed' : 'partial';
}

export const STATUS_LABELS = { running: '진행 중', done: '완료', partial: '일부 실패', failed: '실패' };

export function totalCost(parts) {
  return parts.reduce((sum, c) => sum + (typeof c === 'number' && Number.isFinite(c) ? c : 0), 0);
}

// 예전 비서 대화(사장님 → 비서 순서의 메시지들)를 명령 기록으로 묶는다.
export function pairLegacyMessages(messages = []) {
  const pairs = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const next = messages[i + 1];
    const reply = next && next.role === 'assistant' ? next : null;
    pairs.push({
      legacyId: m.id,
      text: String(m.content || ''),
      reply: reply ? String(reply.content || '') : '',
      at: m.at || 0,
    });
    if (reply) i += 1;
  }
  return pairs;
}

// 명령 결과를 회사 게시판 글로 만든다. 부서에 전달한 명령만 올린다 (일정·잡담은 올리지 않는다).
export function boardPostFor(command) {
  const relays = (command.actions || []).filter((a) => a.type === 'relay');
  if (!relays.length) return null;
  const names = [...new Set(relays.map((a) => a.departmentName))].join(', ');
  const short = command.text.length > 40 ? `${command.text.slice(0, 40)}…` : command.text;
  const body = [
    `**사장님 명령** (${kstDate(command.at)} ${kstTime(command.at)})`,
    '',
    command.text,
    '',
    command.reply ? `**비서:** ${command.reply.split('\n')[0]}` : '',
    ...relays.flatMap((a) => [
      '',
      `## ${a.departmentName} · ${a.memberName} — ${a.status === 'done' ? '완료' : '실패'}`,
      '',
      `**전달한 지시:** ${a.instruction}`,
      '',
      a.status === 'done' ? a.reply : `실패: ${a.error}`,
      a.link ? `\n(직원 화면: ${a.link})` : '',
    ]),
  ]
    .filter((line) => line !== null)
    .join('\n');
  return {
    id: `secretary-${command.id}`,
    kind: 'note',
    title: `비서 명령: ${short}`,
    summary: `${names} 전달 · ${STATUS_LABELS[command.status] || command.status}`,
    body,
    sources: relays.flatMap((a) => a.sources || []),
    author: { department: '비서', team: '', name: '비서' },
    link: '/dept/secretary',
  };
}
