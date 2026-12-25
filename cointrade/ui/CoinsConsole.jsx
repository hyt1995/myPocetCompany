'use client';

// 업비트 매매 본문. 열 때 한 번 읽고, 명령을 보낸 뒤에만 결과가 나올 때까지 3초마다 확인한다 (최대 90초).

import { useCallback, useEffect, useRef, useState } from 'react';
import { QUICK_COINS, checkOrder, marketOf } from '../protocol.mjs';
import { formatTime, useApi } from '../core/client';

const ok = (x) => x != null && Number.isFinite(Number(x));
const won = (x) => (ok(x) ? `${Math.round(Number(x)).toLocaleString('ko-KR')}원` : '-');
const price = (x) => (ok(x) ? `${Number(x).toLocaleString('ko-KR', { maximumFractionDigits: Number(x) >= 100 ? 0 : 6 })}원` : '-');
const pct = (x) => (ok(x) ? `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%` : '-');
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const small = { padding: '6px 10px', fontSize: 13 };

function Paper({ paper }) {
  const list = paper?.members || [];
  const running = list.filter((m) => !m.ended);
  const ended = list.filter((m) => m.ended);
  const row = (m) => (
    <div key={m.id} style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '8px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <b style={{ fontSize: 14 }}>{m.name}</b>
        <b className={cls(m.won)} style={{ fontSize: 14, whiteSpace: 'nowrap' }}>{m.n ? won(m.won) : '거래 0'}</b>
      </div>
      <div className="hint" style={{ fontSize: 13 }}>
        {m.group} · 거래 {m.n}번{m.win != null ? ` · 승률 ${Math.round(m.win)}%` : ''} · 평균 {pct(m.avg)}
        {m.base != null ? ` (아무 때나 ${pct(m.base)})` : ''} · 과거 시험 {m.bt || '없음'}
      </div>
      {m.open.length > 0 && <div className="hint" style={{ fontSize: 13 }}>보유 {m.open.map((o) => `${o.coin} ${pct(o.net)}`).join(', ')}</div>}
      <div style={{ fontSize: 13 }}>{m.pass ? '✅ ' : ''}{m.verdict}</div>
    </div>
  );
  return (
    <section className="panel">
      <h2>모의 직원 {running.length}명</h2>
      <p className="hint">
        {list.length ? `${paper.madeAt} 계산 · 한 번에 ${won(paper.krwPerTrade)}씩 샀다고 본 가짜 돈이에요. 비용을 뺀 값이고, 진 직원은 자동으로 꺼져요.` : paper?.note || '아직 결과가 없어요. 노트북 [업데이트] 뒤 과거 시험이 끝나면 시작해요.'}
      </p>
      {paper?.problems?.map((p) => <p key={p} className="hint">⚠ {p}</p>)}
      {running.map(row)}
      {ended.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="hint">꺼진 직원 {ended.length}명</summary>
          {ended.map(row)}
        </details>
      )}
    </section>
  );
}

function commandState(c) {
  if (c.status === 'done') return '완료';
  if (c.status === 'failed') return '실패';
  if (c.status === 'pending' && Date.now() > c.expiresAt) return '만료 (주문 안 나감)';
  return c.status === 'running' ? '처리 중' : '노트북 기다리는 중';
}

function whyOff(data) {
  const w = data.worker;
  if (!w.online) return '노트북 코인 프로그램(mpc-worker)이 연결 안 됨. 첫 화면 노트북 관리에서 [업데이트] 또는 [켜기]';
  if (!w.hasKeys) return '노트북 worker/.env 에 UPBIT_ACCESS_KEY·UPBIT_SECRET_KEY 가 없음';
  if (!w.enabled) return '노트북 worker/.env 의 UPBIT_LIVE_ENABLED 가 false (기본 꺼짐)';
  if (!w.hasSecret) return '노트북 worker/.env 에 COMMAND_SIGNING_SECRET 이 없음';
  if (!data.canSign) return 'Vercel 에 COMMAND_SIGNING_SECRET 이 없음';
  return '';
}

