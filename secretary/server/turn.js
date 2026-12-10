// 사장님 명령 1개 처리 = 비서 한 턴.
//
// 1) 명령 기록을 '진행 중'으로 먼저 저장 (중간에 실패해도 표에 남는다)
// 2) 비서(AI)가 지침 + 달력 + 부서 목록 + 다가오는 일정 + 최근 명령을 보고, 도구(전달·일정)를 고른다
// 3) 프로그램이 도구를 순서대로 실행: 부서 전달(최대 3번), 일정 추가·수정·삭제
// 4) 비서 답 = 비서가 쓴 한두 줄 + 프로그램이 붙인 결과. 비용 = 비서 + 부서 직원 합계
// 5) 부서에 전달한 명령이면 회사 게시판에도 올린다 (게시 실패는 명령 실패가 아니다)

import { callClaude, httpError, MODELS, publishPost, webSearchTool } from '../core/server';
import {
  boardPostFor,
  commandStatus,
  kstDate,
  addDays,
  MAX_COMMAND_CHARS,
  MAX_RELAYS_PER_COMMAND,
  MAX_SCHEDULE_OPS_PER_COMMAND,
  newCommandId,
  scheduleLine,
  totalCost,
} from '../fields.js';
import { buildSystemPrompt, historyMessages, scheduleFromTool, SECRETARY_TOOLS } from '../prompts.js';
import { listCommands, saveCommand } from './commands';
import { loadDirectory } from './directory';
import { addSchedule, deleteSchedule, listSchedule, updateSchedule } from './schedule';
import { getSettings } from './settings';

const HISTORY_COMMANDS = 6;
const SCHEDULE_DAYS_AHEAD = 30;
const MAX_OUTPUT_TOKENS = 1000;
const REPLY_PREVIEW_CHARS = 1200; // 비서 답에 붙이는 부서 답 길이 (전문은 명령·결과표에)

export async function runSecretaryTurn(text, { source = 'office' } = {}) {
  const message = String(text || '').trim().slice(0, MAX_COMMAND_CHARS);
  if (!message) throw httpError(400, '비서에게 할 말을 입력해 주세요.');

  const now = Date.now();
  const command = { id: newCommandId(now), text: message, at: now, status: 'running', reply: '', actions: [], source };
  await saveCommand(command);

  try {
    const today = kstDate(now);
    const settings = await getSettings(); // 처음이면 예전 비서 대화를 먼저 옮긴다 (최근 명령에 들어가게)
    const [{ directory, errors }, schedule, recent] = await Promise.all([
      loadDirectory(),
      listSchedule(today, addDays(today, SCHEDULE_DAYS_AHEAD)),
      listCommands(HISTORY_COMMANDS + 1),
    ]);
    const history = historyMessages(recent.filter((c) => c.id !== command.id && !['running', 'failed'].includes(c.status)).reverse().slice(-HISTORY_COMMANDS));

    const ai = await callClaude({
      department: 'secretary',
      memberId: 'secretary',
      purpose: source === 'home' ? 'quick-chat' : 'command',
      model: MODELS[settings.model] || MODELS.cheap,
      system: buildSystemPrompt({ persona: settings.systemPrompt, directory, schedule, now }),
      messages: [...history, { role: 'user', content: message }],
      maxTokens: MAX_OUTPUT_TOKENS,
      tools: [...SECRETARY_TOOLS(directory), webSearchTool({ maxUses: 3 })],
    });

    const actions = await runTools(ai.toolUses, { directory, schedule });
    const lines = [ai.reply.trim()];
    for (const a of actions) lines.push(actionLine(a));
    if (errors.length) lines.push(`(부서 목록을 못 읽은 곳: ${errors.join(' / ')})`);

    command.reply = lines.filter(Boolean).join('\n\n') || '(답변 없음)';
    command.actions = actions;
    command.model = ai.model;
    command.costUsd = totalCost([ai.costUsd, ...actions.map((a) => a.costUsd)]);
    command.sources = ai.sources.slice(0, 10);
    command.status = commandStatus(actions);
  } catch (err) {
    command.status = 'failed';
    command.error = err.message || '알 수 없는 오류';
    command.reply = `처리하지 못했어요: ${command.error}`;
  }
  command.doneAt = Date.now();

  const post = boardPostFor(command);
  if (post) {
    try {
      await publishPost(post);
      command.boardPostId = post.id;
    } catch (err) {
      console.error('[secretary] 게시판 올리기 실패:', err.message);
    }
  }
  await saveCommand(command);
  return command;
}

