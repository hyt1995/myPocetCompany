'use client';

// 신사업팀 주간 업무 화면. 단계 카드를 위에서부터 누르거나 [이번 주 한 번에 진행]을 누른다.
// 화면이 단계를 하나씩 서버에 부탁한다 (서버는 혼자 돌지 않는다). 진행 중에는 화면을 켜 둔다.

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatCost, formatTime, Markdown, useApi } from '../../../core/client';
import { blockedReason, BRIEFING_STAGES, briefingNext, MAX_MEETING_ROUNDS, nextSpeaker, OWNER_DECISIONS, STEPS } from '../steps';
import { shortRange, weekKeyOf } from '../week';

const STATUS = {
  collected: { label: '자료 모음 · 글쓰기 전', cls: 'chip' },
  done: { label: '완료', cls: 'chip chip-on' },
  skipped: { label: '건너뜀', cls: 'chip' },
  running: { label: '진행 중', cls: 'chip' },
};
const BRIEFING_BUSY = {
  data: '브리핑: 환율·코인 시세와 핫 검색어 모으는 중… (10~20초)',
  collect: '브리핑: 증시·정치경제·코인/해외판매·검색어 4곳 동시 취재 중… (1~3분)',
  write: '브리핑: 분석가가 2~8장 초안 쓰는 중… (1~2분)',
  lead: '브리핑: 팀장이 핵심 판단·복기·다음 주 시나리오·회사 제안 쓰는 중… (1~2분)',
  review: '브리핑: 팀장이 100점 기준으로 검수 중… (30초~1분)',
};
const isV2 = (b) => b?.version === 2;
// 중간에 멈춘 브리핑인지 (시작은 했고 아직 끝나지 않음)
const briefingMidway = (b) => isV2(b) && Boolean(b.stage) && Boolean(briefingNext(b));
// 연결이 끊기거나 서버 시간 한도로 끊긴 경우만 자동으로 다시 시도한다 (비용 한도·내용 오류는 다시 하지 않음)
const isTransient = (err) => /HTTP 50[234]|Failed to fetch|Load failed|NetworkError|network|fetch/i.test(err?.message || '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 화면이 꺼져 있거나 다른 앱에 가 있으면 돌아올 때까지 기다린다
function whenVisible() {
  if (typeof document === 'undefined' || !document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const on = () => {
      if (!document.hidden) {
        document.removeEventListener('visibilitychange', on);
        resolve();
      }
    };
    document.addEventListener('visibilitychange', on);
  });
}
// 브리핑 카드 상태 표시
function briefingStatus(b) {
  if (!b) return null;
  if (!isV2(b)) return STATUS[b.status] || null;
  const label = BRIEFING_STAGES[b.stage];
  if (!label) return null;
  return { label, cls: b.stage === 'done' ? 'chip chip-on' : 'chip' };
}
const WHO = { planner: 'mkt-planner', analyst: 'mkt-analyst', lead: 'mkt-lead' };
const MAX_MEETING_CALLS = MAX_MEETING_ROUNDS * 3;
const MEETING = STEPS.find((x) => x.id === 'meeting');

