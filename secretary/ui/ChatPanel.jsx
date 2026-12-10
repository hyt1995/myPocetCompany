'use client';

// 비서와 대화. 명령 하나 = 사장님 말풍선 + 비서 답 (+ 전달·일정 결과 칩)

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { formatCost, formatTime, useApi } from '../core/client';
import { MAX_COMMAND_CHARS, STATUS_LABELS } from '../fields.js';

const SHOW_LAST = 30;

export default function ChatPanel({ commands, onCommand, onOpenTable }) {
  const api = useApi();
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const endRef = useRef(null);

  const list = (commands || []).slice(0, SHOW_LAST).reverse(); // 오래된 → 최신

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [commands, pending]);

  async function send(e) {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setPending(text);
    setInput('');
    setError('');
    try {
      const data = await api('/api/secretary/chat', { method: 'POST', body: JSON.stringify({ message: text }) });
      onCommand(data.command);
    } catch (err) {
      setError(err.message);
      setInput(text);
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="panel">
      <h2>비서에게 시키기</h2>
      <p className="hint">
        예: "투자부에 오늘 전략 점검시켜줘", "신사업팀 분석가한테 일본 선크림 시장 알아보라고 해", "다음 주 화요일 3시 치과
        일정 추가". 부서에 전달한 결과는 명령·결과표와 회사 게시판에도 남아요.
      </p>

      <div className="chat-log">
        {commands === null && <p className="hint">불러오는 중…</p>}
        {commands && list.length === 0 && !pending && <p className="hint">아직 명령이 없어요.</p>}
        {list.map((c) => (
          <div key={c.id} className="chat-item">
            <div className="bubble me">{c.text}</div>
            {c.status === 'running' ? (
              <div className="bubble ai pending">처리 중이었어요 (새로고침하면 결과가 보여요)</div>
            ) : (
              <div className="bubble ai">
                {c.reply}
                <ActionChips command={c} />
                <small style={{ display: 'block', marginTop: 6, color: 'var(--muted)', fontSize: 11 }}>
                  {formatTime(c.at)} · {STATUS_LABELS[c.status] || c.status}
                  {typeof c.costUsd === 'number' ? ` · ${formatCost(c.costUsd)}` : ''}
                </small>
              </div>
            )}
          </div>
        ))}
        {pending && (
          <div className="chat-item">
            <div className="bubble me">{pending}</div>
            <div className="bubble ai pending">비서가 처리 중… (부서에 전달하면 1분 넘게 걸릴 수 있어요)</div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && <p className="msg error">{error}</p>}

      <form onSubmit={send} className="ask">
        <textarea
          rows={3}
          maxLength={MAX_COMMAND_CHARS}
          placeholder="비서에게 시킬 일"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" disabled={Boolean(pending) || !input.trim()}>
          {pending ? '처리 중…' : '보내기'}
        </button>
      </form>
      <button type="button" className="link-button" onClick={onOpenTable} style={{ marginTop: 10 }}>
        명령·결과표 보기 →
      </button>
    </section>
  );
}

function ActionChips({ command }) {
  const links = (command.actions || []).filter((a) => a.type === 'relay' && a.link);
  if (!links.length && !command.boardPostId) return null;
  return (
    <span className="chips" style={{ marginTop: 8 }}>
      {links.map((a, i) => (
        <Link key={`${a.memberId}-${i}`} href={a.link} className="chip">
          {a.status === 'done' ? '✓' : '✗'} {a.departmentName} 화면
        </Link>
      ))}
      {command.boardPostId && (
        <Link href={`/board/${command.boardPostId}`} className="chip">
          게시판 글
        </Link>
      )}
    </span>
  );
}