async function runTools(toolUses, { directory, schedule }) {
  const actions = [];
  let relays = 0;
  let scheduleOps = 0;
  for (const use of toolUses) {
    if (use.name === 'send_to_department') {
      if (relays >= MAX_RELAYS_PER_COMMAND) continue;
      relays += 1;
      actions.push(await relay(use.input, directory));
    } else if (['add_schedule', 'update_schedule', 'delete_schedule'].includes(use.name)) {
      if (scheduleOps >= MAX_SCHEDULE_OPS_PER_COMMAND) continue;
      scheduleOps += 1;
      actions.push(await scheduleAction(use.name, use.input, schedule));
    }
  }
  return actions;
}

async function relay(input = {}, directory) {
  const dept = directory.find((d) => d.id === input.department);
  const instruction = String(input.instruction || '').trim().slice(0, 4000);
  const member = dept && (dept.members.find((m) => m.id === input.member_id) || dept.members[0]);
  const base = {
    type: 'relay',
    department: input.department || '',
    departmentName: dept?.name || input.department || '알 수 없는 부서',
    memberId: member?.id || null,
    memberName: member ? [member.title, member.name].filter(Boolean).join(' ') : '',
    instruction,
  };
  if (!dept || !member) return { ...base, status: 'failed', error: '연결된 부서·직원이 아니에요.' };
  if (!instruction) return { ...base, status: 'failed', error: '전달할 내용이 비어 있어요.' };
  try {
    const r = await dept.send(member.id, instruction);
    return {
      ...base,
      status: 'done',
      reply: r.reply,
      link: r.link,
      costUsd: r.costUsd,
      model: r.model,
      sources: (r.sources || []).slice(0, 10).map((s) => ({ url: s.url, title: s.title })),
    };
  } catch (err) {
    return { ...base, status: 'failed', error: err.message || '알 수 없는 오류' };
  }
}

async function scheduleAction(name, input = {}, schedule) {
  const op = { add_schedule: 'add', update_schedule: 'update', delete_schedule: 'delete' }[name];
  try {
    if (op === 'add') {
      const item = await addSchedule(scheduleFromTool(input), 'chat');
      return { type: 'schedule', op, itemId: item.id, summary: scheduleLine(item), status: 'done' };
    }
    if (!schedule.some((s) => s.id === input.id)) throw new Error('다가오는 일정 목록에 없는 id 예요.');
    if (op === 'update') {
      const item = await updateSchedule(input.id, scheduleFromTool(input, { partial: true }));
      return { type: 'schedule', op, itemId: item.id, summary: scheduleLine(item), status: 'done' };
    }
    const item = await deleteSchedule(input.id);
    return { type: 'schedule', op, itemId: item.id, summary: scheduleLine(item), status: 'done' };
  } catch (err) {
    return { type: 'schedule', op, itemId: input.id || null, summary: input.title || '', status: 'failed', error: err.message };
  }
}

const SCHEDULE_VERBS = { add: '일정 추가', update: '일정 수정', delete: '일정 삭제' };

function actionLine(a) {
  if (a.type === 'schedule') {
    return a.status === 'done' ? `✓ ${SCHEDULE_VERBS[a.op]}: ${a.summary}` : `✗ ${SCHEDULE_VERBS[a.op]} 실패: ${a.error}`;
  }
  const who = `${a.departmentName}${a.memberName ? ` · ${a.memberName}` : ''}`;
  if (a.status !== 'done') return `✗ ${who} 전달 실패: ${a.error}`;
  const reply = a.reply.length > REPLY_PREVIEW_CHARS ? `${a.reply.slice(0, REPLY_PREVIEW_CHARS)}… (전문은 명령·결과표)` : a.reply;
  return `→ ${who} 답:\n${reply}`;
}
