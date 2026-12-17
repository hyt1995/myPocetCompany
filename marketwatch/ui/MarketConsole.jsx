'use client';

// 시장 현황판 본문. 열 때 한 번 읽고, [지금 갱신]을 누른 뒤에만 새 자료가 올 때까지 10초마다 확인한다 (최대 4분).

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS } from '../protocol.mjs';
import { formatTime, useApi } from '../core/client';

const WAIT_MS = 4 * 60_000;
const POLL_MS = 10_000;

const pct = (x) => (x == null || !Number.isFinite(Number(x)) ? '-' : `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%`);
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
const eok = (krw) => (krw == null ? '-' : `${Math.round(krw / 1e8).toLocaleString('ko-KR')}억`);
const musd = (usd) => (usd == null ? '-' : `$${(usd / 1e6).toFixed(0)}M`);
const hm = (ms) => (ms ? new Date(ms + 9 * 3600_000).toISOString().slice(11, 16) : '');
const ago = (ms) => {
  if (!ms) return '없음';
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : formatTime(ms);
};

function MoodBox({ title, mood, at }) {
  const s = mood?.score;
  const color = s == null ? 'var(--muted)' : s < 45 ? '#c0392b' : s <= 55 ? 'var(--ink)' : s <= 75 ? '#2e9e5b' : '#d68910';
  return (
    <div className="stat big">
      <span className="hint" style={{ margin: 0 }}>
        {title} 분위기 · {ago(at)}
      </span>
      <strong style={{ color }}>
        {s ?? '-'} <span style={{ fontSize: 15 }}>{mood?.label || '자료 없음'}</span>
      </strong>
      <div className="chips">
        {(mood?.parts || []).map((p) => (
          <span key={p.key} className="chip">
            {p.label} {p.score ?? '-'}
          </span>
        ))}
      </div>
    </div>
  );
}

function Refs({ refs, sources }) {
  if (!refs?.length) return null;
  return (
    <span>
      {refs.map((r) => {
        const s = sources.find((x) => x.ref === r);
        return s ? (
          <a key={r} href={s.url} target="_blank" rel="noreferrer" style={{ marginLeft: 4, fontSize: 12 }} title={s.title}>
            [{r}]
          </a>
        ) : null;
      })}
    </span>
  );
}

