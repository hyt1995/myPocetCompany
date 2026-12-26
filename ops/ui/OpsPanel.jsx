'use client';

// 노트북 관리 버튼들. 열 때 상태를 한 번 읽고, 버튼을 누른 뒤에는 결과가 나올 때까지만 3초마다 확인한다.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ACTIONS, DEPLOY_BRANCH, STATUS_LABELS, laptopBehind } from '../protocol.mjs';
import { formatTime, useApi } from '../core/client';

const POLL_MS = 3000;
const LONG_ACTIONS = ['update', 'rollback', 'switch_main']; // npm install 이 들 수 있어 오래 기다린다
const FINAL = ['done', 'failed', 'rejected'];
const APP_NAMES = { 'mpc-coin': '코인 매매 (업비트)', 'mpc-worker': '예전 코인 (바이낸스)', 'mpc-market': '시장 현황판 수집', 'mpc-stock': '주식 매매', 'mpc-improve': '매일 개선' };

const APP_STATUS = { online: '켜짐', stopped: '꺼짐', errored: '오류', launching: '켜는 중', not_found: '아직 안 켬 ([켜기]로 처음 켜기)' };

export default function OpsPanel() {
  const api = useApi();
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(null); // 지금 보고 있는 명령
  const [waiting, setWaiting] = useState(false);
  const alive = useRef(true);

  const load = useCallback(() => {
    return api('/api/ops')
      .then((d) => {
        if (alive.current) setOverview(d);
      })
      .catch((e) => alive.current && setError(e.message));
  }, [api]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  async function press(action, app) {
    const def = ACTIONS[action];
    if (def.confirm && !window.confirm(app ? `${def.confirm}\n\n대상: ${app}` : def.confirm)) return;
    setError('');
    setWaiting(true);
    try {
      const { command } = await api('/api/ops', {
        method: 'POST',
        body: JSON.stringify({ action, args: app ? { app } : {} }),
      });
      setCurrent(command);
      const deadline = Date.now() + (LONG_ACTIONS.includes(action) ? 6 * 60_000 : 90_000);
      let c = command;
      while (alive.current && !FINAL.includes(c.status) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        c = (await api(`/api/ops/${command.id}`)).command;
        if (alive.current) setCurrent(c);
      }
      if (!FINAL.includes(c.status)) {
        setError(
          c.status === 'pending'
            ? '노트북이 명령을 받지 않았어요. 노트북·관리 프로그램(mpc-ops)이 켜져 있는지 확인하세요. (5분 지나면 이 명령은 무효)'
            : '아직 실행 중이에요. 잠시 뒤 [상태 보기]로 확인하세요.',
        );
      }
      await load();
    } catch (e) {
      if (alive.current) setError(e.message);
    } finally {
      if (alive.current) setWaiting(false);
    }
  }

  if (!overview && !error) return <p className="hint">불러오는 중…</p>;

  const agent = overview?.agent;
  const apps = (agent?.apps || []).filter((a) => (agent?.managed || []).includes(a.name));
  const selfApp = (agent?.apps || []).find((a) => a.name === agent?.selfName);
  const canPress = overview?.signingReady && !waiting;

  return (
    <div>
      {error && <p className="msg error">{error}</p>}

      {overview && !overview.signingReady && (
        <p className="msg error">
          Vercel 에 서명키(COMMAND_SIGNING_SECRET, 실제 주문과 같은 키)가 없어서 버튼이 꺼져 있어요. 넣은 뒤 Redeploy 하세요.
        </p>
      )}

      {!agent ? (
        <p className="msg">
          노트북 관리 프로그램(mpc-ops)이 아직 한 번도 연결되지 않았어요. 노트북에서 설치해 주세요 (ops/README.md).
        </p>
      ) : (
        <>
          <p>
            <span className={`chip ${agent.online ? 'chip-on' : 'chip-bad'}`}>{agent.online ? '노트북 연결됨' : '노트북 연결 안 됨'}</span>{' '}
            <small className="hint">마지막 신호 {agent.lastSeenAt ? formatTime(agent.lastSeenAt) : '-'}</small>
          </p>
          <p className="hint">
            브랜치 <b>{agent.branch || '-'}</b> · 버전 {agent.commit || '-'}
            {selfApp && ` · 관리 프로그램 ${APP_STATUS[selfApp.status] || selfApp.status}`}
          </p>
          {(agent.apps || []).some((a) => a.name === 'pm2' && a.status === 'error') && (
            <p className="msg error">노트북에서 pm2 를 실행하지 못했어요. ops/agent/.env 의 PM2_BIN 경로를 확인하세요.</p>
          )}
          {!agent.signingReady && <p className="msg error">노트북 ops/agent/.env 에 서명키가 없어요. 사이트와 같은 값을 넣고 mpc-ops 를 재시작하세요.</p>}
          {agent.branch && agent.branch !== DEPLOY_BRANCH && (
            <p className="msg">
              노트북이 {DEPLOY_BRANCH} 가 아닌 <b>{agent.branch}</b> 에 있어요. 업데이트는 {DEPLOY_BRANCH} 만 받아요.
            </p>
          )}
          {laptopBehind(overview?.site, agent) && (
            <p className="msg error">
              노트북 코드(<b>{String(agent.commit).split(' ')[0]}</b>)가 사이트({DEPLOY_BRANCH} <b>{overview.site.commit}</b>)보다 예전이에요.
              머지한 기능이 노트북에서는 아직 안 돌아요 → 아래 [업데이트] 를 눌러 주세요. (눌렀는데도 이 줄이 남으면 [상태 보기]·결과의 이유를 확인)
            </p>
          )}

          <div className="result-actions">
            <button type="button" className="secondary" disabled={!canPress} onClick={() => press('status')}>
              상태 보기
            </button>
            <button type="button" disabled={!canPress} onClick={() => press('update')}>
              업데이트
            </button>
            <button type="button" className="secondary" disabled={!canPress} onClick={() => press('rollback')}>
              되돌리기
            </button>
            {agent.branch && agent.branch !== DEPLOY_BRANCH && (
              <button type="button" className="secondary" disabled={!canPress} onClick={() => press('switch_main')}>
                {DEPLOY_BRANCH} 으로 바꾸기
              </button>
            )}
          </div>

          {apps.map((a) => (
            <div key={a.name} style={{ marginTop: 12 }}>
              <p>
                <b>{APP_NAMES[a.name] || a.name}</b> <small className="hint">{a.name}</small>{' '}
                <span className={`chip ${a.status === 'online' ? 'chip-on' : a.status === 'stopped' ? '' : 'chip-bad'}`}>
                  {APP_STATUS[a.status] || a.status}
                </span>{' '}
                <small className="hint">
                  {a.memoryMb != null && `${a.memoryMb}MB · `}
                  {a.restarts != null && `재시작 ${a.restarts}회`}
                </small>
              </p>
              <div className="result-actions">
                <button type="button" disabled={!canPress} onClick={() => press('restart', a.name)}>
                  재시작
                </button>
                <button type="button" className="secondary" disabled={!canPress} onClick={() => press('start', a.name)}>
                  켜기
                </button>
                <button type="button" className="secondary" disabled={!canPress} onClick={() => press('stop', a.name)}>
                  끄기
                </button>
                <button type="button" className="secondary" disabled={!canPress} onClick={() => press('logs', a.name)}>
                  에러 보기
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {current && <CommandResult command={current} />}

      {overview?.recent?.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="hint">최근 버튼 기록</summary>
          <ul>
            {overview.recent.map((c) => (
              <li key={c.id}>
                <button type="button" className="link-button" onClick={() => setCurrent(c)}>
                  {formatTime(c.createdAt)} · {label(c)} · {STATUS_LABELS[c.status] || c.status}
                  {c.result?.summary ? ` · ${c.result.summary}` : ''}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function label(c) {
  return `${ACTIONS[c.action]?.label || c.action}${c.args?.app ? ` (${c.args.app})` : ''}`;
}

function CommandResult({ command: c }) {
  const final = FINAL.includes(c.status);
  const bad = c.status === 'failed' || c.status === 'rejected' || (c.result && !c.result.ok);
  return (
    <div className={`msg ${bad ? 'error' : ''}`} style={{ marginTop: 12 }}>
      <b>{label(c)}</b> — {STATUS_LABELS[c.status] || c.status}
      {!final && ' …'}
      {c.result?.summary && (
        <>
          <br />
          {c.result.summary}
        </>
      )}
      {c.result?.output && <pre className="code" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{c.result.output}</pre>}
    </div>
  );
}
