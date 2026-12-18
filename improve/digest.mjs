// 디지스트 만들기 (순수 함수, Firestore 없음). 노트북 mpc-improve 가 만들어 mpc_imp_digest/latest 에 저장하고,
// 사이트 /api/improve/digest 는 그 문서 1개만 읽어 보여 준다 (토큰 없음, 열 때마다 읽기 1번).
// 넣지 않는 것: 키·비밀값·계좌번호·실계좌 금액. 넣는 것: 모의 성적·안 산 이유·카드·프로그램 상태·오류.

import { CAUSES, KINDS, LOOKBACK_DAYS, STATUS, kstDate } from './protocol.mjs';

const kstTime = (ms) => (ms ? new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '-');
const won = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x).toLocaleString('ko-KR')}원`);
const pct = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);

// 읽어 온 문서들 → 디지스트 자료 (모양은 예전 사이트 buildDigest 와 같다)
export function digestData({ run = null, cards = [], worker = null, collector = null, brief = null, now = Date.now() }) {
  return {
    at: now,
    run,
    devApproved: cards.filter((c) => c.kind === 'dev' && c.status === 'approved'),
    open: cards.filter((c) => c.status === 'open'),
    decided: cards.filter((c) => c.status !== 'open').slice(0, 10),
    worker: worker && { online: worker.online, lastSeenAt: worker.lastSeenAt, lastTick: worker.lastTick, session: worker.session, errors: worker.errors },
    collector: collector && {
      online: collector.online,
      lastSeenAt: collector.lastSeenAt,
      lastRuns: Object.fromEntries(Object.entries(collector.lastRuns || {}).map(([k, r]) => [k, { at: r.at, ok: r.ok, mode: r.mode || null, errors: (r.errors || []).slice(0, 5) }])),
      newsBody: collector.newsBody || null,
    },
    researchGaps: brief ? { at: brief.at || null, gaps: brief.researchGaps || [] } : null,
  };
}

// 비밀값이 오류 문구 등에 섞여 들어가지 않게 가린다 (노트북 .env 값 + 흔한 모양)
export function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '');
  for (const v of secrets) if (v && String(v).length >= 8) out = out.split(String(v)).join('***');
  return out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1***')
    .replace(/((?:client_secret|secret|token|apikey|api_key|appkey|password)=)[^&\s"']+/gi, '$1***');
}

export function digestMarkdown(d) {
  const L = [];
  L.push(`# 투자운영 디지스트`, '', `요약 만든 시각: ${kstTime(d.at)} (한국 시간) · 개선 분석: ${d.run ? `${d.run.day} ${kstTime(d.run.at)}` : '아직 없음'}`, '');
  L.push('## 1. 승인된 개발 필요 카드 (다음 개발 세션이 만든다)');
  if (!d.devApproved.length) L.push('- 없음');
  for (const c of d.devApproved) {
    L.push(`- [${c.key}] ${c.title} (승인 ${kstTime(c.decidedAt)}, 카드 ${c.id})`, `  - 문제: ${c.problem}`);
    for (const x of c.change || []) L.push(`  - ${x.label}: ${x.to}`);
    if (c.note) L.push(`  - 사장님 메모: ${c.note}`);
  }
  L.push('');

  const r = d.run;
  L.push(`## 2. 주식 직원 성과·반복 손실 원인 (지난 ${LOOKBACK_DAYS}일, 모의)`);
  if (!r) L.push('- 아직 분석 기록이 없어요 (노트북 mpc-improve 가 장 운영일 15:40 에 계산, 또는 /improve [지금 분석]).');
  else {
    L.push(`분석 ${r.day} (${kstTime(r.at)}, ${r.trigger}) · 지난 ${LOOKBACK_DAYS}일 거래 ${r.tradesWeek}번`, '');
    L.push('| 직원 | 켜짐 | 규칙표 | 거래 | 승률 | 손익 | 전체 수익률 | 반복 원인 |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const m of r.members) {
      L.push(`| ${m.name} | ${m.active ? 'O' : '-'} | v${m.rulesVersion} | ${m.trades} | ${m.winRate == null ? '-' : `${m.winRate}%`} | ${won(m.pnl)} | ${pct(m.returnPct)} | ${m.repeated.map((k) => CAUSES[k]?.label || k).join(', ') || '-'} |`);
    }
    for (const m of r.members.filter((x) => x.causes.length)) {
      L.push('', `- ${m.name} 손실 원인: ${m.causes.map((c) => `${c.label} ${c.count}번(${won(c.pnl)})`).join(' · ')}`);
      if (m.worst) L.push(`  - 가장 큰 손실: ${m.worst.name} ${won(m.worst.pnl)} (${m.worst.pnlPct}%, ${m.worst.reason})`);
    }
    const rp = r.members.filter((m) => m.replay);
    L.push('', `### 장중 기록으로 다시 돌려 보기·놓친 기회 (기록 ${r.replayDays?.length || 0}일${r.replayDays?.length ? `: ${r.replayDays[0]}~${r.replayDays.at(-1)}` : ''})`);
    if (!rp.length) L.push('- 아직 장중 기록이 없어요 (노트북 mpc-stock 업데이트 뒤 장 운영일부터 쌓임).');
    for (const m of rp) {
      const x = m.replay;
      const f = x.fidelity ? ` · 실제와 산 종목 ${x.fidelity.pct}% 일치(${x.fidelity.days}일)` : '';
      L.push(`- ${m.name}: 지금 규칙표로 다시 돌리면 거래 ${x.trades}번 ${won(x.pnl)} (승률 ${x.winRate ?? '-'}%)${f}`);
      const ms = x.missed;
      if (ms?.looked) {
        L.push(`  - 놓친 기회: 살펴보고 안 산 ${ms.looked}개 중 +${ms.target}% 이상 오른 것 ${ms.missed}개${ms.byReason.length ? ` — 이유: ${ms.byReason.map((b) => `${b.reason} ${b.missed}/${b.looked}`).join(' · ')}` : ''}`);
        for (const t of ms.top.slice(0, 3)) L.push(`    - ${t.day} ${t.name}(${t.symbol}) 최고 +${t.maxUpPct}% · 마감 ${pct(t.closePct)} · ${t.reason}`);
      }
    }
    if (r.blockers?.length) {
      L.push('', '### 마지막 장 운영일에 못 산·안 산 이유 (판단 횟수)');
      for (const b of r.blockers) {
        const all = [...b.notes, ...b.skipped].map((x) => `${x.k} ${x.n}`).join(' · ');
        L.push(`- ${b.name} (${b.day}, 판단 ${b.ticks}번): ${all || '-'}`);
      }
    }
  }
  L.push('');

  L.push('## 3. 제안 카드');
  L.push(`- 결정 기다림 ${d.open.length}장${d.open.length ? `: ${d.open.map((c) => `[${KINDS[c.kind]}] ${c.title}`).join(' / ')}` : ''}`);
  for (const c of d.decided) L.push(`- ${STATUS[c.status] || c.status}: [${KINDS[c.kind]}] ${c.title}${c.error ? ` — ${c.error}` : ''}`);
  L.push('');

  L.push('## 4. 노트북 프로그램');
  const w = d.worker;
  if (w) {
    const lt = w.lastTick || {};
    L.push(`- mpc-stock: ${w.online ? '연결됨' : '연결 안 됨'} · 마지막 신호 ${kstTime(w.lastSeenAt)} · 마지막 판단 ${kstTime(lt.at)}${lt.error ? ` · 판단 오류: ${lt.error}` : ''}${lt.note ? ` · ${lt.note}` : ''}`);
    for (const e of w.errors || []) L.push(`  - 오류 ${kstTime(e.at)} ${e.where}: ${e.message}`);
  } else L.push('- mpc-stock: 상태 문서 없음 (설치 전?)');
  const c = d.collector;
  if (c) {
    L.push(`- mpc-market: ${c.online ? '연결됨' : '연결 안 됨'} · 마지막 신호 ${kstTime(c.lastSeenAt)}`);
    for (const [k, x] of Object.entries(c.lastRuns || {})) {
      L.push(`  - ${k} 마지막 수집 ${kstTime(x.at)}${x.mode === 'fast' ? ' (장중 빠른 갱신)' : ''} ${x.ok ? '정상' : '오류 있음'}`);
      for (const e of x.errors || []) L.push(`    - ${e.where || ''}: ${e.message || e}`);
    }
    for (const [k, b] of Object.entries(c.newsBody || {})) {
      if (!b?.tried) continue;
      const fails = (b.hosts || []).filter((h) => h.fail > 0).slice(0, 6);
      L.push(`  - ${k} 뉴스 본문 읽기 ${b.date}: ${b.ok}/${b.tried} 성공${fails.length ? ` · 실패 많은 언론사: ${fails.map((h) => `${h.host} ${h.fail}/${h.tried}(${Object.keys(h.reasons || {}).join('·')})`).join(', ')}` : ''}`);
    }
  } else L.push('- mpc-market: 상태 문서 없음');
  L.push('');

  L.push('## 5. AI 분석이 부족하다고 한 점 (research_gaps, 최신 분석)');
  const g = d.researchGaps;
  if (!g?.gaps?.length) L.push('- 없음');
  else {
    L.push(`(${kstTime(g.at)}${g.at && kstDate(g.at) !== kstDate(d.at) ? ', 오늘 것 아님' : ''})`);
    for (const x of g.gaps) L.push(`- ${x}`);
  }
  L.push('');
  return L.join('\n');
}

// 사이트 /api/improve/digest 응답. read = 저장된 디지스트 문서 1개를 읽는 함수 (사이트는 Firestore getDoc 1번, 테스트는 가짜)
export async function serveDigest(url, read) {
  const d = await read();
  const json = url.searchParams.get('format') === 'json';
  const headers = { 'cache-control': 'no-store' };
  if (!d) {
    const msg = '아직 디지스트가 없어요. 노트북 mpc-improve 가 켜져 있으면 장 운영일 15:40 (또는 /improve [지금 분석]) 뒤에 생겨요.';
    return json ? Response.json({ error: msg }, { status: 404, headers }) : new Response(`# 투자운영 디지스트\n\n${msg}\n`, { status: 404, headers: { ...headers, 'content-type': 'text/markdown; charset=utf-8' } });
  }
  if (json) return Response.json({ madeAt: d.at, madeAtKst: kstTime(d.at), ...(d.data || {}) }, { headers });
  return new Response(d.markdown || '', { headers: { ...headers, 'content-type': 'text/markdown; charset=utf-8' } });
}