export default function CoinsConsole() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [coin, setCoin] = useState('BTC');
  const [krw, setKrw] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    const d = await api('/api/coins');
    if (alive.current) setData(d);
  }, [api]);

  useEffect(() => {
    alive.current = true;
    load().catch((e) => alive.current && setErr(e.message));
    return () => {
      alive.current = false;
    };
  }, [load]);

  const send = useCallback(
    async (body) => {
      const r = await api('/api/coins', { method: 'POST', body: JSON.stringify(body) });
      setMsg('노트북에 보냈어요. 결과를 기다리는 중…');
      const end = Date.now() + 90_000;
      while (alive.current && Date.now() < end) {
        await new Promise((s) => setTimeout(s, 3000));
        const c = await api(`/api/coins?command=${r.commandId}`);
        if (c.status === 'done') return setMsg(c.result?.message || '끝났어요.');
        if (c.status === 'failed') {
          setMsg('');
          return setErr(c.error || '실패했어요.');
        }
      }
      return setMsg('아직 결과가 안 왔어요. 다시 주문하지 말고, 아래 최근 명령과 업비트 앱의 주문 내역을 먼저 확인해 주세요.');
    },
    [api],
  );

  const act = async (fn) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await fn();
      await load();
    } catch (e) {
      if (alive.current) setErr(e.message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  // 지금 가격을 새로 받아 확인창에 보여 주고, 그 가격을 명령에 넣어 서명한다 (2% 넘게 움직이면 노트북이 거절)
  const trade = (order) =>
    act(async () => {
      const market = marketOf(order.market);
      if (!market) throw new Error('코인 이름이 올바르지 않아요 (예: BTC).');
      const q = await api(`/api/coins?quote=${encodeURIComponent(market)}`);
      const o = { ...order, market, refPrice: q.price };
      const problems = checkOrder(o);
      if (problems.length) throw new Error(problems.join(' '));
      const what =
        o.type === 'buy'
          ? `${won(o.krw)}어치를 시장가로 매수`
          : `주문 가능 수량의 ${o.percent}%를 시장가로 매도${order.volume ? ` (약 ${won((order.volume * o.percent * q.price) / 100)})` : ''}`;
      const text = `[실제 돈] ${q.name} (${market.slice(4)})\n지금 ${price(q.price)}\n${what}합니다.${q.caution ? '\n\n⚠ 업비트가 유의·주의로 표시한 코인이에요.' : ''}\n\n정말 보낼까요?`;
      if (!window.confirm(text)) return;
      await send({ action: o.type, market, refPrice: o.refPrice, ...(o.type === 'buy' ? { krw: o.krw } : { percent: o.percent }), confirmed: true });
    });

  if (!data) return err ? <p className="msg error">{err}</p> : <p className="hint">불러오는 중…</p>;

  const w = data.worker;
  const acc = data.account;
  const why = whyOff(data);
  const ready = !why;

  return (
    <>
      {msg && <p className="msg">{msg}</p>}
      {err && <p className="msg error">{err}</p>}

      <section className="panel ask">
        <div className="section-head">
          <h2>업비트 계좌</h2>
          <span className={`badge ${ready ? 'on' : ''}`}>
            <span className="dot" />
            {ready ? '주문 가능' : '주문 꺼짐'}
          </span>
        </div>
        {!ready && <p className="hint">꺼진 이유: {why}</p>}
        {ready && (
          <p className="hint">
            매수 한도: 1번 {won(w.maxOrderKrw)} · 하루 {won(w.maxDailyKrw)}
          </p>
        )}
        {acc?.error && <p className="msg error">{acc.error}</p>}
        <p>
          원화 <b>{won(acc?.krw)}</b> · 코인 평가 <b>{won(acc?.coinValue)}</b>
          <span className="hint"> · {acc?.at ? `${formatTime(acc.at)} 읽음` : '아직 안 읽음'}</span>
        </p>
        {acc?.holdings?.map((h) => (
          <div key={h.market} style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '8px 0' }}>
            <b>{h.name}</b> <span className="hint">{h.volume}{h.locked > 0 ? ` (주문 중 ${h.locked})` : ''}</span>
            <div style={{ fontSize: 14 }}>
              {won(h.value)} · 평균 {price(h.avgPrice)} · 지금 {price(h.price)} <span className={cls(h.pnlPct)}>{pct(h.pnlPct)}</span>
            </div>
            <div className="row" style={{ marginTop: 6 }}>
              {[50, 100].map((percent) => (
                <button key={percent} type="button" className="secondary" style={small} disabled={!ready || busy || !(h.volume > 0)} onClick={() => trade({ type: 'sell', market: h.market, percent, volume: h.volume })}>
                  {percent === 100 ? '전부 팔기' : '절반 팔기'}
                </button>
              ))}
            </div>
          </div>
        ))}
        <button type="button" className="secondary" style={{ width: '100%', marginTop: 8 }} disabled={busy || !w.online || !w.hasKeys} onClick={() => act(() => send({ action: 'refreshAccount' }))}>
          잔고 새로고침
        </button>
      </section>

      <section className="panel ask">
        <h2>실제 매수</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
          {QUICK_COINS.map((c) => (
            <button key={c} type="button" className={coin === c ? '' : 'secondary'} style={small} onClick={() => setCoin(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="row">
          <input aria-label="코인" autoCapitalize="characters" placeholder="코인 (예: BTC)" value={coin} onChange={(e) => setCoin(e.target.value.toUpperCase())} />
          <input aria-label="매수 금액(원)" placeholder="금액(원)" inputMode="numeric" value={krw} onChange={(e) => setKrw(e.target.value.replace(/\D/g, ''))} />
        </div>
        <button type="button" disabled={!ready || busy || !krw} style={{ width: '100%', marginTop: 8, ...(ready ? { background: '#c0392b', color: '#fff' } : {}) }} onClick={() => trade({ type: 'buy', market: coin, krw: Number(krw) })}>
          {busy ? '처리 중…' : '현재가 확인하고 매수'}
        </button>
        <p className="hint">시장가로 바로 체결돼요. 손절 주문은 자동으로 걸리지 않아요. 확인한 가격보다 2% 넘게 움직였으면 주문하지 않아요.</p>
      </section>

      <Paper paper={data.paper} />

      {data.commands.length > 0 && (
        <section className="panel">
          <h2>최근 명령</h2>
          <ul style={{ paddingLeft: 18 }}>
            {data.commands.map((c) => (
              <li key={c.id} style={{ fontSize: 13, marginTop: 4 }}>
                {formatTime(c.createdAt)} {c.type === 'buy' ? `${c.market.slice(4)} ${won(c.krw)} 매수` : c.type === 'sell' ? `${c.market.slice(4)} ${c.percent}% 매도` : '잔고 새로고침'} → <b>{commandState(c)}</b>
                {c.error || c.result?.message ? <span className="hint"> · {c.error || c.result.message}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.trades.length > 0 && (
        <section className="panel">
          <h2>실제 체결</h2>
          <ul style={{ paddingLeft: 18 }}>
            {data.trades.map((t) => (
              <li key={t.id} style={{ fontSize: 13, marginTop: 4 }}>
                {formatTime(t.at)} {t.market.slice(4)} {t.side === 'buy' ? '매수' : '매도'} {t.volume} @ {price(t.price)} = {won(t.funds)} <span className="hint">(수수료 {won(t.fee)})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
