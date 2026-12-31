'use client';

// 전략(직원) 목록과 고치기. 여기서는 전략만 저장한다. 저장하면 노트북 mpc-coin 이 받아 과거 시험을 하고, 통과하면 모의매매를 새로 시작한다 (뉴스·급증은 바로).

import { useState } from 'react';
import { describeRules, validateRules } from '../rules.mjs';
import { formatTime } from '../core/client';
import { cls, pct, won } from './format';
import RuleEditor from './RuleEditor';

const STATUS = {
  running: '모의매매 중', off: '꺼짐', ended: '모의 탈락 → 꺼짐', waiting: '과거 시험 기다리는 중 (통과하면 시작)', blocked: '과거 시험 통과 못 함 → 새로 안 삼', bad: '전략 검사 실패 → 실행 안 함',
};
const RANK = { running: 0, waiting: 1, bad: 2, blocked: 3, ended: 4, off: 5 };

// 노트북 결과는 '그 버전'의 것만 보여 준다. 방금 고쳤거나 켰으면 아직 옛 결과라서 기다리는 중으로 본다.
export function viewOf(m, results) {
  const r = results?.members?.[m.id] || {};
  const v = m.rulesVersion || 1;
  const bt = r.bt?.version === v ? r.bt : null;
  const paper = r.paper?.version === v && r.paper.activatedAt === (m.activatedAt || 0) ? r.paper : null;
  let status = r.status || 'waiting';
  if (!m.active) status = 'off';
  else if (!['running', 'ended', 'bad', 'blocked'].includes(status) || (['running', 'ended'].includes(status) && !paper) || (status === 'blocked' && !bt)) status = 'waiting';
  return { status, why: r.why || '', bt, paper };
}

function Member({ m, view, busy, act, api }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [versions, setVersions] = useState(null);
  const { status, bt, paper } = view;
  const valid = validateRules(m.rules);
  const copy = () => {
    const name = window.prompt('새 직원 이름을 적어 주세요. 꺼진 채로 만들어져요.', `${m.name} 2`);
    if (name) act('복사했어요. 새 직원을 고친 뒤 켜 주세요.', { action: 'copyMember', memberId: m.id, name });
  };
  const toggle = () => {
    if (!m.active || window.confirm(`${m.name} 의 모의매매를 끌까요? 다시 켜면 성적을 처음부터 새로 재요.`)) act(m.active ? '껐어요.' : '켰어요. 노트북이 곧 시작해요.', { action: 'setActive', memberId: m.id, active: !m.active });
  };
  return (
    <div style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '10px 0' }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 15 }}>
          <b>{open ? '▾' : '▸'} {m.name}</b>
          <b className={cls(paper?.won)} style={{ whiteSpace: 'nowrap' }}>{paper?.n ? won(paper.won) : paper?.open?.length ? `보유 ${paper.open.length}개` : '아직 안 삼'}</b>
        </span>
        <span className="hint" style={{ display: 'block', fontSize: 13, margin: '2px 0 0' }}>
          {STATUS[status]} · {paper?.open?.length ? `보유 ${paper.open.map((o) => `${o.coin} ${pct(o.net)}`).slice(0, 3).join(', ')} · ` : ''}판 거래 {paper?.n || 0}번 평균 {pct(paper?.avg)} · 과거 시험 {bt ? `${bt.verdict} ${pct(bt.avg)}` : '없음'}
        </span>
      </button>
      {open && (
        <div style={{ marginTop: 8, fontSize: 14 }}>
          {view.why && <p className="msg error">{view.why}</p>}
          {m.why && <p className="hint">{m.why}</p>}
          <b>전략 v{m.rulesVersion || 1}</b>
          <div style={{ margin: '4px 0 10px' }}>
            {(valid.ok ? describeRules(valid.rules) : valid.problems).map((t, i) => <div key={i} style={{ paddingLeft: t.startsWith('·') ? 10 : 0 }}>{t}</div>)}
          </div>
          {bt && (
            <p style={{ margin: '0 0 8px' }}>
              <b>과거 시험 {bt.verdict}</b> ({bt.days}일, 거래 {bt.n}번)
              <br />
              거래당 평균 <b className={cls(bt.avg)}>{pct(bt.avg)}</b> · 아무 때나 샀다면 {pct(bt.base)} · 최근 1년 <b className={cls(bt.recent)}>{pct(bt.recent)}</b>
              <br />
              <span className="hint">{bt.why}<br />지금 업비트에 있는 코인으로만 시험해서 실제보다 좋게 나와요 (상장 폐지된 코인이 빠짐).</span>
            </p>
          )}
          {paper && (
            <div style={{ marginBottom: 8 }}>
              <b>모의매매</b> ({formatTime(paper.startAt)}부터) {paper.verdict}
              {paper.open.length > 0 && <div>보유: {paper.open.map((o) => `${o.coin} ${pct(o.net)}`).join(', ')}</div>}
              {paper.recent.map((t) => (
                <div key={`${t.coin}${t.at}`} className="hint" style={{ fontSize: 13, margin: 0 }}>{formatTime(t.at)} {t.coin} <span className={cls(t.net)}>{pct(t.net)}</span> · {t.reason}</div>
              ))}
            </div>
          )}
          {edit ? (
            <RuleEditor member={m} busy={busy} onCancel={() => setEdit(false)} onSave={async (rules, reason) => {
              if (await act('저장했어요. 노트북이 과거 시험을 하고, 통과하면 모의매매를 새로 시작해요. 몇 분 뒤 새로고침해 주세요.', { action: 'saveRules', memberId: m.id, rules, reason, version: m.rulesVersion || 1 })) setEdit(false);
            }} />
          ) : (
            <div className="row">
              <button type="button" disabled={busy} onClick={() => setEdit(true)}>전략 고치기</button>
              <button type="button" className="secondary" disabled={busy} onClick={copy}>복사</button>
              <button type="button" className="secondary" disabled={busy} onClick={toggle}>{m.active ? '끄기' : '켜기'}</button>
            </div>
          )}
          {m.active && status === 'ended' && !edit && (
            <button type="button" className="secondary" disabled={busy} style={{ width: '100%', marginTop: 6 }} onClick={() => act('다시 시작해요.', { action: 'setActive', memberId: m.id, active: true })}>
              모의매매 처음부터 다시
            </button>
          )}
          {(m.rulesVersion || 1) > 1 && (
            <details style={{ marginTop: 8 }} onToggle={(e) => e.currentTarget.open && !versions && api(`/api/coins?versions=${m.id}`).then((r) => setVersions(r.versions)).catch(() => setVersions([]))}>
              <summary className="hint">고친 기록</summary>
              {(versions || []).map((v) => <div key={v.version} className="hint" style={{ fontSize: 13 }}>v{v.version} · {formatTime(v.savedAt)} · {v.reason || '이유 없음'}</div>)}
            </details>
          )}
        </div>
      )}
    </div>
  );
}

