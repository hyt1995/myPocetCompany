'use client';

// 오늘 많이 오른 코인과 이유. 숫자는 노트북이 1시간마다, [원인 찾기]는 누를 때만 AI (비용).

import { useState } from 'react';
import { formatTime } from '../core/client';
import { cls, pct } from './format';

function Mover({ m, api }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState(null);
  const [err, setErr] = useState('');
  const ask = async () => {
    setBusy(true); setErr('');
    try { setAns(await api('/api/coins', { method: 'POST', body: JSON.stringify({ action: 'whyRise', coin: m.coin }) })); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '10px 0' }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 15 }}>
          <b>{open ? '▾' : '▸'} {m.name} ({m.coin})</b>
          <b className={cls(m.pct)}>{pct(m.pct)}</b>
        </span>
        <span className="hint" style={{ display: 'block', fontSize: 13, margin: '2px 0 0' }}>{m.why[0]?.text || '뚜렷한 특징 없음'}</span>
      </button>
      {open && (
        <div style={{ marginTop: 8, fontSize: 14 }}>
          {m.why.map((w) => <div key={w.kind}>· {w.text}</div>)}
          {!m.known && <div>· 원인이 될 소식은 못 찾음</div>}
          {m.surge && <div>· 가장 많이 오른 때: {formatTime(m.surge.at)}부터 1시간 {pct(m.surge.pct)}</div>}
          {m.fromHigh != null && <div>· 오늘 최고가보다 {pct(m.fromHigh)} · 24시간 거래대금 {Math.round(m.value / 1e8).toLocaleString('ko-KR')}억 원</div>}
          {(m.warning || m.caution.length > 0) && <div>· ⚠ 업비트 {m.warning ? '유의종목' : '주의'}{m.caution.length ? `: ${m.caution.join(', ')}` : ''}</div>}
          <div>· 우리 전략: {m.caught.names.length ? `샀음 (${m.caught.names.join(', ')})` : m.caught.watching ? '보고 있었지만 안 삼' : '고른 코인이 아니고, 거래대금 급증으로도 못 찾음'}</div>
          {m.articles.map((a) => <div key={a.title} className="hint" style={{ fontSize: 13, margin: '4px 0 0' }}>{a.source} {formatTime(a.published)} {/^https?:\/\//.test(a.url) ? <a href={a.url} target="_blank" rel="noreferrer">{a.title}</a> : a.title}</div>)}
          {ans ? (
            <div style={{ marginTop: 10 }}>
              <div style={{ whiteSpace: 'pre-wrap' }}>{ans.text}</div>
              {ans.sources.map((s) => /^https?:\/\//.test(s.url) && <div key={s.url} style={{ fontSize: 13 }}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></div>)}
              <p className="hint">AI 가 웹에서 찾은 것이라 틀릴 수 있어요. {formatTime(ans.at)}{ans.costUsd != null ? ` · $${ans.costUsd.toFixed(3)}` : ''}</p>
            </div>
          ) : (
            <button type="button" disabled={busy} style={{ width: '100%', marginTop: 10 }} onClick={ask}>{busy ? '웹에서 찾는 중… (1분쯤)' : '왜 올랐나 AI로 찾기 (약 $0.1)'}</button>
          )}
          {err && <p className="msg error">{err}</p>}
        </div>
      )}
    </div>
  );
}

export default function Movers({ data, api }) {
  if (!data) return null;
  return (
    <section className="panel ask">
      <h2>오늘 많이 오른 코인</h2>
      <p className="hint">
        오전 9시부터 5% 넘게 오른 코인이에요. 비트코인 {pct(data.btc)}, 원화 코인 {data.total}개 중 {data.up}개 상승. {formatTime(data.at)} 기준, 1시간마다.
      </p>
      {!data.movers.length && <p className="hint">지금은 5% 넘게 오른 코인이 없어요.</p>}
      {data.movers.map((m) => <Mover key={m.coin} m={m} api={api} />)}
      {data.movers.length > 0 && <p className="hint">이미 오른 코인을 따라 사라는 뜻이 아니에요. 왜 올랐는지 보고 전략을 고치는 자료예요.</p>}
    </section>
  );
}
