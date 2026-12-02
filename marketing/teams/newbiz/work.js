// 신사업팀 주간 업무 실행 (서버).
//
// mpc_mkt_work/newbiz_{주}  (예: newbiz_2026-W48)
//   steps.briefing / explore / directive / deep / meeting / report — 단계별 결과
//
// 한 번의 요청 = 한 단계의 한 부분 (자료 모으기 / 글쓰기 / 회의 발언 1번).
// 화면이 순서대로 부르고, 서버는 주기적으로 아무것도 하지 않는다. (월요일 브리핑만 Vercel Cron 이 깨운다)
// 비용: 자료 모으기 = Haiku + 웹 검색(최대 8~10번, 번당 $0.01), 글쓰기·회의 = 직원 모델 등급(기본 Sonnet).

import { doc, getDoc, runTransaction, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { callClaude, getTodaySpend, httpError, MODELS, publishPost, requireDb } from '../../core/server';
import { MKT_COL } from '../../server/collections';
import { buildMarketingSystemPrompt, listTeam } from '../../server/team';
import * as P from './prompts';
import { checkRefs, lastTag, markInvalidRefs, notesWithRefs, numberSources, sectionFirstLine, sourceList } from './sources';
import { advanceBriefing, STAGE_SECONDS } from './briefing/run';
import { searchAndWrite } from './search';
import { untilDone } from './untilDone';
import { chapterBody } from './briefing/assemble';
import {
  blockedReason,
  briefingNext,
  DIRECTIVE_DECISIONS,
  findStep,
  MAX_ROUNDS,
  nextSpeaker,
  OWNER_DECISIONS,
  ownerNotesOf,
  ownerRound,
  VERDICTS,
} from './steps';
import { isWeekKey, kstToday, weekKeyOf, weekRange } from './week';

const TEAM_ID = 'newbiz';
const MEMBER_OF = { planner: 'mkt-planner', analyst: 'mkt-analyst', lead: 'mkt-lead' };
const SEARCH_LIMITS = { explore: 12, deep: 10 }; // 웹 검색 최대 횟수 (비용 상한). 브리핑은 briefing/prompts.js 의 TOPICS
const MAX_NOTE = 1000;

const workRef = (weekKey) => doc(requireDb(), MKT_COL.work, `${TEAM_ID}_${weekKey}`);

function requireWeekKey(weekKey) {
  if (!isWeekKey(weekKey)) throw httpError(400, '주 표기가 잘못됐어요. (예: 2026-W48)');
  return weekKey;
}

export async function getWeek(weekKey) {
  requireWeekKey(weekKey);
  const snap = await getDoc(workRef(weekKey));
  const d = snap.exists() ? snap.data() : {};
  return { team: TEAM_ID, weekKey, range: weekRange(weekKey), steps: d.steps || {}, updatedAt: d.updatedAt || null };
}

export async function getWeekWithSpend(weekKey) {
  const [week, spend] = await Promise.all([getWeek(weekKey), getTodaySpend().catch(() => null)]);
  return { week, spend, currentWeek: weekKeyOf() };
}

async function saveStep(weekKey, stepId, value, exists) {
  const ref = workRef(weekKey);
  if (!exists) {
    await setDoc(ref, { team: TEAM_ID, weekKey, steps: {}, createdAt: serverTimestamp(), updatedAt: Date.now() }, { merge: true });
  }
  // 'steps.{단계}' 필드를 통째로 바꾼다 (예전 결과가 섞이지 않게).
  await updateDoc(ref, { [`steps.${stepId}`]: value, updatedAt: Date.now() });
}

async function teamMembers() {
  const members = await listTeam(); // 직원이 DB에 없으면 이때 만든다
  return Object.fromEntries(members.map((m) => [m.id, m]));
}

const modelOf = (member) => MODELS[member.model] || MODELS.smart;
const allSources = (steps, ids) => ids.flatMap((id) => steps[id]?.sources || []);
const sum = (...xs) => xs.reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);

// ── 자료 모으기 ─────────────────────────────────────────────

