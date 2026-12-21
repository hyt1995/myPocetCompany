'use client';

// 국내 주식 매매 본문. 열 때 한 번 읽는다. 명령을 보낸 뒤에만 결과가 나올 때까지 3초마다 확인한다 (최대 90초).

import { useCallback, useEffect, useRef, useState } from 'react';
import { checkLiveOrder, floorTick } from '../protocol.mjs';
import { IMPROVE_PATH, formatTime, useApi } from '../core/client';

const won = (x) => (x == null || !Number.isFinite(Number(x)) ? '-' : `${Math.round(Number(x)).toLocaleString('ko-KR')}원`);
const pct = (x) => (x == null || !Number.isFinite(Number(x)) ? '-' : `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%`);
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const ago = (ms) => {
  if (!ms) return '없음';
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : formatTime(ms);
};

function useCommandRunner(api, reload) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const alive = useRef(true);
  useEffect(() => () => (alive.current = false), []);

  const run = useCallback(
    async (label, body, { wait = true } = {}) => {
      setBusy(label);
      setErr('');
      setMsg('');
      try {
        const r = await api('/api/stocks', { method: 'POST', body: JSON.stringify(body) });
        if (wait && r.commandId) {
          setMsg('노트북에 보냈어요. 결과를 기다리는 중…');
          const end = Date.now() + 90_000;
          while (alive.current && Date.now() < end) {
            await new Promise((s) => setTimeout(s, 3000));
            const c = await api(`/api/stocks?command=${r.commandId}`);
            if (c.status === 'done') {
              setMsg(c.result?.message || '끝났어요.');
              break;
            }
            if (c.status === 'failed') {
              setErr(c.error || '실패했어요.');
              setMsg('');
              break;
            }
          }
          if (alive.current && Date.now() >= end) setMsg('노트북 응답이 늦어요. 잠시 뒤 새로고침해 보세요 (노트북 mpc-stock 이 켜져 있는지 확인).');
        } else if (r.version) setMsg(`규칙표 v${r.version} 저장. 노트북이 바로 받아요.`);
        await reload();
        return r;
      } catch (e) {
        setErr(e.message);
        return null;
      } finally {
        if (alive.current) setBusy('');
      }
    },
    [api, reload],
  );
  return { run, busy, msg, err, setErr };
}

