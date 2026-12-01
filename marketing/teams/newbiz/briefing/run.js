// 월요일 경제 브리핑 실행 (서버). 한 번 부를 때마다 다음 단계 하나를 한다 (advance).
//
//   data      프로그램: 환율·코인 시세, 핫 검색어 주간 순위            (AI 없음)
//   collect   취재 4종 동시: 증시 / 정치·경제 / 코인·해외판매 / 검색어  (Haiku + 웹 검색, JSON 사건 카드)
//             → 프로그램이 카드 검사 (출처가 검색 결과에 있나, 기간 안인가). 부족하면 글을 쓰지 않는다.
//   write     집필: A(2~4장)·B(5~8장) 동시 → C(0·9~11장, 팀장)             (직원 모델)
//   review    팀장 100점 채점. 80점 이상이면 게시판. 아니면 1번 다시 쓰고, 그래도 미달이면 게시하지 않고 '미달 보고'.
//
// 화면은 끝날 때까지 advance 를 반복해 부르고, 월요일 크론은 시간 안에서 이어서 부른다.

import { callClaude, httpError, MODELS, publishPost, webSearchTool } from '../../../core/server';
import { buildMarketingSystemPrompt } from '../../../server/team';
import { checkRefs, markInvalidRefs } from '../sources';
import { briefingNext } from '../steps';
import { assembleReport, chapterBody, keywordTable, marketTable, splitChapters } from './assemble';
import { extractJson, insufficientReasons, numberAllSources, validateCards } from './cards';
import { collectMarketData, DATA_SOURCES } from './data';
import * as BP from './prompts';

const MAX_COLLECT_ATTEMPTS = 2;
const PROGRAM_REFS = Object.fromEntries(Object.entries(DATA_SOURCES).map(([k, v]) => [k, v.ref]));
const PROGRAM_SOURCES = Object.values(DATA_SOURCES);

// 단계별 대략 걸리는 시간(초). 크론이 시간 안에 끝낼 수 있는지 볼 때 쓴다.
export const STAGE_SECONDS = { data: 20, collect: 150, write: 200, review: 60 };

export function briefingPeriod(range) {
  return { period: { from: range.prevMonday, to: range.prevSunday }, next: { from: range.monday, to: range.sunday } };
}

const sum = (obj) => Object.values(obj || {}).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);

function tablesOf(b) {
  return {
    market: marketTable({ indices: b.cards?.indices || [], fx: b.data?.fx || [], crypto: b.data?.crypto || [] }, PROGRAM_REFS),
    keywords: keywordTable(b.data?.trends?.top || [], b.cards?.keywords || [], PROGRAM_REFS),
  };
}

function materials(b) {
  const t = tablesOf(b);
  const c = b.cards || {};
  const ev = (c.events || []).map((e) => `- ${e.date} [${e.topic}] ${e.title} — ${e.what} / 시장: ${e.market || '-'} / 변화: ${e.move || '-'} / 원인: ${e.cause || '-'} [${e.ref}]`);
  const sec = (c.sectors || []).map((s) => `- ${s.name} ${s.move || ''}: ${s.why} [${s.ref}]`);
  const cal = (c.calendar || []).map((x) => `- ${x.date} ${x.country ? `(${x.country}) ` : ''}${x.event}${x.ref ? ` [${x.ref}]` : ''}`);
  return [
    `[자료 1: 시장 성적표 — 1장에 이 표가 그대로 들어간다]\n${t.market}`,
    `[자료 2: 사건 카드 (기간 ${b.period.from} ~ ${b.period.to})]\n${ev.join('\n') || '없음'}`,
    `[자료 3: 업종·테마]\n${sec.join('\n') || '없음'}`,
    `[자료 4: 다음 주 일정 (${b.next.from} ~ ${b.next.to})]\n${cal.join('\n') || '없음'}`,
    `[자료 5: 핫 검색어 — 6장 첫머리에 이 표가 그대로 들어간다]\n${t.keywords}`,
  ].join('\n\n');
}

const allowedSources = (b) => [...(b.sources || []), ...PROGRAM_SOURCES];

// ── 단계 ─────────────────────────────────────────────────────

async function stageData(b) {
  const data = await collectMarketData(b.period);
  return { ...b, stage: 'data', data, startedAt: b.startedAt || Date.now() };
}

