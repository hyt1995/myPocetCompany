'use client';

// 명령·결과표: 사장님 명령을 순서대로 (최신이 위). 번호는 오래된 것부터 1번.
// 줄을 누르면 비서 답과 부서별 답 전문이 펼쳐진다.

import Link from 'next/link';
import { formatCost, formatTime } from '../core/client';
import { STATUS_LABELS } from '../fields.js';

const OP_LABELS = { add: '일정 추가', update: '일정 수정', delete: '일정 삭제' };

export default function CommandTable({ commands, onReload }) {
  if (commands === null) return <p className="hint">불러오는 중…</p>;
  const total = commands.length;

  return (
    <section className="panel">
      <div className="section-head">
        <h2>명령·결과표</h2>
        <button type="button" className="link-button" onClick={onReload}>
          새로고침
        </button>
      </div>
      <p className="hint">최근 {total}개. 부서에 전달한 명령은 회사 게시판에도 올라가요.</p>
      {total === 0 && <p className="hint">아직 명령이 없어요.</p>}

      <div className="results">
        {commands.map((c, i) => (
          <details key={c.id} className={c.status === 'failed' ? 'result failed' : 'result'}>
            <summary style={{ cursor: 'pointer', listStyle: 'none' }}>
              <span className="result-task">
                #{total - i} · {formatTime(c.at)} · <StatusChip status={c.status} />
                {c.source === 'home' ? ' · 첫 화면' : ''}
                {c.source === 'legacy' ? ' · 예전 대화' : ''}
              </span>
              <span className="result-output" style={{ display: 'block' }}>
                {c.text}
              </span>
              <ActionSummary actions={c.actions} />
            </summary>

            <div className="result-output" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              {c.reply.split('\n\n→ ')[0]}
            </div>
            {c.actions
              .filter((a) => a.type === 'relay')
              .map((a, k) => (
                <div key={k} className="result-output" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                  <strong>
                    {a.departmentName} · {a.memberName} — {a.status === 'done' ? '완료' : '실패'}
                  </strong>
                  {'\n'}전달: {a.instruction}
                  {'\n\n'}
                  {a.status === 'done' ? a.reply : `실패: ${a.error}`}
                  {(a.sources || []).length > 0 && (
                    <>
                      {'\n\n'}출처:{' '}
                      {a.sources.map((s, j) => (
                        <a key={j} href={s.url} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>
                          [{j + 1}] {s.title}
                        </a>
                      ))}
                    </>
                  )}
                </div>
              ))}
            <p className="result-meta">
              {typeof c.costUsd === 'number' ? `비용 ${formatCost(c.costUsd)}` : '비용 기록 없음'}
              {c.doneAt ? ` · 끝남 ${formatTime(c.doneAt)}` : ''}
            </p>
            <span className="chips">
              {c.actions
                .filter((a) => a.type === 'relay' && a.link)
                .map((a, k) => (
                  <Link key={k} href={a.link} className="chip">
                    {a.departmentName} 화면 →
                  </Link>
                ))}
              {c.boardPostId && (
                <Link href={`/board/${c.boardPostId}`} className="chip">
                  게시판 글 →
                </Link>
              )}
            </span>
          </details>
        ))}
      </div>
    </section>
  );
}

function StatusChip({ status }) {
  const bad = status === 'failed' || status === 'partial';
  return <span className={bad ? 'chip chip-bad' : 'chip'}>{STATUS_LABELS[status] || status}</span>;
}

function ActionSummary({ actions }) {
  if (!actions.length) return null;
  return (
    <span className="chips">
      {actions.map((a, k) => (
        <span key={k} className={a.status === 'failed' ? 'chip chip-bad' : 'chip'}>
          {a.status === 'failed' ? '✗' : '✓'}{' '}
          {a.type === 'relay' ? `→ ${a.departmentName}${a.memberName ? ` ${a.memberName}` : ''}` : OP_LABELS[a.op]}
        </span>
      ))}
    </span>
  );
}