export default function WeeklyWork({ members, initialWeek }) {
  const api = useApi();
  const [weekKey, setWeekKey] = useState(initialWeek || weekKeyOf());
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ownerNote, setOwnerNote] = useState('');
  // 회의: 멈춤 신호, 회의 중에 보낸 사장님 말(지금 직원 발언이 끝나면 넣는다), 지금 말하는 직원
  const stopRef = useRef(false);
  const queueRef = useRef([]);
  const meetingRunRef = useRef(false);
  const [queued, setQueued] = useState([]);
  const [speaking, setSpeaking] = useState(null);
  const [meetingRunning, setMeetingRunning] = useState(false);
  const [meetingDraft, setMeetingDraft] = useState('');

  const load = useCallback(
    (key) => {
      setError('');
      return api(`/api/marketing/teams/newbiz/weeks/${key}`)
        .then((d) => {
          setData(d);
          setOwnerNote(d.week.steps.directive?.ownerNote || '');
        })
        .catch((err) => setError(err.message));
    },
    [api],
  );

  useEffect(() => {
    setData(null);
    load(weekKey);
  }, [load, weekKey]);

  // 중간에 멈춘 브리핑(화면을 닫았거나 연결이 끊김)은 화면을 다시 열면 자동으로 이어서 한다
  const [resumedWeek, setResumedWeek] = useState('');
  useEffect(() => {
    if (!data || busy || resumedWeek === data.week.weekKey) return;
    if (!briefingMidway(data.week.steps.briefing)) return;
    setResumedWeek(data.week.weekKey);
    runStep(STEPS[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, busy, resumedWeek]);

  const nameOf = (id) => members[id]?.name || id;

  async function call(stepId, action, extra = {}) {
    const d = await api(`/api/marketing/teams/newbiz/weeks/${weekKey}/steps/${stepId}`, {
      method: 'POST',
      body: JSON.stringify({ action, ...extra }),
    });
    setData(d);
    return d.week;
  }

  // 한 단계를 끝까지: (자료 모으기) → 글쓰기, 회의는 끝날 때까지 발언, 브리핑은 끝날 때까지 다음 단계
  async function runOne(step, week, { restart = false } = {}) {
    let w = week;
    if (step.id === 'briefing') {
      if (restart) w = await call('briefing', 'reset');
      let retries = 0;
      for (let i = 0; i < 14; i += 1) {
        const b = w.steps.briefing;
        const nextStage = briefingNext(isV2(b) ? b : undefined);
        if (!nextStage || (!isV2(b) && b?.status === 'done' && !restart)) break;
        setBusy(BRIEFING_BUSY[nextStage]);
        try {
          await whenVisible();
          w = await call('briefing', 'advance');
          retries = 0;
        } catch (err) {
          // 연결이 끊긴 경우: 서버는 그 단계를 끝냈을 수도 있으니 최신 상태를 다시 읽고 이어서 한다
          if (!isTransient(err) || retries >= 3) throw err;
          retries += 1;
          setBusy(`연결이 끊겨서 다시 이어 가는 중… (${retries}/3)`);
          await sleep(5000);
          await whenVisible();
          const fresh = await api(`/api/marketing/teams/newbiz/weeks/${weekKey}`);
          setData(fresh);
          w = fresh.week;
        }
      }
      return w;
    }
    if (step.id === 'meeting') {
      stopRef.current = false;
      meetingRunRef.current = true;
      setMeetingRunning(true);
      try {
        if (restart) w = await call('meeting', 'reset');
        for (let i = 0; i < MAX_MEETING_CALLS; i += 1) {
          w = await flushOwner(w); // 사장님이 보낸 말부터 넣는다
          if (stopRef.current) break;
          const sp = nextSpeaker(w.steps.meeting);
          if (!sp) break;
          setSpeaking(sp);
          setBusy(`회의 ${sp.round}라운드: ${nameOf(WHO[sp.who])} 발언 중… (30초~1분)`);
          await whenVisible();
          w = await call('meeting', 'turn');
          setSpeaking(null);
        }
        w = await flushOwner(w);
      } finally {
        meetingRunRef.current = false;
        setMeetingRunning(false);
        setSpeaking(null);
        stopRef.current = false;
        if (queueRef.current.length) {
          // 못 보낸 말은 입력칸으로 돌려준다
          setMeetingDraft(queueRef.current.join('\n'));
          queueRef.current = [];
          setQueued([]);
        }
      }
      return w;
    }
    const cur = w.steps[step.id];
    if (step.phases.includes('collect') && (cur?.status !== 'collected' || !cur?.notes?.trim())) {
      setBusy(`${step.label}: 웹에서 자료 모으는 중… (1~2분)`);
      w = await call(step.id, 'collect', { ownerNote });
    }
    setBusy(`${step.label}: ${nameOf(step.who)} 쓰는 중… (1~2분)`);
    return call(step.id, 'write', { ownerNote });
  }

  // 회의 중에 쌓인 사장님 말을 차례로 저장한다
  async function flushOwner(w) {
    let cur = w;
    while (queueRef.current.length) {
      cur = await call('meeting', 'say', { text: queueRef.current[0] });
      queueRef.current = queueRef.current.slice(1);
      setQueued(queueRef.current);
    }
    return cur;
  }

  async function guard(fn) {
    setError('');
    try {
      return await fn();
    } catch (err) {
      setError(err.message);
      return undefined;
    } finally {
      setBusy('');
    }
  }

  const runStep = (step, opts) =>
    guard(async () => {
      await runOne(step, data.week, opts);
    });

  // 사장님 회의 발언: 회의 중이면 지금 직원 말이 끝난 뒤 넣고, 회의가 쉬고 있으면 넣고 바로 이어서 회의한다
  const sayInMeeting = (text) => {
    const t = text.trim();
    if (!t) return;
    queueRef.current = [...queueRef.current, t];
    setQueued(queueRef.current);
    setMeetingDraft('');
    if (!meetingRunRef.current) runStep(MEETING);
  };

  const pauseMeeting = () => {
    stopRef.current = true;
    setBusy('지금 말하는 직원까지만 하고 멈춰요…');
  };

  // 초기화: 이 단계 결과만 지운다
  const resetStep = (step) =>
    guard(async () => {
      const extra = step.id === 'report' ? '\n(회사 게시판에 올라간 글은 그대로 남아요)' : '';
      if (!window.confirm(`'${step.label}' 결과를 지우고 처음 상태로 돌릴까요?\n쓴 AI 비용 기록은 그대로 남아요.${extra}`)) return;
      setBusy(`${step.label} 초기화 중…`);
      await call(step.id, 'reset');
    });

  // 팀장 지시를 사장님 수정 지시대로 고친다 (심층 조사는 고친 지시로 다시)
  const reviseDirective = (note) =>
    guard(async () => {
      const hasDeep = data.week.steps.deep && Object.keys(data.week.steps.deep).length > 0;
      const warn = hasDeep ? '\n지금 심층 조사 결과는 지워지고, 고친 지시로 다시 조사해요.' : '';
      if (!window.confirm(`팀장 지시를 이 수정 지시대로 고칠까요?${warn}`)) return false;
      setBusy('팀장이 사장님 수정 지시대로 지시를 고치는 중… (1~2분)');
      await call('directive', 'revise', { reviseNote: note });
      return true;
    });

  const publishAnyway = () =>
    guard(async () => {
      setBusy('미달 보고서를 게시판에 올리는 중…');
      await call('briefing', 'publish');
    });

  const runAll = () =>
    guard(async () => {
      if (!window.confirm('이번 주 업무를 처음부터 끝까지 진행할까요?\n약 5~10분, AI 비용 약 $0.6~1 (화면을 켜 두세요)')) return;
      let w = data.week;
      for (const step of STEPS) {
        const cur = w.steps[step.id];
        const st = cur?.status;
        if (step.id === 'briefing') {
          if (st === 'done' || (isV2(cur) && !briefingNext(cur))) continue;
        } else if (st === 'done' || st === 'skipped' || blockedReason(step.id, w)) continue;
        w = await runOne(step, w);
      }
    });

  // 대표가 오늘만 AI 비용 한도를 늘린다 (쓴 돈 기록은 그대로)
  const extendToday = () =>
    guard(async () => {
      if (!window.confirm('오늘만 AI 비용 한도를 $1 늘릴까요?\n(약 1,400원. 쓴 돈 기록은 그대로 남아요)')) return;
      setBusy('한도를 늘리는 중…');
      const r = await api('/api/ai-budget', { method: 'POST', body: JSON.stringify({ addUsd: 1 }) });
      setData((d) => (d ? { ...d, spend: r.spend } : d));
    });

  const decide = (decision, memo) =>
    guard(async () => {
      setBusy('결정을 저장하는 중…');
      await call('report', 'decide', { decision, memo });
    });

  const refLinks = useMemo(() => {
    const out = {};
    for (const s of Object.values(data?.week.steps || {})) for (const src of s.sources || []) out[src.ref] = src.url;
    return out;
  }, [data]);

  if (!data) return error ? <p className="msg error">{error}</p> : <p className="hint">불러오는 중…</p>;

  const { week, spend, currentWeek } = data;
  const r = week.range;
  const doneCount = STEPS.filter((s) => ['done', 'skipped'].includes(week.steps[s.id]?.status)).length;

  return (
    <section className="panel">
      <div className="section-head">
        <h2>주간 업무</h2>
        <span className="hint">
          {doneCount}/{STEPS.length} 완료
        </span>
      </div>

      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <button type="button" className="secondary" disabled={!!busy} onClick={() => setWeekKey(r.prevKey)}>
          ◀ 지난주
        </button>
        <strong>
          {week.weekKey} ({shortRange(r.monday, r.sunday)})
        </strong>
        <button
          type="button"
          className="secondary"
          disabled={!!busy || week.weekKey >= currentWeek}
          onClick={() => setWeekKey(r.nextKey)}
        >
          다음 주 ▶
        </button>
      </div>

      {spend && (
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="hint">
            오늘 AI 비용 ${spend.spentUsd.toFixed(3)} / 하루 한도 ${spend.limitUsd}
            {spend.extraUsd ? ` (기본 $${spend.baseLimitUsd} + 오늘 +$${spend.extraUsd})` : ''}
          </span>
          {spend.baseLimitUsd > 0 && (
            <button type="button" className="secondary" disabled={!!busy} onClick={extendToday}>
              오늘만 한도 +$1
            </button>
          )}
        </div>
      )}

      <button type="button" disabled={!!busy} onClick={runAll} style={{ width: '100%', marginTop: 8 }}>
        {doneCount === STEPS.length ? '이번 주 업무 끝 ✓' : '이번 주 한 번에 진행'}
      </button>
      {busy && (
        <p className="msg">
          {busy}
          <br />
          <span className="hint">화면을 끄거나 다른 앱으로 가면 잠깐 멈출 수 있어요. 돌아오면 자동으로 이어서 해요.</span>
        </p>
      )}
      {error && <p className="msg error">{error}</p>}

      <div className="member-list" style={{ marginTop: 12 }}>
        {STEPS.map((step, i) => (
          <StepCard
            key={step.id}
            n={i + 1}
            step={step}
            week={week}
            busy={!!busy}
            who={step.who === 'team' ? '팀 전체' : nameOf(step.who)}
            refLinks={refLinks}
            ownerNote={ownerNote}
            setOwnerNote={setOwnerNote}
            onRun={(opts) => runStep(step, opts)}
            onReset={() => resetStep(step)}
            onRevise={reviseDirective}
            onPublishAnyway={publishAnyway}
            onDecide={decide}
            meetingProps={
              step.id === 'meeting'
                ? {
                    speaking,
                    running: meetingRunning,
                    queued,
                    draft: meetingDraft,
                    setDraft: setMeetingDraft,
                    onSay: sayInMeeting,
                    onPause: pauseMeeting,
                    nameOfWho: (who) => nameOf(WHO[who]),
                  }
                : null
            }
          />
        ))}
      </div>
    </section>
  );
}

function StepCard({ n, step, week, busy, who, refLinks, ownerNote, setOwnerNote, onRun, onReset, onRevise, onPublishAnyway, onDecide, meetingProps }) {
  const s = week.steps[step.id] || {};
  const blocked = blockedReason(step.id, week);
  const status = step.id === 'briefing' ? briefingStatus(s) : STATUS[s.status];
  const cost = step.id === 'meeting' ? (s.turns || []).reduce((a, t) => a + (t.costUsd || 0), 0) : s.costUsd ?? s.collectCostUsd;

  let runLabel = '실행';
  let restart = false;
  if (step.id === 'briefing') {
    // 중간에 멈춘 상태여도 [실행] 한 번이면 끝까지 이어서 한다
    const nextStage = briefingNext(isV2(s) ? s : undefined);
    if (s.status === 'done' || (isV2(s) && !nextStage)) {
      runLabel = '다시 하기';
      restart = true;
    }
  } else if (s.status === 'collected' && s.notes?.trim()) runLabel = '이어서 쓰기';
  else if (s.status === 'done') {
    runLabel = '다시 하기';
    restart = step.id === 'meeting';
  } else if (step.id === 'meeting') runLabel = s.turns?.length ? '회의 계속' : '회의 시작';

  // 결과가 있으면 [초기화]. 팀장 지시가 나온 뒤에는 [다시 하기] 대신 '수정 지시'로 고친다 (처음부터는 초기화 후 실행).
  const hasResult = Object.keys(s).length > 0 && s.status !== 'skipped';
  const canRun = !blocked && s.status !== 'skipped' && !(step.id === 'directive' && s.status === 'done');

  function run() {
    const redo = restart || (step.id !== 'briefing' && s.status === 'done');
    if (redo && !window.confirm(`'${step.label}'을(를) 다시 할까요? 지금 결과는 새 결과로 바뀌어요.`)) return;
    onRun({ restart });
  }

  return (
    <div className="member-card">
      <div className="member-card-top">
        <span className="member-name">
          {n}. {step.label}
        </span>
        {status ? <span className={status.cls}>{status.label}</span> : <span className="chip">대기</span>}
      </div>
      <p className="hint">
        {who} · {step.desc}
      </p>

      {step.id === 'directive' && s.status !== 'done' && (
        <label className="ask">
          <span className="hint">사장님(감사) 지시 (선택) — 팀장이 반드시 반영해요</span>
          <textarea
            rows={3}
            placeholder="예: 일본 선크림 말고 동남아 쪽을 더 봐 줘 / 단가 5만 원 이상만"
            value={ownerNote}
            onChange={(e) => setOwnerNote(e.target.value)}
          />
        </label>
      )}

      <div className="chips">
        {s.decision && <span className="chip">결정: {s.decision}</span>}
        {s.verdict && <span className="chip">판정: {s.verdict}</span>}
        {s.searches ? <span className="chip">웹 검색 {s.searches}번</span> : null}
        {s.sources?.length ? <span className="chip">출처 {s.sources.length}개</span> : null}
        {cost ? <span className="chip">{formatCost(cost)}</span> : null}
        {(s.writtenAt || s.collectedAt || s.endedAt) && (
          <span className="chip">{formatTime(s.writtenAt || s.endedAt || s.collectedAt)}</span>
        )}
      </div>

      {s.invalidRefs?.length > 0 && (
        <p className="msg error">출처 목록에 없는 번호 {s.invalidRefs.join(', ')} 를 '[출처 없음]'으로 바꿨어요. 그 부분은 믿지 마세요.</p>
      )}

      {blocked && s.status !== 'skipped' && <p className="hint">{blocked}</p>}
      {(canRun || hasResult) && (
        <div className="row">
          {canRun && (
            <button type="button" disabled={busy} onClick={run}>
              {runLabel}
            </button>
          )}
          {hasResult && (
            <button type="button" className="secondary" disabled={busy} onClick={onReset}>
              초기화
            </button>
          )}
        </div>
      )}

      {step.id === 'directive' && s.status === 'done' && <DirectiveRevise directive={s} busy={busy} onRevise={onRevise} />}

      {step.id === 'briefing' && isV2(s) && <BriefingDetail b={s} busy={busy} onPublishAnyway={onPublishAnyway} />}

      {step.id === 'meeting' && meetingProps && (!blocked || s.turns?.length > 0) && (
        <MeetingRoom meeting={s} canSay={!blocked && (!busy || meetingProps.running)} refLinks={refLinks} {...meetingProps} />
      )}

      {s.text && (
        <details open={step.id === 'report'}>
          <summary>결과 보기</summary>
          <Markdown text={s.text} refLinks={refLinks} />
          {s.writeInfo?.cut && (
            <p className="muted small" style={{ color: 'var(--danger, #c0392b)' }}>
              글이 길어서 끝부분이 잘렸어요 (이어 쓰기 후에도). [다시 하기]로 다시 쓰게 할 수 있어요.
            </p>
          )}
          {s.postId && (
            <Link href={`/board/${s.postId}`} className="enter">
              회사 게시판에서 보기 →
            </Link>
          )}
        </details>
      )}

      {s.notes && (
        <details>
          <summary>모은 자료 (웹 검색 메모)</summary>
          <p className="result-output">{s.notes}</p>
        </details>
      )}

      {s.sources?.length > 0 && (
        <details>
          <summary>출처 {s.sources.length}개</summary>
          <ol style={{ paddingLeft: 20, fontSize: 13, lineHeight: 1.6 }}>
            {s.sources.map((src) => (
              <li key={src.ref} style={{ wordBreak: 'break-all' }}>
                <strong>[{src.ref}]</strong>{' '}
                <a href={src.url} target="_blank" rel="noreferrer">
                  {src.title}
                </a>
              </li>
            ))}
          </ol>
        </details>
      )}

      {step.id === 'report' && s.status === 'done' && <OwnerDecision report={s} busy={busy} onDecide={onDecide} />}
    </div>
  );
}

// 팀장 지시가 나온 뒤: 사장님 수정 지시 → 지금 지시를 고쳐서 다시 뽑는다
function DirectiveRevise({ directive, busy, onRevise }) {
  const [note, setNote] = useState('');
  const revisions = directive.revisions || [];
  async function submit() {
    if (await onRevise(note.trim())) setNote('');
  }
  return (
    <div className="ask" style={{ marginTop: 10 }}>
      <span className="hint">사장님 수정 지시 — 지금 나온 지시를 이 말대로 고쳐서 다시 뽑아요. (처음부터 새로 쓰려면 [초기화] 후 [실행])</span>
      {directive.ownerNote && <p className="hint">처음 사장님 지시: {directive.ownerNote}</p>}
      <textarea
        rows={3}
        placeholder="예: 2번 신호는 빼고, 1번은 일본 말고 미국 가격으로 알아 와 / 질문에 경쟁 판매자 수 추가"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="row">
        <button type="button" disabled={busy || !note.trim()} onClick={submit}>
          수정해서 다시 뽑기
        </button>
      </div>
      {revisions.length > 0 && (
        <details>
          <summary>수정 지시 기록 ({revisions.length})</summary>
          <ol className="hint" style={{ paddingLeft: 18 }}>
            {revisions.map((r) => (
              <li key={r.at}>
                {r.note} · {formatTime(r.at)}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

// 회의실: 카톡처럼 발언이 끝나는 대로 말풍선이 올라온다. 사장님은 언제든 멈추고 말할 수 있다.
function MeetingRoom({ meeting, speaking, running, queued, draft, setDraft, canSay, onSay, onPause, nameOfWho, refLinks }) {
  const turns = meeting?.turns || [];
  const endRef = useRef(null);
  useEffect(() => {
    if (running || queued.length) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [turns.length, speaking, queued.length, running]);

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ maxHeight: '65vh', overflowY: 'auto', background: '#b2c7d9', borderRadius: 12, padding: '8px 10px' }}>
        {turns.length === 0 && !speaking && queued.length === 0 && (
          <p style={{ color: '#333', fontSize: 13, margin: '6px 0' }}>
            아직 회의 전이에요. [회의 시작]을 누르거나, 아래에 먼저 한마디 남기면 그걸 듣고 회의를 시작해요.
          </p>
        )}
        {turns.map((t, i) => (
          <Bubble key={`${t.at}-${i}`} t={t} refLinks={refLinks} />
        ))}
        {queued.map((q, i) => (
          <Bubble key={`q${i}`} t={{ who: 'owner', text: q, pending: true }} refLinks={refLinks} />
        ))}
        {speaking && (
          <p style={{ color: '#333', fontSize: 13, margin: '8px 0' }}>
            {nameOfWho(speaking.who)} 입력 중… ({speaking.round}라운드)
          </p>
        )}
        <div ref={endRef} />
      </div>

      {meeting?.capped && (
        <p className="hint">회의는 최대 {MAX_MEETING_ROUNDS}라운드라 직원들은 더 답하지 않아요. 사장님 말은 회의록과 주간 보고서에 들어가요.</p>
      )}
      {running && (
        <button type="button" className="secondary" onClick={onPause} style={{ width: '100%', marginTop: 6 }}>
          ⏸ 멈추기 (지금 말하는 직원까지만 하고 멈춰요)
        </button>
      )}
      <div className="row" style={{ marginTop: 6, alignItems: 'flex-end' }}>
        <textarea
          rows={2}
          style={{ flex: 1 }}
          placeholder="회의에 한마디 (예: 단가가 너무 낮아. 5만 원 이상으로 다시 봐)"
          value={draft}
          disabled={!canSay}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="button" disabled={!canSay || !draft.trim()} onClick={() => onSay(draft)}>
          보내기
        </button>
      </div>
      <p className="hint">
        회의 중에 보내면 지금 직원 말이 끝난 뒤 바로 들어가고, 다음 직원이 사장님 말에 먼저 답해요. 판정이 난 뒤에 말하면 한 라운드 더 해요. (AI 발언 1번 약 $0.02~0.04)
      </p>
    </div>
  );
}

function Bubble({ t, refLinks }) {
  const mine = t.who === 'owner';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', margin: '8px 0' }}>
      {!mine && (
        <span style={{ fontSize: 12, color: '#333', marginBottom: 2 }}>
          {t.name} · {t.round}라운드
        </span>
      )}
      <div
        style={{
          maxWidth: '88%',
          background: mine ? '#fee500' : '#fff',
          color: '#111',
          borderRadius: 12,
          padding: '4px 10px',
          fontSize: 14,
          opacity: t.pending ? 0.6 : 1,
          wordBreak: 'break-word',
        }}
      >
        <Markdown text={t.text} refLinks={refLinks} />
        {t.verdict && <p style={{ margin: '4px 0', fontWeight: 700 }}>판정: {t.verdict}</p>}
      </div>
      <span style={{ fontSize: 11, color: '#444', marginTop: 2 }}>{t.pending ? '보내는 중…' : formatTime(t.at)}</span>
    </div>
  );
}

function OwnerDecision({ report, busy, onDecide }) {
  const [memo, setMemo] = useState(report.ownerDecision?.memo || '');
  const current = report.ownerDecision;
  return (
    <div className="ask" style={{ marginTop: 10 }}>
      <strong>사장님(감사) 결정</strong>
      {current && (
        <p className="hint">
          {OWNER_DECISIONS[current.decision]} · {formatTime(current.at)}
          {current.memo ? ` · ${current.memo}` : ''}
        </p>
      )}
      <textarea rows={2} placeholder="메모 (선택): 이유, 다음 주에 볼 것" value={memo} onChange={(e) => setMemo(e.target.value)} />
      <div className="row">
        {Object.entries(OWNER_DECISIONS).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={key === 'approve' ? '' : 'secondary'}
            disabled={busy}
            onClick={() => onDecide(key, memo)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hint">결정은 게시판의 보고서에도 붙어요. 승인해도 밖으로 나가는 일(게시·발송·결제)은 따로 승인해야 해요.</p>
    </div>
  );
}

// 월요일 브리핑 카드의 진행 정보: 검수 점수, 미달 보고, 자료 부족, 취재 기록
function BriefingDetail({ b, busy, onPublishAnyway }) {
  const last = b.reviews?.[b.reviews.length - 1];
  const log = b.collectLog;
  return (
    <>
      {last && (
        <p className="hint">
          팀장 검수 {last.score === null ? '(채점표를 읽지 못해 통과 처리)' : `${last.score}/100`}
          {b.reviews.length > 1 ? ` · 다시 쓴 뒤 점수 (처음 ${b.reviews[0].score ?? '?'}점)` : ''}
          {last.summary ? ` · ${last.summary}` : ''}
        </p>
      )}
      {b.stage === 'below' && (
        <div className="msg error">
          <p style={{ margin: 0 }}>미달 보고: 다시 써도 80점이 안 돼서 게시판에 올리지 않았어요.</p>
          <button type="button" className="secondary" disabled={busy} onClick={onPublishAnyway} style={{ marginTop: 8 }}>
            그래도 게시하기
          </button>
        </div>
      )}
      {b.stage === 'insufficient' && (
        <div className="msg error">
          <p style={{ margin: 0 }}>자료가 부족해서 글을 쓰지 않았어요 (AI 집필 비용 없음).</p>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {(b.insufficient || []).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      {(log || b.data?.errors?.length > 0) && (
        <details>
          <summary>취재 기록</summary>
          <ul className="hint" style={{ paddingLeft: 18 }}>
            {log && <li>웹 검색 {log.searches}번 · 출처 {b.sources?.length || 0}개 · 사건 카드 {b.cards?.events?.length || 0}개</li>}
            {log?.dropped && (
              <li>
                버린 카드: 출처 없음 {log.dropped.noSource} · 기간 밖 {log.dropped.outOfRange} · 형식 틀림 {log.dropped.badFormat}
              </li>
            )}
            {b.data?.trends && (
              <li>
                핫 검색어 기록: {b.data.trends.days}일 · {b.data.trends.snapshots || 0}번 (없으면 웹 검색으로 대신)
              </li>
            )}
            {(log?.failed || []).map((f) => (
              <li key={f}>취재 실패: {f}</li>
            ))}
            {(log?.parseFailed || []).map((f) => (
              <li key={f}>형식을 못 읽은 취재: {f}</li>
            ))}
            {(b.data?.errors || []).map((e) => (
              <li key={e}>시세 실패: {e}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