async function collect(week, step, members, body) {
  const range = week.range;
  const today = kstToday();
  const directive = week.steps.directive;
  let prompt;
  let lastWeekSignals = [];
  if (step.id === 'explore') {
    // 지난주에 낸 신호 이름 (읽기 1번) → 같은 신호를 반복하지 않게
    const prev = await getDoc(workRef(range.prevKey));
    lastWeekSignals = signalNames(prev.exists() ? prev.data().steps?.explore?.text : '');
    prompt = P.exploreCollect({ today, range, weekKey: week.weekKey, lastWeekSignals });
  }
  // 심층 조사는 최신 팀장 지시(사장님 수정 지시까지 반영된 글)로 조사한다
  else prompt = P.deepCollect({ today, directive: directive?.text, ownerNote: ownerNotesOf(directive) });

  const r = await searchAndWrite({
    memberId: step.who,
    purpose: `newbiz:${step.id}:collect`,
    system: P.COLLECT_SYSTEM,
    prompt,
    maxUses: SEARCH_LIMITS[step.id],
    maxTokens: 8000,
    isUsable: (text) => text.trim().length >= 200, // 한두 줄짜리 답은 자료로 못 쓴다
  });

  const sources = numberSources(r.sources, step.prefix, r.content);
  if (!sources.length) {
    throw httpError(502, '웹 검색 결과가 하나도 없어요. 다시 해 보고, 계속 없으면 platform.claude.com/settings/capabilities 에서 웹 검색이 켜져 있는지 확인해 주세요.');
  }
  return {
    status: 'collected',
    retried: r.retried,
    notes: notesWithRefs(r.content, sources) || r.reply,
    sources,
    searches: r.searches,
    by: members[step.who]?.name || '',
    collectedAt: Date.now(),
    collectCostUsd: r.costUsd,
    ownerNote: body.ownerNote ?? week.steps[step.id]?.ownerNote ?? '',
    ...(step.id === 'explore' ? { lastWeekSignals } : {}), // 글쓰기 때도 넘겨서 같은 신호를 반복하지 않게
  };
}

// ── 글쓰기 ──────────────────────────────────────────────────

function writeInput(week, step, body) {
  const s = week.steps;
  const mine = s[step.id] || {};
  const range = week.range;
  const block = (title, text) => ({ title, body: text ? P.clip(text) : '' });
  // 이번 단계에서 직접 모은 자료는 통째로 넘긴다 (6천 자에서 자르면 뒤쪽 출처를 못 보고 '자료가 잘렸다'고 쓴다)
  const notesBlock = (title, text) => ({ title, body: text ? P.clip(text, P.NOTES_CLIP) : '' });
  const srcBlock = (ids) => block('출처 목록', sourceList(allSources(s, ids)));

  switch (step.id) {
    case 'explore':
      return {
        ...P.exploreWrite({ range }),
        parts: [
          notesBlock('모은 자료', mine.notes),
          block('지난주에 낸 신호', mine.lastWeekSignals?.length ? mine.lastWeekSignals.map((x) => `- ${x}`).join('\n') : ''),
          srcBlock(['explore']),
        ],
        allowed: ['explore'],
      };
    case 'directive': {
      if (body.revise) {
        // 사장님 수정 지시: 나온 지시를 고친다 (처음 사장님 지시·지난 수정 지시도 같이 본다)
        const note = cleanNote(body.reviseNote);
        return {
          ...P.directiveWrite({ revise: true }),
          ownerNote: mine.ownerNote || '',
          reviseNote: note,
          parts: [
            block('기존 팀장 지시 (이걸 고친다)', mine.text),
            block('사장님 수정 지시 (반드시 반영)', note),
            block('앞서 받은 사장님 지시', ownerNotesOf(mine)),
            block('데이터 분석가: 이번 주 시장 신호', s.explore?.text),
            srcBlock(['explore']),
          ],
          allowed: ['explore'],
        };
      }
      const ownerNote = cleanNote(body.ownerNote ?? mine.ownerNote);
      return {
        ...P.directiveWrite(),
        ownerNote,
        parts: [
          block('데이터 분석가: 이번 주 시장 신호', s.explore?.text),
          block('사장님(감사) 지시', ownerNote || '없음'),
          srcBlock(['explore']),
        ],
        allowed: ['explore'],
      };
    }
    case 'deep':
      return {
        ...P.deepWrite(),
        parts: [
          block('팀장 지시', s.directive?.text),
          notesBlock('새로 모은 자료', mine.notes),
          block('이번 주 시장 신호 (앞 단계)', P.clip(s.explore?.text, 3000)),
          srcBlock(['deep', 'explore']),
        ],
        allowed: ['deep', 'explore'],
      };
    case 'report': {
      const m = s.meeting;
      const last = (who) => [...(m?.turns || [])].reverse().find((t) => t.who === who)?.text;
      return {
        ...P.reportWrite({ weekKey: week.weekKey, range }),
        parts: [
          block('월요일 경제 브리핑 (핵심 판단·회사 제안)', briefingDigest(s.briefing)),
          block('이번 주 시장 신호', s.explore?.text),
          block('팀장 지시', s.directive?.text),
          block('사장님(감사) 지시', ownerNotesOf(s.directive)),
          block('심층 조사', s.deep?.status === 'done' ? s.deep.text : '이번 주는 심층 조사 없음'),
          block(
            '회의 결과',
            m?.status === 'done'
              ? `최종 판정: ${m.verdict || '판정 없음'} (${m.turns.length}번 발언)${ownerRemarks(m) ? `\n\n[사장님 회의 발언]\n${ownerRemarks(m)}` : ''}\n\n[기획자 마지막 제안]\n${P.clip(last('planner'), 2000)}\n\n[분석가 마지막 검증]\n${P.clip(last('analyst'), 1500)}\n\n[팀장 마지막 심사]\n${P.clip(last('lead'), 2000)}`
              : '이번 주는 회의를 하지 않았음',
          ),
          srcBlock(['briefing', 'explore', 'deep']),
        ],
        allowed: ['briefing', 'explore', 'deep'],
      };
    }
    default:
      throw httpError(400, '글쓰기가 없는 단계예요.');
  }
}