function Member({ m, run, busy }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(JSON.stringify(m.rules, null, 2));
  const [reason, setReason] = useState('');
  const l = m.ledger || {};
  const lt = l.lastTick;
  const saveRules = () => {
    let rules;
    try {
      rules = JSON.parse(text);
    } catch {
      alert('규칙표 글자 형식(JSON)이 깨졌어요. 괄호·따옴표·쉼표를 확인해 주세요.');
      return;
    }
    run('rules', { action: 'saveRules', memberId: m.id, rules, reason }, { wait: false });
  };
  return (
    <div className="panel" style={{ padding: 14 }}>
      <div className="section-head">
        <h2 style={{ fontSize: 17 }}>{m.name}</h2>
        <label className="hint" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={Boolean(m.active)} disabled={Boolean(busy)} onChange={(e) => run('active', { action: 'setActive', memberId: m.id, active: e.target.checked }, { wait: false })} />
          자동 모의매매
        </label>
      </div>
      <div className="stat-grid">
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>모의 수익률</span>
          <strong className={cls(l.returnPct)}>{pct(l.returnPct)}</strong>
        </div>
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>평가금액</span>
          <strong style={{ fontSize: 15 }}>{won(l.equity)}</strong>
        </div>
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>실현 손익</span>
          <strong className={cls(l.realizedPnl)} style={{ fontSize: 15 }}>
            {won(l.realizedPnl)}
          </strong>
        </div>
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>승 / 패</span>
          <strong style={{ fontSize: 15 }}>
            {l.wins || 0} / {l.losses || 0}
          </strong>
        </div>
      </div>
      {m.positions?.length ? (
        <ul style={{ paddingLeft: 18 }}>
          {m.positions.map((p) => {
            const r = p.lastPrice ? (p.lastPrice / p.avgPrice - 1) * 100 : null;
            return (
              <li key={p.symbol}>
                {p.name} {p.qty}주 · 산 값 {won(p.avgPrice)} · 지금 {won(p.lastPrice)} <span className={cls(r)}>{pct(r)}</span>
                {p.plan ? <span className="hint"> · 손절가 {won(p.plan.stop)} · 목표가 {won(p.plan.target)}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">보유 없음</p>
      )}
      {lt ? (
        <p className="hint">
          마지막 판단 {ago(lt.at)} · 매수 {lt.buys} · 매도 {lt.sells}
          {lt.notes?.length ? ` · ${lt.notes.join(' / ')}` : ''}
        </p>
      ) : null}
      {!m.rulesOk ? <p className="msg error">규칙표 검사 실패 → 실행 안 함: {m.rulesProblems.join(' ')}</p> : null}
      <button type="button" className="secondary" style={{ width: '100%', marginTop: 6 }} onClick={() => setOpen(!open)}>
        {open ? '접기' : '전략·거래 보기'}
      </button>
      {open ? (
        <div style={{ marginTop: 10 }}>
          <p className="hint">{m.desc}</p>
          <p style={{ fontWeight: 700, marginBottom: 4 }}>프로그램이 실제로 하는 일 (규칙표 v{m.rulesVersion || 1})</p>
          <ul style={{ paddingLeft: 18, marginTop: 0 }}>
            {m.describe.map((d) => (
              <li key={d} style={{ fontSize: 14 }}>
                {d}
              </li>
            ))}
          </ul>
          {lt?.skipped?.length ? (
            <details>
              <summary className="hint">마지막 판단에서 안 산 종목 {lt.skipped.length}</summary>
              <ul style={{ paddingLeft: 18 }}>
                {lt.skipped.map((s) => (
                  <li key={s.symbol} className="hint">
                    {s.name || s.symbol}: {s.why}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p style={{ fontWeight: 700, marginBottom: 4 }}>최근 모의 거래</p>
          {m.trades?.length ? (
            <ul style={{ paddingLeft: 18, marginTop: 0 }}>
              {m.trades.map((t) => (
                <li key={t.id} style={{ fontSize: 13 }}>
                  {formatTime(t.at)} {t.side === 'buy' ? '매수' : '매도'} {t.name} {t.qty}주 @{won(t.price)}
                  {t.side === 'sell' ? (
                    <span className={cls(t.pnl)}>
                      {' '}
                      {won(t.pnl)} ({pct(t.pnlPct)})
                    </span>
                  ) : null}
                  <span className="hint"> · {t.reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">아직 없어요.</p>
          )}
          <details style={{ marginTop: 8 }}>
            <summary style={{ fontWeight: 700 }}>규칙표 고치기 (사장님 결정 → 새 버전)</summary>
            <p className="hint">숫자만 바꿔 저장하세요. 모르는 칸·범위 밖 값은 저장되지 않아요. 저장하면 노트북이 바로 새 규칙으로 판단해요 (모의매매).</p>
            <textarea rows={16} value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} />
            <input placeholder="바꾸는 이유 (기록에 남아요)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%', marginTop: 6 }} />
            <button type="button" disabled={Boolean(busy)} style={{ width: '100%', marginTop: 6 }} onClick={saveRules}>
              규칙표 저장
            </button>
          </details>
          <button
            type="button"
            className="secondary"
            disabled={Boolean(busy)}
            style={{ width: '100%', marginTop: 8 }}
            onClick={() => window.confirm(`${m.name} 모의 장부를 처음부터 다시 시작할까요? (보유·손익 기록이 지워져요. 거래 기록은 남아요)`) && run('reset', { action: 'resetPaper', memberId: m.id })}
          >
            모의 장부 새로 시작
          </button>
        </div>
      ) : null}
    </div>
  );
}

function LiveOrder({ data, run, busy }) {
  const w = data.worker || {};
  const live = w.live || {};
  const acc = data.account;
  const [f, setF] = useState({ symbol: '', name: '', side: 'buy', quantity: '', orderType: 'MARKET', price: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const ready = w.online && live.enabled && live.hasSecret && data.canSign;
  const why = !w.online
    ? '노트북 주식 프로그램(mpc-stock)이 연결 안 됨'
    : !live.enabled
      ? '노트북 stocktrade/worker/.env 의 TOSS_LIVE_ENABLED 가 false'
      : !live.hasSecret
        ? '노트북 .env 에 COMMAND_SIGNING_SECRET 이 없음'
        : !data.canSign
          ? 'Vercel 에 COMMAND_SIGNING_SECRET 이 없음'
          : '';

  const send = () => {
    const order = { symbol: f.symbol.trim(), side: f.side, quantity: Number(f.quantity), orderType: f.orderType, price: f.orderType === 'LIMIT' ? Number(f.price) : null };
    const problems = checkLiveOrder(order);
    if (problems.length) {
      alert(problems.join('\n'));
      return;
    }
    const held = acc?.holdings?.find((h) => h.symbol === order.symbol);
    const ref = order.price || held?.lastPrice;
    const est = ref ? ` (약 ${won(ref * order.quantity)})` : '';
    const text = `[실제 돈] ${f.name || order.symbol} ${order.quantity}주를 ${order.orderType === 'MARKET' ? '시장가' : `${won(order.price)} 지정가`}로 ${order.side === 'buy' ? '매수' : '매도'}${est}합니다.\n\n정말 보낼까요?`;
    if (!window.confirm(text)) return;
    run('order', { action: 'liveOrder', ...order, name: f.name, confirmed: true });
  };

  return (
    <section className="panel">
      <div className="section-head">
        <h2>실제 계좌 (토스증권)</h2>
        <span className={`badge ${ready ? 'on' : ''}`}>
          <span className="dot" />
          {ready ? `주문 가능 · 1번 최대 ${won(live.maxOrderKrw)}` : '주문 꺼짐'}
        </span>
      </div>
      {!ready ? <p className="hint">실제 주문이 꺼진 이유: {why}</p> : null}
      <p className="hint">
        매수 가능 {won(acc?.cashBuyingPower)} · 평가 {won(acc?.totals?.marketValue)} · 손익 <span className={cls(acc?.totals?.profitLoss)}>{won(acc?.totals?.profitLoss)}</span> · {acc?.at ? `${ago(acc.at)} 읽음` : '아직 안 읽음'}
      </p>
      {acc?.holdings?.length ? (
        <ul style={{ paddingLeft: 18 }}>
          {acc.holdings.map((h) => (
            <li key={h.symbol} style={{ fontSize: 14 }}>
              {h.name} {h.quantity}주 · 평균 {won(h.averagePurchasePrice)} · 지금 {won(h.lastPrice)} <span className={cls(h.profitLoss)}>{won(h.profitLoss)}</span>{' '}
              {h.marketCountry === 'KR' || /^\d{6}$/.test(h.symbol) ? (
                <button type="button" className="secondary" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setF({ symbol: h.symbol, name: h.name, side: 'sell', quantity: String(h.quantity), orderType: 'MARKET', price: '' })}>
                  팔기 채우기
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" className="secondary" disabled={Boolean(busy) || !w.online} style={{ width: '100%' }} onClick={() => run('account', { action: 'refreshAccount' })}>
        계좌 새로고침
      </button>

      <p style={{ fontWeight: 700, marginTop: 14, marginBottom: 4 }}>실제 주문</p>
      <div className="row">
        <input placeholder="종목코드 6자리" inputMode="numeric" value={f.symbol} onChange={set('symbol')} />
        <input placeholder="이름 (선택)" value={f.name} onChange={set('name')} />
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <select value={f.side} onChange={set('side')}>
          <option value="buy">매수</option>
          <option value="sell">매도</option>
        </select>
        <input placeholder="수량(주)" inputMode="numeric" value={f.quantity} onChange={set('quantity')} />
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <select value={f.orderType} onChange={set('orderType')}>
          <option value="MARKET">시장가</option>
          <option value="LIMIT">지정가</option>
        </select>
        {f.orderType === 'LIMIT' ? (
          <input
            placeholder="가격 (호가 단위)"
            inputMode="numeric"
            value={f.price}
            onChange={set('price')}
            onBlur={() => f.price && setF({ ...f, price: String(floorTick(Number(f.price))) })}
          />
        ) : null}
      </div>
      <button type="button" disabled={!ready || Boolean(busy)} style={{ width: '100%', marginTop: 8, background: ready ? '#c0392b' : undefined }} onClick={send}>
        {busy === 'order' ? '주문 보내는 중…' : `실제 ${f.side === 'buy' ? '매수' : '매도'} 주문 보내기`}
      </button>
      <p className="hint">확인창 → 서명된 명령 → 노트북이 서명·5분 만료·금액 한도를 다시 확인한 뒤 토스증권에 주문해요.</p>

      {data.commands?.filter((c) => c.type === 'live_order' || c.type === 'cancel_order').length ? (
        <details style={{ marginTop: 8 }} open>
          <summary className="hint">최근 실제 주문</summary>
          <ul style={{ paddingLeft: 18 }}>
            {data.commands
              .filter((c) => c.type === 'live_order' || c.type === 'cancel_order')
              .map((c) => (
                <li key={c.id} style={{ fontSize: 13, marginTop: 4 }}>
                  {formatTime(c.createdAt)} {c.type === 'cancel_order' ? '취소' : `${c.side === 'buy' ? '매수' : '매도'} ${c.name || c.symbol} ${c.quantity}주 ${c.orderType === 'MARKET' ? '시장가' : won(c.price)}`} →{' '}
                  <b>{c.status === 'done' ? c.result?.status || '완료' : c.status === 'failed' ? '실패' : '처리 중'}</b>
                  {c.error ? <span className="hint"> · {c.error}</span> : c.result?.message ? <span className="hint"> · {c.result.message}</span> : null}
                  {c.result?.orderId && ['PENDING', 'PARTIAL_FILLED'].includes(c.result.status) ? (
                    <button type="button" className="secondary" style={{ padding: '2px 8px', fontSize: 12, marginLeft: 6 }} disabled={!ready || Boolean(busy)} onClick={() => window.confirm('이 주문을 취소할까요?') && run('cancel', { action: 'cancelOrder', orderId: c.result.orderId })}>
                      취소
                    </button>
                  ) : null}
                </li>
              ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

export default function StocksConsole() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [newPreset, setNewPreset] = useState('');
  const [newName, setNewName] = useState('');
  const load = useCallback(() => api('/api/stocks').then(setData), [api]);
  const { run, busy, msg, err } = useCommandRunner(api, load);

  useEffect(() => {
    load().catch((e) => setLoadErr(e.message));
  }, [load]);

  if (!data) return <p className="hint">{loadErr || '불러오는 중…'}</p>;
  const w = data.worker || {};
  const lt = w.lastTick;

  return (
    <>
      <section className="panel">
        <div className="section-head">
          <h2>주식 매매 프로그램 (노트북)</h2>
          <span className={`badge ${w.online ? 'on' : ''}`}>
            <span className="dot" />
            {w.online ? '연결됨' : '연결 안 됨'}
          </span>
        </div>
        <p className="hint">
          마지막 신호 {ago(w.lastSeenAt)} · 오늘 {w.session?.date ? (w.session.open ? '개장' : '휴장') : '-'} · 마지막 판단 {ago(lt?.at)}
          {lt?.note ? ` · ${lt.note}` : lt?.error ? ` · 오류: ${lt.error}` : lt ? ` · 종목 ${lt.symbols ?? 0} · 매수 ${lt.buys ?? 0} · 매도 ${lt.sells ?? 0}` : ''}
        </p>
        <p className="hint">장 운영일 09:05~15:15 사이 5분마다 판단해요. 시장조사는 시장 현황판(/market)을 그대로 써요.</p>
        {w.errors?.length ? (
          <details>
            <summary className="hint">최근 오류 {w.errors.length}</summary>
            <ul style={{ paddingLeft: 18 }}>
              {w.errors.map((e, i) => (
                <li key={i} className="hint">
                  {formatTime(e.at)} {e.where}: {e.message}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="secondary" disabled={Boolean(busy) || !w.online} onClick={() => run('tick', { action: 'tickNow' })}>
            {busy === 'tick' ? '판단 중…' : '지금 판단 (모의)'}
          </button>
          <a className="enter" href="/market" style={{ margin: 0, flex: 1, textAlign: 'center' }}>
            시장 현황판 →
          </a>
        </div>
        <a className="enter" href={IMPROVE_PATH} style={{ marginTop: 8, textAlign: 'center' }}>
          매일 개선 제안 (손실 원인·전략 수정 카드) →
        </a>
        {msg ? <p className="msg">{msg}</p> : null}
        {err ? <p className="msg error">{err}</p> : null}
      </section>

      <h2 style={{ margin: '18px 4px 8px' }}>직원 (모의 수익률 순)</h2>
      {data.members.map((m) => (
        <Member key={`${m.id}-${m.rulesVersion}`} m={m} run={run} busy={busy} />
      ))}

      <details className="panel">
        <summary style={{ fontWeight: 700 }}>+ 직원 추가</summary>
        <p className="hint">기본 전략을 복사해서 새 직원을 만들고, 규칙표 숫자를 바꿔 다른 방식으로 시험해 보세요. 새 직원은 자동 모의매매가 꺼진 채로 시작해요.</p>
        <select value={newPreset} onChange={(e) => setNewPreset(e.target.value)} style={{ width: '100%' }}>
          <option value="">기본 전략 고르기</option>
          {data.presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input placeholder="새 직원 이름" value={newName} onChange={(e) => setNewName(e.target.value)} style={{ width: '100%', marginTop: 6 }} />
        <button type="button" disabled={!newPreset || Boolean(busy)} style={{ width: '100%', marginTop: 6 }} onClick={() => run('add', { action: 'addMember', presetId: newPreset, name: newName }, { wait: false })}>
          직원 추가
        </button>
      </details>

      <LiveOrder data={data} run={run} busy={busy} />

      <details className="panel">
        <summary className="hint">프로그램이 할 수 있는 일·못 하는 일</summary>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{data.capabilities}</pre>
      </details>
    </>
  );
}
