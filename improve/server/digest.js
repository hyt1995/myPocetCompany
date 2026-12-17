// 읽기 전용 디지스트: GET /api/improve/digest?token=<DIGEST_TOKEN>  (&format=json 이면 JSON)
// 매일 06:00 개발 세션이 WebFetch 로 읽고, 승인된 개발 카드 → 반복 손실 원인 → 수집기 오류 → research_gaps 순으로 고친다.
// 개인정보·키·계좌 숫자 없음 (모의 성과·프로그램 상태만). DIGEST_TOKEN 이 없으면 꺼져 있다.

import { createHash, timingSafeEqual } from 'node:crypto';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { CAUSES, COLLECTIONS, KINDS, LOOKBACK_DAYS, STATUS, kstDate } from '../protocol.mjs';
import { getCollectorStatus, getLatest, getWorkerStatus, requireDb } from '../core/server';

const DAY = 86400_000;
const h = (s) => createHash('sha256').update(String(s)).digest();

export function digestEnabled() {
  return String(process.env.DIGEST_TOKEN || '').length >= 16;
}

export function tokenOk(given) {
  if (!digestEnabled() || !given) return false;
  return timingSafeEqual(h(given), h(process.env.DIGEST_TOKEN));
}

const kstTime = (ms) => (ms ? new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '-');
const won = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${Math.round(x).toLocaleString('ko-KR')}원`);
const pct = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);

export async function buildDigest() {
  const db = requireDb();
  const [runSnap, cardSnap, worker, collector, brief] = await Promise.all([
    getDocs(query(collection(db, COLLECTIONS.runs), orderBy('at', 'desc'), limit(1))),
    getDocs(query(collection(db, COLLECTIONS.cards), where('createdAt', '>=', Date.now() - 30 * DAY), orderBy('createdAt', 'desc'), limit(100))),
    getWorkerStatus().catch(() => null),
    getCollectorStatus().catch(() => null),
    getLatest('brief').catch(() => null),
  ]);
  const run = runSnap.docs[0]?.data() || null;
  const cards = cardSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return {
    at: Date.now(),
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

export function digestMarkdown(d) {
  const L = [];
  L.push(`# 투자운영 디지스트 (${kstTime(d.at)} 한국 시간)`, '');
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
  if (!r) L.push('- 아직 분석 기록이 없어요 (05:30 크론 또는 /improve [지금 분석]).');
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