async function stageCollect(b) {
  const trendsTop = b.data?.trends?.top || [];
  const results = await Promise.all(
    BP.TOPICS.map((t) =>
      callClaude({
        department: 'marketing',
        memberId: 'mkt-analyst',
        purpose: `newbiz:briefing:collect:${t.id}`,
        model: MODELS.cheap,
        system: BP.COLLECT_SYSTEM,
        messages: [{ role: 'user', content: t.prompt({ period: b.period, next: b.next, trendsTop }) }],
        maxTokens: 4000,
        tools: [webSearchTool({ maxUses: t.maxUses })],
      })
        .then((r) => ({ t, r }))
        .catch((err) => ({ t, err })),
    ),
  );
  const budgetErr = results.find((x) => x.err?.status === 429);
  if (budgetErr) throw budgetErr.err;
  const ok = results.filter((x) => x.r);
  if (!ok.length) throw results[0].err;

  // 출처: 검색으로 본 페이지 + 구글 트렌드가 붙여 준 기사
  const rssNews = trendsTop.flatMap((t) => (t.news || []).map((n) => ({ url: n.url, title: `${n.source ? `${n.source}: ` : ''}${n.title}` })));
  const sources = numberAllSources([...ok.map((x) => x.r.sources), rssNews], 'B', 90);

  const raw = { events: [], indices: [], sectors: [], calendar: [], keywords: [] };
  const parseFailed = [];
  for (const { t, r } of ok) {
    const json = extractJson(r.reply);
    if (!json) {
      parseFailed.push(t.id);
      continue;
    }
    for (const key of Object.keys(raw)) if (Array.isArray(json[key])) raw[key].push(...json[key]);
  }
  const cards = validateCards(raw, { period: b.period, next: b.next, sources });
  const reasons = insufficientReasons(cards, b.data);
  const attempts = (b.collectAttempts || 0) + 1;
  return {
    ...b,
    stage: reasons.length ? 'insufficient' : 'collected',
    collectAttempts: attempts,
    sources,
    cards,
    collectLog: {
      failed: results.filter((x) => x.err).map((x) => `${x.t.id}: ${x.err.message}`),
      parseFailed,
      dropped: cards.dropped,
      searches: ok.reduce((a, x) => a + (x.r.searches || 0), 0),
    },
    insufficient: reasons,
    costs: { ...b.costs, collect: (b.costs?.collect || 0) + ok.reduce((a, x) => a + (x.r.costUsd || 0), 0) },
  };
}

async function writePart(member, shared, task, purpose, maxTokens) {
  const system = await buildMarketingSystemPrompt(member, BP.BRIEFING_RULES);
  return callClaude({
    department: 'marketing',
    memberId: member.id,
    purpose,
    model: MODELS[member.model] || MODELS.smart,
    system,
    // 같은 자료(shared)를 여러 번 보내므로 캐시 표시: 같은 직원이 다시 읽을 때 싸게 읽는다
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: shared, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: task },
        ],
      },
    ],
    maxTokens,
  });
}

async function stageWrite(b, { members, lastWeekPlan }) {
  const analyst = members['mkt-analyst'];
  const lead = members['mkt-lead'];
  const shared = materials(b);
  const fix = b.fix || {};
  const rewriting = (b.rewrites || 0) > 0;
  const parts = { ...(b.parts || {}) };
  const cost = {};

  const needA = !rewriting || fix.A || !parts.A;
  const needB = !rewriting || fix.B || !parts.B;
  const [ra, rb] = await Promise.all([
    needA ? writePart(analyst, shared, BP.partA({ fix: fix.A }), 'newbiz:briefing:write:A', 5000) : null,
    needB ? writePart(analyst, shared, BP.partB({ fix: fix.B }), 'newbiz:briefing:write:B', 5000) : null,
  ]);
  if (ra) [parts.A, cost.A] = [ra.reply, ra.costUsd];
  if (rb) [parts.B, cost.B] = [rb.reply, rb.costUsd];

  if (!rewriting || needA || needB || fix.C || !parts.C) {
    const drafts = `[팀원 초안: 2~8장]\n${parts.A}\n\n${parts.B}`;
    const rc = await writePart(lead, shared, `${drafts}\n\n${BP.partC({ fix: fix.C, lastWeekPlan })}`, 'newbiz:briefing:write:C', 4000);
    [parts.C, cost.C] = [rc.reply, rc.costUsd];
  }

  const allowed = allowedSources(b);
  const invalid = [];
  for (const k of ['A', 'B', 'C']) {
    const chk = checkRefs(parts[k] || '', allowed);
    invalid.push(...chk.invalid);
    parts[k] = markInvalidRefs(parts[k] || '', chk.invalid);
  }
  const key = rewriting ? 'rewrite' : 'write';
  return { ...b, stage: 'written', parts, invalidRefs: [...new Set(invalid)], costs: { ...b.costs, [key]: (b.costs?.[key] || 0) + sum(cost) } };
}

function titleOf(b) {
  return `주간 경제 브리핑 (${b.period.from.slice(5)} ~ ${b.period.to.slice(5)})`;
}

