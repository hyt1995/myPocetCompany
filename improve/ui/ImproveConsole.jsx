'use client';

// 매일 개선 루프 본문. 열 때 한 번 읽는다 (주기적으로 읽지 않음).
// 카드: 버튼이 위, 그 밑에 문제 → 바꿀 내용 → 예상 효과 (숫자는 프로그램 계산).

import { useCallback, useEffect, useState } from 'react';
import { CAUSES, KINDS, LOOKBACK_DAYS, STATUS } from '../protocol.mjs';
import { MARKET_PATH, STOCKS_PATH, formatTime, useApi } from '../core/client';

const won = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x).toLocaleString('ko-KR')}원`);
const pct = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%`);
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');

function CardBody({ c }) {
  return (
    <>
      <p style={{ fontWeight: 700, margin: '8px 0 4px' }}>
        <span className="badge">{KINDS[c.kind]}</span> {c.title}
      </p>
      <p className="hint" style={{ margin: '4px 0' }}>
        <b>문제</b> · {c.problem}
      </p>
      <div className="hint" style={{ margin: '4px 0' }}>
        <b>바꿀 내용</b>
        <ul style={{ paddingLeft: 18, margin: '2px 0' }}>
          {(c.change || []).map((x, i) => (
            <li key={i}>
              {x.label}: {x.from != null ? `${x.from} → ` : ''}
              <b>{x.to}</b>
            </li>
          ))}
        </ul>
      </div>
      <div className="hint" style={{ margin: '4px 0' }}>
        <b>예상 효과</b>
        <ul style={{ paddingLeft: 18, margin: '2px 0' }}>
          {(c.effect || []).map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </div>
      {c.describe?.length ? (
        <details>
          <summary className="hint">승인하면 프로그램이 할 일 (새 규칙표)</summary>
          <ul style={{ paddingLeft: 18 }}>
            {c.describe.map((d, i) => (
              <li key={i} className="hint">
                {d}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="hint" style={{ margin: '4px 0 0' }}>
        {formatTime(c.createdAt)} 분석
      </p>
    </>
  );
}

const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// 장중 기록으로 다시 돌려 보기 + 놓친 기회 (안 산 후보가 목표 이익만큼 오른 것)
function ReplayLine({ x }) {
  const ms = x.missed;
  return (
    <div className="hint" style={{ margin: '2px 0' }}>
      다시 돌려 보기 ({x.days}일): 거래 {x.trades} · <span className={cls(x.pnl)}>{won(x.pnl)}</span>
      {x.fidelity ? ` · 실제와 ${x.fidelity.pct}% 일치` : ''}
      {ms?.looked ? (
        <details>
          <summary>
            놓친 기회 {ms.missed}개 (안 산 {ms.looked}개 중 +{ms.target}% 이상 오른 것)
          </summary>
          <ul style={{ paddingLeft: 18, margin: '2px 0' }}>
            {ms.byReason.map((b) => (
              <li key={b.reason}>
                {b.reason}: {b.missed}/{b.looked}
              </li>
            ))}
            {ms.top.map((t) => (
              <li key={`${t.day}${t.symbol}`}>
                {t.day.slice(5)} {hm(t.firstAt)} {t.name} — 최고 <span className="up">+{t.maxUpPct}%</span>, 마감 <span className={cls(t.closePct)}>{pct(t.closePct)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export default function ImproveConsole() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => setData(await api('/api/improve')), [api]);
  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, [load]);

  const post = async (label, body, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(label);
    setErr('');
    setMsg('');
    try {
      const r = await api('/api/improve', { method: 'POST', body: JSON.stringify(body) });
      if (r.requested) setMsg(r.message);
      else if (r.result?.message) setMsg(r.result.message);
      else if (r.status) setMsg(STATUS[r.status] || r.status);
      await load();
    } catch (e) {
      setErr(e.message);
      await load().catch(() => {});
    } finally {
      setBusy('');
    }
  };

  if (!data) return <p className="hint">{err || '불러오는 중…'}</p>;
  const run = data.lastRun;
  const agent = data.agent;

  return (
    <>
      {msg ? <p className="msg">{msg}</p> : null}
      {err ? <p className="msg error">{err}</p> : null}

      <section className="panel">
        <div className="section-head">
          <h2>결정 기다리는 카드 {data.open.length}장</h2>
        </div>
        {!data.open.length ? <p className="hint">지금은 없어요. 거래가 쌓이거나(직원당 20번 이상) 장중 기록이 5일 모이면 전략 수정 제안이 나와요.</p> : null}
        {data.open.map((c) => (
          <div key={c.id} className="panel" style={{ padding: 12, margin: '10px 0' }}>
            <div className="row">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => post(c.id, { action: 'decide', id: c.id, decision: 'approve' }, `승인할까요?\n${c.title}\n(${c.kind === 'dev' ? '다음 개발 세션이 만들어요' : '모의매매·조사 설정에 바로 적용돼요'})`)}
              >
                {busy === c.id ? '처리 중…' : '승인'}
              </button>
              <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => post(c.id, { action: 'decide', id: c.id, decision: 'reject' })}>
                거절
              </button>
            </div>
            <CardBody c={c} />
          </div>
        ))}
      </section>

      {data.devApproved.length ? (
        <section className="panel">
          <div className="section-head">
            <h2>승인된 개발 (06:00·19:00 개발 세션이 만드는 중)</h2>
          </div>
          {data.devApproved.map((c) => (
            <div key={c.id} style={{ margin: '8px 0' }}>
              <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => post(c.id, { action: 'decide', id: c.id, decision: 'done' }, '만들어져서 머지까지 했나요? 완료로 바꿀까요?')}>
                완료 처리
              </button>
              <CardBody c={c} />
            </div>
          ))}
        </section>
      ) : null}

      <section className="panel">
        <div className="section-head">
          <h2>주식 직원 (지난 {LOOKBACK_DAYS}일, 모의)</h2>
          <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => post('run', { action: 'run' })}>
            {busy === 'run' ? '요청 중…' : '지금 분석'}
          </button>
        </div>
        {!run ? <p className="hint">아직 분석 기록이 없어요. 노트북 mpc-improve 가 장 운영일 15:40 에 하거나, [지금 분석]을 누르면 노트북이 계산해요 (AI 를 안 써서 비용 0).</p> : null}
        {run ? (
          <p className="hint">
            {formatTime(run.at)} 분석 · 거래 {run.tradesWeek}번{run.source ? ` · 원자료 노트북 파일 (기록 ${run.source.days}일 · 체결 ${run.source.trades}건)` : ''}
          </p>
        ) : null}
        <p className="hint">
          노트북 mpc-improve: {agent ? `마지막 분석 ${agent.lastRun ? formatTime(agent.lastRun.at) : '-'} · 디지스트 ${formatTime(agent.lastDigestAt)}` : '아직 소식 없음 (노트북에서 켜야 해요)'}
          {agent?.errors?.length ? ` · 최근 오류: ${agent.errors[0].where} — ${agent.errors[0].message}` : ''}
        </p>
        {(run?.members || []).map((m) => (
          <div key={m.memberId} style={{ borderTop: '1px solid var(--line, #eee)', padding: '8px 0' }}>
            <p style={{ margin: 0, fontWeight: 700 }}>
              {m.name} <span className="hint">v{m.rulesVersion}{m.active ? '' : ' · 꺼짐'}</span>
            </p>
            <p className="hint" style={{ margin: '2px 0' }}>
              거래 {m.trades} · 승률 {m.winRate == null ? '-' : `${m.winRate}%`} · 손익 <span className={cls(m.pnl)}>{won(m.pnl)}</span> · 전체 수익률 <span className={cls(m.returnPct)}>{pct(m.returnPct)}</span>
            </p>
            {m.replay ? <ReplayLine x={m.replay} /> : null}
            {m.causes.length ? (
              <ul style={{ paddingLeft: 18, margin: '2px 0' }}>
                {m.causes.map((c) => (
                  <li key={c.key} className="hint">
                    {m.repeated.includes(c.key) ? '🔁 ' : ''}
                    {c.label} {c.count}번 ({won(c.pnl)}) — {CAUSES[c.key]?.hint}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
        {run?.blockers?.length ? (
          <details>
            <summary className="hint">마지막 장 운영일에 못 산·안 산 이유</summary>
            <ul style={{ paddingLeft: 18 }}>
              {run.blockers.map((b) => (
                <li key={b.memberId} className="hint">
                  {b.name} ({b.day}, 판단 {b.ticks}번): {[...b.notes, ...b.skipped].map((x) => `${x.k} ${x.n}`).join(' · ') || '-'}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <div className="row" style={{ marginTop: 8 }}>
          <a className="enter" href={STOCKS_PATH} style={{ margin: 0, flex: 1, textAlign: 'center' }}>
            국내 주식 매매 →
          </a>
          <a className="enter" href={MARKET_PATH} style={{ margin: 0, flex: 1, textAlign: 'center' }}>
            시장 현황판 →
          </a>
        </div>
      </section>

      {data.decided.length ? (
        <details className="panel">
          <summary style={{ fontWeight: 700 }}>지난 카드 {data.decided.length}</summary>
          {data.decided.map((c) => (
            <div key={c.id} style={{ margin: '8px 0' }}>
              <span className="badge">{STATUS[c.status] || c.status}</span>
              {c.result?.message ? <span className="hint"> {c.result.message}</span> : null}
              {c.error ? <span className="hint"> {c.error}</span> : null}
              <CardBody c={c} />
            </div>
          ))}
        </details>
      ) : null}

      <details className="panel">
        <summary className="hint">어떻게 동작하나요</summary>
        <ul style={{ paddingLeft: 18 }} className="hint">
          <li>장 운영일 15:40 (한국 시간) 노트북 mpc-improve 가 지난 모의 거래를 보고 손실 원인을 나눠요: {Object.values(CAUSES).map((c) => c.label).join(', ')}. 원자료(장중 기록·모의 체결 14일)는 노트북 파일에 있어요.</li>
          <li>전략 수정 카드: "그 조건이었다면 안 샀을 거래"를 지난 기록에서 빼 본 숫자(직원당 거래 20번 이상), 또는 장중 기록(5분 가격)으로 규칙표를 바꿔 다시 돌려 본 숫자(기록 5일 이상 — 사기·팔기 조건 둘 다). 더 많이 좋아지는 한 장만.</li>
          <li>놓친 기회: 직원이 살펴보고 안 산 종목 중 그날 목표 이익만큼 오른 것. 어떤 이유로 안 샀는지 같이 세요.</li>
          <li>시장조사 수정 카드: 조사 설정 새 버전 (시장 현황판). 개발 필요 카드: 승인하면 다음 개발 세션(06:00·19:00)이 만들어요.</li>
          <li>하루 최대 3장. 3일 지나면 만료, 거절한 것과 같은 제안은 7일 동안 다시 안 내요. 실제 주문에는 아무 영향이 없어요.</li>
          <li>
            디지스트(개발 세션용 읽기 전용 요약, 토큰 없음): <a href="/api/improve/digest">/api/improve/digest</a> — 노트북이 분석 때·05:50·18:40·카드 결정 뒤에 새로 만들어요.
          </li>
        </ul>
      </details>
    </>
  );
}