function Brief({ brief }) {
  if (!brief) return <p className="hint">아직 AI 분석이 없어요. 자료가 모이면 [AI 분석 지금]을 누르거나, 08:50·12:20·16:20 에 자동으로 분석해요.</p>;
  const src = brief.sources || [];
  const Item = ({ x, coin }) => (
    <li style={{ marginTop: 6 }}>
      <b>{coin ? x.symbol : `${x.name} (${x.symbol})`}</b> — {x.why}
      {x.risk ? <span className="hint"> · 위험: {x.risk}</span> : null}
      <Refs refs={x.refs} sources={src} />
    </li>
  );
  return (
    <div>
      <p style={{ fontWeight: 700, marginTop: 10 }}>{brief.headline}</p>
      <p className="hint">
        {formatTime(brief.at)} · {brief.trigger === 'cron' ? '자동' : '버튼'} · 비용 ${brief.costUsd ?? '-'}
        {brief.perplexity?.error ? ` · ${brief.perplexity.error}` : ''}
      </p>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>국내 주식</h3>
      <p style={{ marginTop: 0 }}>{brief.stock?.view}</p>
      {brief.stock?.themes?.length ? (
        <ul style={{ paddingLeft: 18 }}>
          {brief.stock.themes.map((t) => (
            <li key={t.name} style={{ marginTop: 6 }}>
              <b>{t.name}</b>
              {t.leader ? ` — 대장 ${t.leader.name}` : ''}
              {t.followers?.length ? ` · 수혜 ${t.followers.map((f) => f.name).join(', ')}` : ''}
              <div className="hint">
                {t.why}
                <Refs refs={t.refs} sources={src} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {brief.stock?.watch?.length ? (
        <>
          <p className="hint" style={{ marginBottom: 0 }}>지켜볼 종목</p>
          <ul style={{ paddingLeft: 18, marginTop: 0 }}>{brief.stock.watch.map((x) => <Item key={x.symbol} x={x} />)}</ul>
        </>
      ) : null}
      {brief.stock?.avoid?.length ? (
        <>
          <p className="hint" style={{ marginBottom: 0 }}>피할 종목</p>
          <ul style={{ paddingLeft: 18, marginTop: 0 }}>{brief.stock.avoid.map((x) => <Item key={x.symbol} x={x} />)}</ul>
        </>
      ) : null}
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>코인</h3>
      <p style={{ marginTop: 0 }}>{brief.coin?.view}</p>
      {brief.coin?.watch?.length ? (
        <>
          <p className="hint" style={{ marginBottom: 0 }}>지켜볼 코인</p>
          <ul style={{ paddingLeft: 18, marginTop: 0 }}>{brief.coin.watch.map((x) => <Item key={x.symbol} x={x} coin />)}</ul>
        </>
      ) : null}
      {brief.coin?.avoid?.length ? (
        <>
          <p className="hint" style={{ marginBottom: 0 }}>피할 코인</p>
          <ul style={{ paddingLeft: 18, marginTop: 0 }}>{brief.coin.avoid.map((x) => <Item key={x.symbol} x={x} coin />)}</ul>
        </>
      ) : null}
      {brief.risks?.length ? (
        <div className="msg">
          <b>오늘 조심할 것</b>
          <ul style={{ paddingLeft: 18, margin: '4px 0 0' }}>
            {brief.risks.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {brief.researchGaps?.length ? (
        <details style={{ marginTop: 10 }}>
          <summary className="hint">조사에서 부족했던 점 ({brief.researchGaps.length})</summary>
          <ul style={{ paddingLeft: 18 }}>
            {brief.researchGaps.map((r) => (
              <li key={r} className="hint">
                {r}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function CoinPanel({ coin }) {
  if (!coin) return <p className="hint">코인 자료가 아직 없어요.</p>;
  return (
    <>
      <div className="stat-grid">
        <MoodBox title="코인" mood={coin.mood} at={coin.at} />
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>BTC</span>
          <strong>
            {coin.btc?.price?.toLocaleString('en-US') ?? '-'} <span className={cls(coin.btc?.changePct)}>{pct(coin.btc?.changePct)}</span>
          </strong>
        </div>
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>공포탐욕</span>
          <strong>
            {coin.fearGreed?.value ?? '-'} <span className="hint">{coin.fearGreed?.label || ''}</span>
          </strong>
        </div>
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>김치프리미엄</span>
          <strong>{pct(coin.kimchiPremiumPct)}</strong>
        </div>
        <div className="stat">
          <span className="hint" style={{ margin: 0 }}>BTC 비중</span>
          <strong>{coin.btcDominance ?? '-'}%</strong>
        </div>
      </div>
      <p className="hint" style={{ marginTop: 12 }}>후보 (거래대금 상위 안에서 오른 코인)</p>
      <ul style={{ paddingLeft: 18, marginTop: 4 }}>
        {(coin.candidates || []).map((c) => (
          <li key={c.symbol}>
            {c.symbol} <span className={cls(c.changePct)}>{pct(c.changePct)}</span> <span className="hint">거래대금 {musd(c.quoteVolume)} · {c.volumeRank}위</span>
          </li>
        ))}
      </ul>
      <p className="hint">급락</p>
      <div className="chips">
        {(coin.movers?.losers || []).slice(0, 6).map((c) => (
          <span key={c.symbol} className="chip">
            {c.base} {pct(c.changePct)}
          </span>
        ))}
      </div>
    </>
  );
}

function StockPanel({ stock }) {
  if (!stock) return <p className="hint">주식 자료가 아직 없어요.</p>;
  return (
    <>
      <div className="stat-grid">
        <MoodBox title="주식" mood={stock.mood} at={stock.at} />
        {(stock.indices || []).map((i) => (
          <div key={i.symbol} className="stat">
            <span className="hint" style={{ margin: 0 }}>{i.symbol}</span>
            <strong>
              {i.last?.toLocaleString('ko-KR') ?? '-'} <span className={cls(i.changePct)}>{pct(i.changePct)}</span>
            </strong>
          </div>
        ))}
        {Object.entries(stock.investors || {}).map(([mk, days]) =>
          days?.[0] ? (
            <div key={mk} className="stat">
              <span className="hint" style={{ margin: 0 }}>
                {mk} 순매수 ({days[0].date})
              </span>
              <strong style={{ fontSize: 13 }}>
                외 {eok(days[0].foreignerNet)} · 기 {eok(days[0].institutionNet)}
              </strong>
            </div>
          ) : null,
        )}
      </div>
      {stock.calendar && !stock.calendar.open ? <p className="hint">오늘({stock.calendar.date})은 휴장일이에요. 마지막 거래일 자료예요.</p> : null}
      {(stock.notes || []).map((n) => (
        <p key={n} className="hint">
          · {n}
        </p>
      ))}
      <p className="hint" style={{ marginTop: 12 }}>
        후보 (상승률 상위 ∩ 거래대금 상위){stock.mode === 'fast' ? ` · 장중 빠른 갱신 ${hm(stock.at)} (공시·KRX 는 ${hm(stock.fullAt) || '-'} 것)` : ''}
      </p>
      <ul style={{ paddingLeft: 18, marginTop: 4 }}>
        {(stock.candidates || []).map((c) => (
          <li key={c.symbol}>
            {c.name} <span className="hint">{c.symbol}</span> <span className={cls(c.changePct)}>{pct(c.changePct)}</span>{' '}
            <span className="hint">
              거래대금 {eok(c.tradingAmount)} · {c.amountRank}위{c.firstSeenAt ? ` · 처음 후보 ${hm(c.firstSeenAt)}` : ''}
              {c.warnings?.length ? ` · 유의: ${c.warnings.join(', ')}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {stock.dart?.hot?.length ? (
        <details>
          <summary className="hint">오늘 중요 공시 {stock.dart.hot.length}건 ({stock.dart.date})</summary>
          <ul style={{ paddingLeft: 18 }}>
            {stock.dart.hot.slice(0, 25).map((d) => (
              <li key={d.rceptNo} style={{ fontSize: 13 }}>
                <a href={d.url} target="_blank" rel="noreferrer">
                  {d.corp}
                </a>{' '}
                {d.title}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {stock.krx ? (
        <p className="hint">
          KRX {stock.krx.date}: 오른 {stock.krx.up} · 내린 {stock.krx.down} · 전체 {stock.krx.total}
        </p>
      ) : null}
    </>
  );
}

function News({ items }) {
  if (!items?.length) return null;
  return (
    <details style={{ marginTop: 10 }}>
      <summary className="hint">뉴스 {items.length}건 (본문 읽은 기사 {items.filter((i) => i.body).length}건)</summary>
      <ul style={{ paddingLeft: 18 }}>
        {items.slice(0, 40).map((n) => (
          <li key={(n.originalLink || n.link) + n.title} style={{ fontSize: 13, marginTop: 4 }}>
            <a href={n.originalLink || n.link} target="_blank" rel="noreferrer">
              {n.title}
            </a>{' '}
            <span className="hint">
              {n.about ? `후보 ${n.about}` : n.query} · {formatTime(n.pubAt)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

// 뉴스 본문 읽기: 오늘 성공/시도, 실패 많은 언론사 (이유별)
const REASON = { short: '본문 못 찾음', timeout: '시간 초과', error: '연결 오류', 'no-link': '주소 없음' };
function BodyStats({ stats }) {
  const kinds = ['stock', 'coin'].filter((k) => stats?.[k]?.tried);
  if (!kinds.length) return null;
  return (
    <details style={{ marginTop: 6 }}>
      <summary className="hint">
        뉴스 본문 읽기 오늘{' '}
        {kinds.map((k) => `${k === 'stock' ? '주식' : '코인'} ${stats[k].ok}/${stats[k].tried}`).join(' · ')}
      </summary>
      {kinds.map((k) => (
        <ul key={k} style={{ paddingLeft: 18 }}>
          {(stats[k].hosts || [])
            .filter((h) => h.fail > 0)
            .map((h) => (
              <li key={h.host} className="hint">
                {k === 'stock' ? '주식' : '코인'} · {h.host}: 실패 {h.fail}/{h.tried} (
                {Object.entries(h.reasons || {})
                  .map(([r, n]) => `${REASON[r] || r} ${n}`)
                  .join(', ')}
                )
              </li>
            ))}
        </ul>
      ))}
    </details>
  );
}

function SettingsEditor({ doc, onSave, busy }) {
  const s = doc?.settings || DEFAULT_SETTINGS;
  const [coinKw, setCoinKw] = useState(s.coin.newsKeywords.join(', '));
  const [stockKw, setStockKw] = useState(s.stock.newsKeywords.join(', '));
  const [notes, setNotes] = useState(s.notes || '');
  const [bodyFetch, setBodyFetch] = useState(s.news.bodyFetch);
  const [pq, setPq] = useState(s.ai.perplexityQueries);
  const [every, setEvery] = useState(s.stock.intradayEveryMin ?? DEFAULT_SETTINGS.stock.intradayEveryMin);
  const [reason, setReason] = useState('');
  const split = (t) => t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  return (
    <details className="panel">
      <summary style={{ fontWeight: 700 }}>
        조사 설정 v{doc?.version || 0} <span className="hint">{doc?.reason ? `· ${doc.reason}` : ''}</span>
      </summary>
      <p className="hint">매매 직원이 손실 원인을 분석해서 바꾸자고 제안할 수도 있어요. 저장하면 새 버전이 되고, 수집기가 바로 받아요.</p>
      <label className="hint">코인 뉴스 검색어 (쉼표로)</label>
      <textarea rows={2} value={coinKw} onChange={(e) => setCoinKw(e.target.value)} style={{ width: '100%' }} />
      <label className="hint">주식 뉴스 검색어 (쉼표로)</label>
      <textarea rows={2} value={stockKw} onChange={(e) => setStockKw(e.target.value)} style={{ width: '100%' }} />
      <div className="row">
        <label className="hint">
          본문 읽을 기사 수
          <input type="number" min={0} max={30} value={bodyFetch} onChange={(e) => setBodyFetch(e.target.value)} />
        </label>
        <label className="hint">
          장중 빠른 갱신 (분, 0=끔)
          <input type="number" min={0} max={60} value={every} onChange={(e) => setEvery(e.target.value)} />
        </label>
        <label className="hint">
          퍼플렉시티 검색어 수
          <input type="number" min={0} max={15} value={pq} onChange={(e) => setPq(e.target.value)} />
        </label>
      </div>
      <label className="hint">조사 방향 메모 (AI 분석이 읽어요)</label>
      <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} style={{ width: '100%' }} />
      <input placeholder="바꾸는 이유 (기록에 남아요)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%', marginTop: 8 }} />
      <button
        type="button"
        disabled={busy}
        style={{ marginTop: 8, width: '100%' }}
        onClick={() =>
          onSave(
            {
              coin: { ...s.coin, newsKeywords: split(coinKw) },
              stock: { ...s.stock, newsKeywords: split(stockKw), intradayEveryMin: Number(every) },
              news: { ...s.news, bodyFetch: Number(bodyFetch) },
              ai: { ...s.ai, perplexityQueries: Number(pq) },
              notes,
            },
            reason,
          )
        }
      >
        설정 저장 (새 버전)
      </button>
    </details>
  );
}


function PerplexityCredit({ p, onAdd, busy }) {
  const [amount, setAmount] = useState('');
  if (!p) return null;
  const low = p.remainingUsd != null && p.remainingUsd < 2;
  return (
    <div style={{ marginTop: 10 }}>
      <p className="hint" style={{ marginBottom: 4 }}>
        퍼플렉시티 크레딧: 충전 <b>${p.creditedUsd}</b> · 쓴 돈 <b>${p.spentUsd}</b> · 남은 돈{' '}
        <b style={{ color: low ? '#c0392b' : undefined }}>${p.remainingUsd}</b> · 요청 {p.requests}번(검색어 {p.queries}개) · 마지막 {ago(p.lastAt)}
      </p>
      <p className="hint" style={{ marginTop: 0 }}>쓴 돈은 요청 1번 $0.005 로 우리가 센 값이에요. 정확한 잔액은 퍼플렉시티 콘솔에서 확인하세요.</p>
      <details>
        <summary className="hint">충전 기록 {p.credits?.length || 0}건 · 새로 충전했으면 여기 기록</summary>
        <ul style={{ paddingLeft: 18 }}>
          {(p.credits || []).map((c, i) => (
            <li key={i} className="hint">
              {formatTime(c.at)} ${c.amountUsd} {c.note}
            </li>
          ))}
        </ul>
        <div className="row">
          <input placeholder="충전 금액 ($)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button type="button" className="secondary" disabled={busy || !Number(amount)} onClick={() => onAdd(Number(amount)).then(() => setAmount(''))}>
            충전 기록
          </button>
        </div>
      </details>
    </div>
  );
}

export default function MarketConsole() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const alive = useRef(true);

  const load = useCallback(() => api('/api/market').then((d) => alive.current && setData(d)), [api]);

  useEffect(() => {
    alive.current = true;
    load().catch((e) => setError(e.message));
    return () => {
      alive.current = false;
    };
  }, [load]);

  async function refresh() {
    setError('');
    setBusy('refresh');
    try {
      const { requestedAt } = await api('/api/market', { method: 'POST', body: JSON.stringify({ action: 'refresh' }) });
      setNotice('노트북 수집기에 갱신을 요청했어요. 코인은 1분, 주식은 2~3분쯤 걸려요.');
      const deadline = Date.now() + WAIT_MS;
      while (alive.current && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const d = await api('/api/market');
        if (!alive.current) return;
        setData(d);
        if ((d.coin?.at || 0) > requestedAt && (d.stock?.at || 0) > requestedAt) break;
      }
      setNotice('');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function analyze() {
    setError('');
    setBusy('analyze');
    setNotice('AI 가 분석 중이에요 (퍼플렉시티 검색 + 분석, 30초~1분).');
    try {
      await api('/api/market', { method: 'POST', body: JSON.stringify({ action: 'analyze' }) });
      await load();
      setNotice('');
    } catch (e) {
      setError(e.message);
      setNotice('');
    } finally {
      setBusy('');
    }
  }

  async function saveSettings(settings, reason) {
    setError('');
    setBusy('settings');
    try {
      const { settings: saved } = await api('/api/market', { method: 'POST', body: JSON.stringify({ action: 'saveSettings', settings, reason }) });
      setNotice(`조사 설정 v${saved.version} 저장. 바뀐 것: ${saved.changes.map((c) => c.path).join(', ')}`);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function addCredit(amountUsd) {
    setError('');
    setBusy('credit');
    try {
      await api('/api/market', { method: 'POST', body: JSON.stringify({ action: 'addCredit', amountUsd, note: '사장님 기록' }) });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  if (!data) return <p className="hint">{error || '불러오는 중…'}</p>;
  const c = data.collector || {};
  const keys = { ...(c.keys || {}), ...(c.stockKeys || {}) };
  const runs = c.lastRuns || {};

  return (
    <>
      <section className="panel">
        <div className="section-head">
          <h2>수집기 (노트북)</h2>
          <span className={`badge ${c.online ? 'on' : ''}`}>
            <span className="dot" />
            {c.online ? '연결됨' : '연결 안 됨'}
          </span>
        </div>
        <p className="hint">
          마지막 신호 {ago(c.lastSeenAt)} · 코인 {ago(runs.coin?.at)} · 주식 {ago(runs.stock?.at)}
          {runs.stock?.mode === 'fast' ? ' (장중 빠른 갱신)' : ''}
        </p>
        <BodyStats stats={c.newsBody} />
        <div className="chips">
          <span className={`chip ${keys.toss ? 'chip-on' : ''}`}>토스 {keys.toss ? '있음' : '없음'}</span>
          <span className={`chip ${keys.dart ? 'chip-on' : ''}`}>DART {keys.dart ? '있음' : '없음'}</span>
          <span className={`chip ${keys.krx ? 'chip-on' : ''}`}>KRX {keys.krx ? '있음' : '없음'}</span>
          <span className={`chip ${keys.naver ? 'chip-on' : ''}`}>뉴스 {c.newsMode === 'kskill-proxy' ? '무료 프록시' : keys.naver ? '네이버 키' : '-'}</span>
          <span className={`chip ${data.siteKeys?.perplexity ? 'chip-on' : ''}`}>퍼플렉시티 {data.siteKeys?.perplexity ? '있음' : '없음'}</span>
        </div>
        {['coin', 'stock'].map((k) =>
          runs[k]?.errors?.length ? (
            <details key={k} style={{ marginTop: 8 }}>
              <summary className="hint">
                {k === 'coin' ? '코인' : '주식'} 마지막 수집 경고 {runs[k].errors.length}건
              </summary>
              <ul style={{ paddingLeft: 18 }}>
                {runs[k].errors.map((e, i) => (
                  <li key={i} className="hint">
                    {e.where}: {e.message}
                  </li>
                ))}
              </ul>
            </details>
          ) : null,
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="secondary" disabled={Boolean(busy) || !c.online} onClick={refresh}>
            {busy === 'refresh' ? '모으는 중…' : '지금 갱신'}
          </button>
          <button type="button" disabled={Boolean(busy)} onClick={analyze}>
            {busy === 'analyze' ? '분석 중…' : 'AI 분석 지금'}
          </button>
        </div>
        {!c.online ? <p className="hint">노트북에서 수집기(mpc-market)가 켜져 있어야 [지금 갱신]을 쓸 수 있어요.</p> : null}
        {notice ? <p className="msg">{notice}</p> : null}
        {error ? <p className="msg error">{error}</p> : null}
      </section>

      <section className="panel">
        <h2>AI 분석</h2>
        <PerplexityCredit p={data.perplexity} onAdd={addCredit} busy={Boolean(busy)} />
        <Brief brief={data.brief} />
      </section>

      <section className="panel">
        <h2>국내 주식</h2>
        <StockPanel stock={data.stock} />
        <News items={data.stock?.news?.items} />
      </section>

      <section className="panel">
        <h2>코인</h2>
        <CoinPanel coin={data.coin} />
        <News items={data.coin?.news?.items} />
      </section>

      <SettingsEditor key={data.settings?.version || 0} doc={data.settings} onSave={saveSettings} busy={Boolean(busy)} />
    </>
  );
}