function finalReport(b) {
  const allowed = allowedSources(b);
  const draft = assembleReport({ title: titleOf(b), period: b.period, parts: b.parts, tables: tablesOf(b), sources: [] });
  const used = new Set(checkRefs(draft.text, allowed).used);
  const sources = allowed.filter((s) => used.has(s.ref));
  return { ...assembleReport({ title: titleOf(b), period: b.period, parts: b.parts, tables: tablesOf(b), sources }), sources };
}

async function stageReview(b, { members }) {
  const lead = members['mkt-lead'];
  const report = finalReport(b);
  const system = await buildMarketingSystemPrompt(lead, '');
  const r = await callClaude({
    department: 'marketing',
    memberId: lead.id,
    purpose: 'newbiz:briefing:review',
    model: MODELS[lead.model] || MODELS.smart,
    system,
    messages: [{ role: 'user', content: `${BP.reviewPrompt()}\n\n[채점할 보고서]\n${report.text}` }],
    maxTokens: 1500,
  });
  const json = extractJson(r.reply);
  const score = BP.scoreOf(json);
  const review = {
    score,
    scores: json?.scores || null,
    summary: typeof json?.summary === 'string' ? json.summary.slice(0, 300) : '',
    fix: json?.fix || {},
    unreadable: !json,
    at: Date.now(),
  };
  const costs = { ...b.costs, review: (b.costs?.review || 0) + (r.costUsd || 0) };
  const reviews = [...(b.reviews || []), review];
  const passed = score === null ? true : score >= BP.PASS_SCORE; // 채점표를 못 읽으면 막지 않는다 (화면에 표시)

  if (passed) return publishBriefing({ ...b, reviews, costs, text: report.text, missing: report.missing });
  if ((b.rewrites || 0) < 1) {
    const fix = Object.fromEntries(['A', 'B', 'C'].map((k) => [k, typeof review.fix[k] === 'string' ? review.fix[k].slice(0, 1500) : '']));
    if (!fix.A && !fix.B && !fix.C) fix.A = review.summary || '전체적으로 더 구체적으로';
    return { ...b, stage: 'collected', rewrites: 1, fix, reviews, costs };
  }
  return { ...b, stage: 'below', status: 'below', reviews, costs, text: report.text, missing: report.missing };
}

async function publishBriefing(b) {
  const report = b.text ? { text: b.text, sources: allowedSources(b).filter((s) => checkRefs(b.text, allowedSources(b)).used.includes(s.ref)) } : finalReport(b);
  const ch0 = splitChapters(report.text)[0] || '';
  const summary = ch0.split('\n').map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').replace(/\[[A-Z]\d{1,3}\]/g, '').replace(/\*\*/g, '').trim()).find(Boolean) || '';
  const post = await publishPost({
    id: `marketing-newbiz-${b.weekKey.toLowerCase()}-briefing`,
    kind: 'briefing',
    title: titleOf(b),
    summary: summary.slice(0, 200),
    body: report.text,
    sources: report.sources,
    author: { department: '마케팅사업부', team: '신사업팀', name: '데이터 분석가 · 팀장 검수' },
    weekKey: b.weekKey,
    link: `/dept/marketing/team/newbiz?week=${b.weekKey}`,
  });
  return { ...b, stage: 'done', status: 'done', text: report.text, postId: post.id, writtenAt: Date.now(), by: '데이터 분석가 · 팀장 검수' };
}

// ── 입구 ────────────────────────────────────────────────────

// ctx: { weekKey, range, briefing(현재 값), members, lastWeekText }
// action: advance(다음 단계 하나) | reset(처음부터) | publish(미달 보고를 대표가 그래도 게시)
export async function advanceBriefing(ctx, action = 'advance') {
  const { period, next } = briefingPeriod(ctx.range);
  const base = { weekKey: ctx.weekKey, period, next, version: 2 };

  if (action === 'reset') return { ...base };
  let b = { ...(ctx.briefing?.version === 2 ? ctx.briefing : {}), ...base };

  if (action === 'publish') {
    if (b.stage !== 'below') throw httpError(400, '미달 보고 상태일 때만 그래도 게시할 수 있어요.');
    return publishBriefing({ ...b, forcedByOwner: true });
  }

  const step = briefingNext(b);
  if (!step) return b;
  if (step === 'data') b = await stageData(b);
  else if (step === 'collect') b = await stageCollect(b);
  else if (step === 'write') b = await stageWrite(b, { members: ctx.members, lastWeekPlan: chapterBody(ctx.lastWeekText || '', 10).slice(0, 3000) });
  else if (step === 'review') b = await stageReview(b, { members: ctx.members });
  b.costUsd = sum(b.costs);
  b.updatedAt = Date.now();
  if (b.stage === 'insufficient' && (b.collectAttempts || 0) >= MAX_COLLECT_ATTEMPTS) b.status = 'insufficient';
  return b;
}