// 회의에서 사장님이 한 말 (라운드 표시, 최근 6개)
function ownerRemarks(meeting) {
  return (meeting?.turns || [])
    .filter((t) => t.who === 'owner')
    .slice(-6)
    .map((t) => `- (${t.round}라운드) ${t.text}`)
    .join('\n');
}

// 시장 탐색 글에서 '### 신호 N: 이름' 의 이름만 꺼낸다
export function signalNames(text) {
  return [...String(text || '').matchAll(/^###\s*신호\s*\d+\s*[:：]\s*(.+)$/gm)].map((m) => m[1].trim().slice(0, 60)).slice(0, 10);
}

// 주간 보고서에 넘길 브리핑 요약: v2 는 0장(핵심 판단)과 11장(회사 제안), 예전 형식은 앞부분
function briefingDigest(b) {
  if (!b?.text) return '';
  if (b.version !== 2) return P.clip(b.text, 3000);
  return P.clip(`${chapterBody(b.text, 0)}\n\n${chapterBody(b.text, 11)}`, 3500);
}

function cleanNote(text) {
  return String(text ?? '').trim().slice(0, MAX_NOTE);
}

async function write(week, step, members, body) {
  const mine = week.steps[step.id] || {};
  if (step.phases.includes('collect') && !mine.notes?.trim()) {
    throw httpError(400, '모은 자료가 비어 있어요. [실행]을 다시 누르면 자료부터 다시 모아요.');
  }

  const member = members[step.who];
  const input = writeInput(week, step, body);
  const system = await buildMarketingSystemPrompt(member, input.extra);
  // 한도에 걸려 잘리면 잘린 곳부터 한 번 더 이어 쓴다 (지난번 '[E' 에서 끊긴 글)
  const r = await untilDone(callClaude, {
    department: 'marketing',
    memberId: member.id,
    purpose: `newbiz:${step.id}:write`,
    model: modelOf(member),
    system,
    messages: [{ role: 'user', content: P.materials(input.parts) || '(자료 없음)' }],
    maxTokens: 8000,
  });

  const allowed = allSources(week.steps, input.allowed);
  const { used, invalid } = checkRefs(r.reply, allowed);
  // 다시 쓰면 예전 글에 붙어 있던 사장님 결정·게시판 번호는 버린다. 처음부터 다시 쓰면 수정 지시 기록도 버린다.
  const { ownerDecision: _oldDecision, postId: _oldPost, revisions: oldRevisions, ...kept } = mine;
  const result = {
    ...kept,
    status: 'done',
    text: markInvalidRefs(r.reply, invalid),
    usedRefs: used,
    invalidRefs: invalid,
    by: member.name,
    model: r.model,
    writtenAt: Date.now(),
    writeCostUsd: r.costUsd,
    // 진단용: 몇 토큰 썼는지, 이어 쓰기를 몇 번 했는지, 그래도 잘렸는지
    writeInfo: { outputTokens: r.outputTokens, continued: r.continued, stopReason: r.stopReason, cut: r.cut },
  };
  if (step.id === 'directive') {
    result.ownerNote = input.ownerNote;
    if (body.revise) result.revisions = [...(oldRevisions || []), { note: input.reviseNote, at: Date.now() }];
    result.decision = lastTag(r.reply, '결정', DIRECTIVE_DECISIONS) || '심층조사';
  }
  return result;
}

// ── 회의 ────────────────────────────────────────────────────

async function meetingTurn(week, members, body) {
  const s = week.steps;
  const meeting = body.restart ? { turns: [] } : s.meeting?.turns ? s.meeting : { turns: [] };
  const speaker = nextSpeaker(meeting);
  if (!speaker) throw httpError(400, '회의가 이미 끝났어요. 다시 하려면 [회의 다시]를 눌러 주세요.');

  const member = members[MEMBER_OF[speaker.who]];
  const turns = meeting.turns || [];
  const lastOf = (who) => [...turns].reverse().find((t) => t.who === who && t.round === speaker.round)?.text;
  const prevLead = [...turns].reverse().find((t) => t.who === 'lead')?.text;
  const data = [
    { title: '이번 주 시장 신호', body: P.clip(s.explore?.text, 4500) },
    { title: '팀장 지시', body: P.clip(s.directive?.text, 1500) },
    { title: '사장님(감사) 지시', body: ownerNotesOf(s.directive) },
    { title: '심층 조사', body: s.deep?.status === 'done' ? P.clip(s.deep.text, 5000) : '' },
  ];

  // 사장님이 회의에서 한 말은 누구 차례든 맨 앞에 넣는다
  const owner = { title: '사장님(감사) 회의 발언 — 가장 최근 것에 먼저 답한다', body: ownerRemarks(meeting) };
  let prompt;
  let parts;
  if (speaker.who === 'planner') {
    prompt = P.plannerTurn({ round: speaker.round, lastLead: speaker.round > 1 ? prevLead : '' });
    parts = data;
  } else if (speaker.who === 'analyst') {
    prompt = P.analystTurn({ round: speaker.round });
    parts = [{ title: '사업 기획자 제안', body: lastOf('planner') }, ...data];
  } else {
    prompt = P.leadTurn({ round: speaker.round, maxRounds: MAX_ROUNDS });
    parts = [
      { title: '사업 기획자 제안', body: lastOf('planner') },
      { title: '데이터 분석가 검증', body: lastOf('analyst') },
      ...data.slice(0, 1).map((d) => ({ ...d, body: P.clip(d.body, 2500) })),
      ...data.slice(2),
    ];
  }

  const system = await buildMarketingSystemPrompt(member, prompt.extra);
  const r = await callClaude({
    department: 'marketing',
    memberId: member.id,
    purpose: `newbiz:meeting:${speaker.who}`,
    model: modelOf(member),
    system,
    messages: [{ role: 'user', content: P.materials([owner, ...parts, { title: '출처 목록', body: sourceList(allSources(s, ['explore', 'deep'])) }]) }],
    maxTokens: speaker.who === 'analyst' ? 1500 : 2000,
  });

  const { invalid } = checkRefs(r.reply, allSources(s, ['explore', 'deep']));
  const turn = {
    round: speaker.round,
    who: speaker.who,
    name: member.name,
    text: markInvalidRefs(r.reply, invalid),
    invalidRefs: invalid,
    costUsd: r.costUsd,
    at: Date.now(),
  };
  if (speaker.who === 'lead') turn.verdict = lastTag(r.reply, '판정', VERDICTS);

  const next = { status: 'running', turns: [...turns, turn], startedAt: meeting.startedAt || Date.now() };
  if (!nextSpeaker(next)) {
    next.status = 'done';
    next.verdict = turn.verdict || '판정 없음';
    next.endedAt = Date.now();
  }
  return next;
}

// 사장님 회의 발언 (AI 없음, 비용 0). 판정이 끝난 회의에서 말하면 한 라운드 더 열린다 (상한까지).
function ownerSay(week, body) {
  const text = String(body.text ?? '').trim().slice(0, MAX_NOTE);
  if (!text) throw httpError(400, '할 말을 적어 주세요.');
  const meeting = week.steps.meeting?.turns ? week.steps.meeting : { turns: [] };
  const turn = { who: 'owner', name: '사장님', round: ownerRound(meeting), text, costUsd: 0, at: Date.now() };
  const { verdict: _v, endedAt: _e, ...rest } = meeting;
  const next = { ...rest, status: 'running', turns: [...meeting.turns, turn], startedAt: meeting.startedAt || Date.now() };
  if (!nextSpeaker(next)) {
    // 라운드 상한: 발언만 기록하고 회의는 닫힌 그대로
    return { ...meeting, turns: next.turns, status: meeting.status === 'done' ? 'done' : 'running', capped: true };
  }
  return next;
}

// ── 게시판에 올리기 ─────────────────────────────────────────

function postId(weekKey, kind) {
  return `marketing-newbiz-${weekKey.toLowerCase()}-${kind}`;
}

async function publish(week, stepId, result) {
  const kind = stepId === 'briefing' ? 'briefing' : 'report';
  const used = new Set(result.usedRefs || []);
  const ids = stepId === 'briefing' ? ['briefing'] : ['briefing', 'explore', 'deep'];
  const sources = allSources(week.steps, ids).filter((src) => stepId === 'briefing' || used.has(src.ref));
  const decision = result.ownerDecision;
  const body = decision
    ? `${result.text}\n\n## 사장님(감사) 결정\n- ${OWNER_DECISIONS[decision.decision]}${decision.memo ? `: ${decision.memo}` : ''}`
    : result.text;
  const range = week.range;
  return publishPost({
    id: postId(week.weekKey, kind),
    kind,
    title:
      kind === 'briefing'
        ? `주간 경제 브리핑 (${range.prevMonday.slice(5)} ~ ${range.prevSunday.slice(5)})`
        : `신사업팀 주간 보고서 ${week.weekKey}`,
    summary: sectionFirstLine(result.text, kind === 'briefing' ? '한 줄 요약' : '한 줄 결론'),
    body,
    sources,
    author: { department: '마케팅사업부', team: '신사업팀', name: result.by },
    weekKey: week.weekKey,
    link: `/dept/marketing/team/newbiz?week=${week.weekKey}`,
  });
}

// ── 월요일 브리핑 (briefing/run.js 의 단계 기계) ─────────────

async function runBriefing(weekKey, week, exists, action) {
  if (!['advance', 'reset', 'publish'].includes(action)) throw httpError(400, '브리핑은 advance·reset·publish 만 있어요.');
  const current = week.steps.briefing;
  const ctx = { weekKey, range: week.range, briefing: current };
  if (action === 'advance') {
    const next = briefingNext(current?.version === 2 ? current : undefined);
    if (next === 'write' || next === 'lead' || next === 'review') ctx.members = await teamMembers();
    if (next === 'lead') {
      // 지난주 브리핑의 '다음 주 일정과 시나리오' → 이번 주 복기 (읽기 1번)
      const prev = await getDoc(workRef(week.range.prevKey));
      ctx.lastWeekText = prev.exists() ? prev.data().steps?.briefing?.text || '' : '';
    }
  }
  const result = await advanceBriefing(ctx, action);
  await saveStep(weekKey, 'briefing', result, exists);
  return getWeekWithSpend(weekKey);
}

// ── 입구 ────────────────────────────────────────────────────

// action: collect | write | turn | decide
export async function runStep(weekKey, stepId, action, body = {}) {
  requireWeekKey(weekKey);
  const step = findStep(stepId);
  if (!step) throw httpError(404, '모르는 단계예요.');

  const snap = await getDoc(workRef(weekKey));
  const week = { weekKey, range: weekRange(weekKey), steps: snap.exists() ? snap.data().steps || {} : {} };

  if (stepId === 'briefing') return runBriefing(weekKey, week, snap.exists(), action);

  if (action === 'decide') {
    // 사장님(감사) 결정: AI 없음
    if (stepId !== 'report' || week.steps.report?.status !== 'done') throw httpError(400, '주간 보고서가 나온 뒤에 결정할 수 있어요.');
    if (!OWNER_DECISIONS[body.decision]) throw httpError(400, '결정은 승인·보류·반려 중 하나예요.');
    const result = { ...week.steps.report, ownerDecision: { decision: body.decision, memo: cleanNote(body.memo), at: Date.now() } };
    week.steps.report = result;
    const post = await publish(week, 'report', result);
    await saveStep(weekKey, 'report', { ...result, postId: post.id }, true);
    return getWeekWithSpend(weekKey);
  }

  if (action === 'reset') {
    // 초기화: 이 단계 결과만 지운다 (AI 비용 기록은 그대로). 팀장 지시를 지우면 '건너뜀'이던 심층 조사도 풀어 준다.
    await saveStep(weekKey, stepId, {}, snap.exists());
    if (stepId === 'directive' && week.steps.deep?.status === 'skipped') await saveStep(weekKey, 'deep', {}, true);
    return getWeekWithSpend(weekKey);
  }
  if (action === 'say') {
    if (stepId !== 'meeting') throw httpError(400, '발언은 회의에서만 할 수 있어요.');
    const blockedSay = blockedReason('meeting', week);
    if (blockedSay) throw httpError(400, blockedSay);
    await saveStep(weekKey, 'meeting', ownerSay(week, body), snap.exists());
    return getWeekWithSpend(weekKey);
  }
  if (action === 'revise') {
    if (stepId !== 'directive' || week.steps.directive?.status !== 'done') throw httpError(400, '팀장 지시가 나온 뒤에 수정 지시를 할 수 있어요.');
    if (!cleanNote(body.reviseNote)) throw httpError(400, '수정 지시를 적어 주세요.');
  }

  const phase = action === 'turn' ? 'turn' : action === 'revise' ? 'write' : action;
  if (!step.phases.includes(phase)) throw httpError(400, `'${step.label}'에는 '${action}'이(가) 없어요.`);
  const blocked = blockedReason(stepId, week);
  if (blocked) throw httpError(400, blocked);

  const members = await teamMembers();
  let result;
  if (phase === 'collect') result = await collect(week, step, members, body);
  else if (phase === 'turn') result = await meetingTurn(week, members, body);
  else result = await write(week, step, members, { ...body, revise: action === 'revise' });

  if (phase === 'write' && stepId === 'report') {
    week.steps[stepId] = result;
    const post = await publish(week, stepId, result);
    result.postId = post.id;
  }
  if (phase === 'write') result.costUsd = sum(result.collectCostUsd, result.writeCostUsd);

  await saveStep(weekKey, stepId, result, snap.exists());
  if (stepId === 'directive' && phase === 'write') {
    // 팀장 지시가 바뀌면(다시 쓰기·사장님 수정) 예전 지시로 한 심층 조사는 지운다 → 새 지시로 다시 조사한다.
    // 팀장이 넘어가기로 하면 심층 조사는 '건너뜀'.
    const deep = week.steps.deep;
    if (result.decision === '넘어감') await saveStep(weekKey, 'deep', { status: 'skipped' }, true);
    else if (deep && Object.keys(deep).length) await saveStep(weekKey, 'deep', {}, true);
  }
  return getWeekWithSpend(weekKey);
}

// 월요일 아침 자동 브리핑 (Vercel Cron). 이미 썼거나 지금 쓰는 중이면 건너뛴다.
// 누가 주소를 여러 번 불러도 한 주에 브리핑 1번만 돈다 (잠금 + 완료 확인). 비용 상한도 그만큼.
const CRON_LOCK_MS = 15 * 60_000;

async function acquireCronLock(weekKey) {
  const ref = workRef(weekKey);
  return runTransaction(requireDb(), async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.exists() ? snap.data() : {};
    const b = d.steps?.briefing;
    if (b?.status === 'done' || (b?.version === 2 && !briefingNext(b))) return 'done';
    if (d.cronLockAt && Date.now() - d.cronLockAt < CRON_LOCK_MS) return 'running';
    if (snap.exists()) tx.update(ref, { cronLockAt: Date.now() });
    else tx.set(ref, { team: TEAM_ID, weekKey, steps: {}, cronLockAt: Date.now(), createdAt: serverTimestamp(), updatedAt: Date.now() });
    return 'locked';
  });
}

export async function runMondayBriefing() {
  const started = Date.now();
  const BUDGET_MS = 270_000; // 함수 시간 한도(300초) 안에서 끝낼 수 있는 단계만 한다. 나머지는 다음 크론(1시간 뒤)이 이어서.
  const weekKey = weekKeyOf();
  const lock = await acquireCronLock(weekKey);
  if (lock !== 'locked') return { weekKey, skipped: lock };
  const done = [];
  for (let i = 0; i < 8; i += 1) {
    const { week } = await getWeekWithSpend(weekKey);
    const b = week.steps.briefing;
    const next = briefingNext(b);
    if (!next || (b?.status === 'done' && b?.version !== 2)) break;
    if (Date.now() - started + STAGE_SECONDS[next] * 1000 > BUDGET_MS) break;
    await runStep(weekKey, 'briefing', 'advance');
    done.push(next);
  }
  return { weekKey, skipped: false, done };
}
