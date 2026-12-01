// 보고서 조립: 숫자 표는 프로그램이 만들고(AI 토큰 0), 글은 장별로 받은 것을 순서대로 붙인다.
// 외부 의존 없음 → marketing/test 에서 테스트.

export const CHAPTERS = [
  { n: 0, title: '이번 주 핵심 판단', part: 'C' },
  { n: 1, title: '시장 성적표', part: 'program' },
  { n: 2, title: '시장을 움직인 사건', part: 'A' },
  { n: 3, title: '업종·테마 흐름', part: 'A' },
  { n: 4, title: '코인 시장', part: 'A' },
  { n: 5, title: '정치·정책·규제', part: 'B' },
  { n: 6, title: '핫 검색어 TOP 20', part: 'B' },
  { n: 7, title: '해외 판매 시장', part: 'B' },
  { n: 8, title: '이번 주 개념 정리', part: 'B' },
  { n: 9, title: '지난주 전망 복기', part: 'C' },
  { n: 10, title: '다음 주 일정과 시나리오', part: 'C' },
  { n: 11, title: '회사에 주는 의미와 제안', part: 'C' },
];

export const chapterHeading = (n) => `## ${n}. ${CHAPTERS.find((c) => c.n === n).title}`;

const fmt = (v, digits) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const d = digits ?? (Math.abs(v) >= 1000 ? 0 : 2);
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const sign = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${fmt(v, 2)}%`);
const cell = (s) => String(s ?? '').replace(/\|/g, '／').replace(/\n/g, ' ');

// 1장 시장 성적표
export function marketTable({ indices = [], fx = [], crypto = [] }, refs) {
  const rows = [];
  for (const i of indices) {
    rows.push(['증시', i.name, fmt(i.close, 2), sign(i.changePct), '—', '—', i.ref ? `[${i.ref}]` : '']);
  }
  for (const f of fx) {
    if (!Number.isFinite(f.close)) continue;
    rows.push(['환율', f.label, fmt(f.close, 2), sign(f.changePct), sign(f.monthChangePct), `${fmt(f.high, 2)} / ${fmt(f.low, 2)}`, `[${refs.fx}]`]);
  }
  for (const c of crypto) {
    if (c.krw) {
      rows.push(['코인', `${c.label} (원)`, fmt(c.krw.close, 0), sign(c.krw.changePct), sign(c.krw.monthChangePct), `${fmt(c.krw.high, 0)} / ${fmt(c.krw.low, 0)}`, `[${refs.upbit}]`]);
    }
    if (c.usd) {
      rows.push(['코인', `${c.label} (달러)`, fmt(c.usd.close, 0), sign(c.usd.changePct), sign(c.usd.monthChangePct), `${fmt(c.usd.high, 0)} / ${fmt(c.usd.low, 0)}`, `[${refs.gecko}]`]);
    }
    if (Number.isFinite(c.premium)) rows.push(['코인', `${c.label} 김치 프리미엄`, sign(c.premium), '—', '—', '—', `[${refs.upbit}][${refs.gecko}]`]);
  }
  if (!rows.length) return '이번 주는 시장 숫자를 확보하지 못했어요.';
  const head = '| 구분 | 항목 | 주간 종가 | 주간 등락 | 4주 등락 | 주간 고점 / 저점 | 출처 |\n|---|---|---|---|---|---|---|';
  return `${head}\n${rows.map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')}\n\n증시 숫자는 기사에서, 환율·코인은 공개 시세에서 프로그램이 계산했어요. 코인 김치 프리미엄 = 업비트 원화 가격 ÷ (해외 달러 가격 × 원/달러) − 1.`;
}

// 6장 핫 검색어 표. trendsTop: 구글 트렌드 주간 순위, keywords: 취재 카드(이유·분류·돈 냄새)
export function keywordTable(trendsTop = [], keywords = [], refs) {
  const byName = new Map(keywords.map((k) => [k.keyword.replace(/\s+/g, ''), k]));
  const rows = [];
  if (trendsTop.length) {
    for (const t of trendsTop) {
      const k = byName.get(t.title.replace(/\s+/g, '')) || {};
      rows.push([t.rank, t.title, k.why ? `${k.why}${k.ref ? ` [${k.ref}]` : ''}` : '확인 못 함', k.category || '—', t.trafficLabel || '—', k.money ? `${k.money}${k.moneyWhy ? ` — ${k.moneyWhy}` : ''}` : '—']);
    }
  } else {
    keywords.slice(0, 20).forEach((k, i) => {
      rows.push([i + 1, k.keyword, `${k.why}${k.ref ? ` [${k.ref}]` : ''}`, k.category || '—', '—', `${k.money}${k.moneyWhy ? ` — ${k.moneyWhy}` : ''}`]);
    });
  }
  if (!rows.length) return '이번 주 검색어 자료를 확보하지 못했어요.';
  const basis = trendsTop.length
    ? `구글 트렌드 한국 급상승 검색어(하루 3번 기록, 7일 합산) 기준 [${refs.trends}]. 검색량은 구글이 보여 주는 대략값이에요.`
    : '구글 트렌드 기록이 없는 주라 웹 검색으로 화제 검색어를 모았어요. 순위는 화제성 순이에요.';
  const head = '| 순위 | 키워드 | 왜 떴나 | 분류 | 검색량 | 돈 냄새 |\n|---|---|---|---|---|---|';
  return `${head}\n${rows.map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')}\n\n${basis}`;
}

// 글에서 '## N. 제목' 장을 꺼낸다 → { N: '본문(제목 줄 제외)' }
export function splitChapters(text) {
  const out = {};
  const re = /^##\s*(\d{1,2})\.[^\n]*$/gm;
  const marks = [...String(text || '').matchAll(re)];
  marks.forEach((m, i) => {
    const start = m.index + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    out[Number(m[1])] = text.slice(start, end).trim();
  });
  return out;
}

export function assembleReport({ title, period, parts, tables, sources }) {
  const chapters = { ...splitChapters(parts.A), ...splitChapters(parts.B), ...splitChapters(parts.C) };
  const blocks = [`# ${title}`, `기간: ${period.from} ~ ${period.to} · 편집: 마케팅사업부 신사업팀`];
  const missing = [];
  for (const c of CHAPTERS) {
    let body = chapters[c.n] || '';
    if (c.n === 1) body = tables.market;
    if (c.n === 6) body = `${tables.keywords}${body ? `\n\n${body}` : ''}`;
    if (!body) {
      missing.push(c.n);
      continue;
    }
    blocks.push(`${chapterHeading(c.n)}\n\n${body}`);
  }
  if (sources?.length) {
    blocks.push(`## 부록. 출처\n\n${sources.map((s) => `- [${s.ref}] [${s.title.replace(/[[\]]/g, '')}](${s.url})`).join('\n')}`);
  }
  return { text: blocks.join('\n\n'), missing };
}

// 장 10(다음 주 일정과 시나리오) 본문만 — 다음 주 복기에 쓴다
export function chapterBody(text, n) {
  return splitChapters(text)[n] || '';
}