export default function Strategies({ members, results, online, api, reload }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const act = async (done, body) => {
    setBusy(true); setMsg(''); setErr('');
    try {
      await api('/api/coins', { method: 'POST', body: JSON.stringify(body) });
      await reload();
      setMsg(done);
      return true;
    } catch (e) {
      setErr(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const list = members.map((m) => ({ m, view: viewOf(m, results) }))
    .sort((a, b) => RANK[a.view.status] - RANK[b.view.status] || (b.view.paper?.won ?? -Infinity) - (a.view.paper?.won ?? -Infinity) || (b.view.bt?.avg ?? -Infinity) - (a.view.bt?.avg ?? -Infinity));
  const live = list.filter((x) => RANK[x.view.status] <= 2);
  const rest = list.filter((x) => RANK[x.view.status] > 2);
  const badFeeds = Object.entries(results?.feeds || {}).filter(([, ok]) => !ok).map(([k]) => k);
  const warns = [
    ...Object.values(results?.jobs || {}).filter((j) => j && !j.ok).map((j) => j.message),
    ...(results?.problems || []),
    ...(badFeeds.length ? [`못 읽는 뉴스·공지: ${badFeeds.map((k) => `${k}${results.feedErrors?.[k] ? ` (${results.feedErrors[k]})` : ''}`).join(', ')}`] : []),
  ];
  const row = ({ m, view }) => <Member key={`${m.id}-${m.rulesVersion}`} m={m} view={view} busy={busy} act={act} api={api} />;
  return (
    <section className="panel ask">
      <h2>전략 {members.length}개 (모의 {list.filter((x) => x.view.status === 'running').length}개 도는 중)</h2>
      {results?.team && (
        <p style={{ fontSize: '1.05em' }}>
          <b>코인팀 {results.team.month} 모의 손익 <span className={cls(results.team.won)}>{won(results.team.won)}</span> / 목표 {won(results.team.goal)}</b>
          {` · 판 거래 ${results.team.n}번 · 보유 ${results.team.open}개`}
          {results.team.top?.length ? <><br /><span className="hint">{results.team.top.map((t) => `${t.name} ${won(t.won)}(${t.n}번)`).join(' · ')}</span></> : null}
        </p>
      )}
      <p className="hint">
        지금 시세를 15분마다 받아 가짜 돈으로 한 번에 {won(results?.krwPerTrade || 1000000)}씩 사는 시험이에요. 비용을 뺀 값이고, 거래 20번이나 2주 뒤 진 전략은 자동으로 꺼져요. 과거 시험은 참고로만 보여 주고 거르지 않아요 (사장님 2026-12-31: 지금 장은 과거와 달라서). 웹 전략은 ① 원본 · ② 검증 · ③ 우리 맞춤 세 판을 같이 돌려요.
        {` 지금 보유 ${list.reduce((n, x) => n + (x.view.paper?.open?.length || 0), 0)}개, 판 거래 ${list.reduce((n, x) => n + (x.view.paper?.n || 0), 0)}번.`}
        {results?.paperAt ? ` 마지막 계산 ${results.paperAt}` : ''}
      </p>
      {!online && <p className="msg error">노트북 프로그램(mpc-coin)이 연결 안 됨. 전략은 저장되지만 계산은 켜진 뒤에 해요.</p>}
      {warns.length > 0 && (
        <details>
          <summary className="hint">⚠ 자료 문제 {warns.length}가지</summary>
          {warns.map((w) => <p key={w} className="hint">{w}</p>)}
        </details>
      )}
      {msg && <p className="msg">{msg}</p>}
      {err && <p className="msg error">{err}</p>}
      {results?.money && (
        <p className="hint">
          시장에 들어온 돈: 비트코인 ETF 5일 <b className={cls(results.money.etf)}>{results.money.etf == null ? '모름' : `${results.money.etf > 0 ? '+' : ''}${(results.money.etf / 100).toFixed(1)}억 달러`}</b> ({results.money.etfDate})
          {' · '}스테이블코인 7일 <b className={cls(results.money.stable)}>{pct(results.money.stable)}</b>
          <br />자료: SoSoValue · <a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noreferrer">TFTC</a> · DefiLlama
        </p>
      )}
      {results?.blocked?.length > 0 && (
        <details>
          <summary>거래소 경고 코인 {results.blocked.length}개 (모든 전략이 안 삼)</summary>
          <p className="hint">{results.blocked.map((b) => `${b.coin} (${b.why})`).join(', ')}</p>
        </details>
      )}
      {results?.surges && (
        <details>
          <summary>거래대금이 갑자기 늘어난 코인 (최근 {results.surges.length}개)</summary>
          <p className="hint">업비트 원화 코인 전체를 5분마다 봐서, 10분 거래대금이 앞 하루 평균의 5배를 넘고 값도 1% 넘게 오른 코인이에요. 샀다는 뜻은 아니에요.</p>
          {results.surges.map((s) => (
            <div key={`${s.at}${s.coin}`} style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '6px 0', fontSize: 13 }}>
              <b>{s.coin}</b> · {formatTime(s.at)} · 거래대금 {Math.round(s.x)}배 · 10분에 {pct(s.up)} · 그때 오늘 {pct(s.day)}
            </div>
          ))}
        </details>
      )}
      {results?.news && (
        <details>
          <summary>외국 기사: 호재·악재 {results.news.length}개</summary>
          {!results.news.length && <p className="hint">아직 호재·악재로 본 새 기사가 없어요. 아래에서 읽고 넘긴 기사를 볼 수 있어요.</p>}
          {results.news.map((a) => (
            <div key={`${a.at}${a.title}`} style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '8px 0', fontSize: 13 }}>
              <b className={a.good ? 'up' : 'down'}>{a.good ? '호재' : a.weak ? '약한 악재 (안 사기만)' : '악재 (팔기)'}</b> · {a.coins.includes('ALL') ? '시장 전체' : a.coins.join(', ')} · {a.source} · {formatTime(a.at)}
              <br />
              {/^https?:\/\//.test(a.url) ? <a href={a.url} target="_blank" rel="noreferrer">{a.title}</a> : a.title}
            </div>
          ))}
        </details>
      )}
      {results?.read?.length > 0 && (
        <details>
          <summary>읽었지만 안 쓴 기사 (최근 {results.read.length}개)</summary>
          {results.read.map((a) => (
            <div key={`${a.published}${a.title}`} className="hint" style={{ borderTop: '1px solid rgba(128,128,128,.25)', padding: '6px 0', margin: 0, fontSize: 13 }}>
              {formatTime(a.published)} · {a.source} · <b>{a.why}</b>
              <br />
              {/^https?:\/\//.test(a.url) ? <a href={a.url} target="_blank" rel="noreferrer">{a.title}</a> : a.title}
            </div>
          ))}
        </details>
      )}
      {!members.length && <p className="hint">아직 전략이 없어요. 노트북에서 mpc-coin 을 처음 켜면 기본 전략이 만들어져요.</p>}
      {live.map(row)}
      {rest.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary>쉬는 전략 {rest.length}개</summary>
          {rest.map(row)}
        </details>
      )}
    </section>
  );
}
