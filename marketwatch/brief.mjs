// AI 분석 재료 만들기·결과 검사 (순수 함수, 외부 의존 없음 → marketwatch/test).
// 숫자는 프로그램이 이미 계산했다. AI 는 이 재료만 보고 '왜'와 '무엇을 볼지'를 쓴다.
// 후보·주의 종목은 재료에 있는 종목만 남긴다 (매매 직원이 그대로 쓰기 때문).

const fmt = (x, d = 2) => (x == null || !Number.isFinite(Number(x)) ? '-' : Number(x).toFixed(d));
const eok = (krw) => (krw == null ? '-' : `${Math.round(krw / 1e8).toLocaleString('ko-KR')}억`);
const musd = (usd) => (usd == null ? '-' : `$${(usd / 1e6).toFixed(0)}M`);
const kst = (ms) => (ms ? new Date(ms + 9 * 3600_000).toISOString().slice(5, 16).replace('T', ' ') : '-');
const MAX_BODIES = 16; // AI 분석 재료에 넣는 기사 본문 수 (예전 갱신 1번 본문 수 = 주식 8 + 코인 8)

// 퍼플렉시티 검색어 (설정 수 안에서, 주식 후보 먼저)
export function perplexityQueries(coin, stock, max = 10) {
  const out = [];
  for (const c of (stock?.candidates || []).slice(0, 6)) if (c.name) out.push(`${c.name} 주가 오늘 상승 이유`);
  for (const c of (coin?.candidates || []).slice(0, 4)) out.push(`${c.base} crypto price today why`);
  if (stock?.mood?.score != null) out.push('오늘 코스피 코스닥 시황 외국인 수급');
  out.push('bitcoin crypto market today news');
  return [...new Set(out)].slice(0, max);
}

export function buildAnalysisInput({ coin, stock, pplx = [], settings = {}, now = Date.now() }) {
  const sources = []; // { ref, url, title }
  const lines = [];
  const addSource = (prefix, url, title) => {
    const ref = `${prefix}${sources.filter((s) => s.ref.startsWith(prefix)).length + 1}`;
    sources.push({ ref, url, title: String(title || url).slice(0, 200) });
    return ref;
  };

  lines.push(`지금: ${kst(now)} (한국 시간)`);
  if (settings.notes) lines.push(`조사 방향 메모(사장님/직원): ${settings.notes}`);

  if (coin) {
    const m = coin.moodInputs || {};
    lines.push(`\n## 코인 (갱신 ${kst(coin.at)})`);
    lines.push(`분위기 점수 ${coin.mood?.score ?? '-'} (${coin.mood?.label || '-'}) = 공포탐욕 ${m.fearGreed ?? '-'}, BTC 24h ${fmt(m.btcChangePct)}%, 상위 코인 중 오른 비율 ${fmt(m.breadthPct, 0)}%, 전체 시총 24h ${fmt(m.mcapChangePct)}%`);
    lines.push(`BTC ${coin.btc?.price ?? '-'} USDT, BTC 비중 ${fmt(coin.btcDominance)}%, 김치프리미엄 ${fmt(coin.kimchiPremiumPct)}%, USDT ${coin.usdtKrw ?? '-'}원`);
    lines.push('후보(거래대금 상위 안에서 오른 코인): ' + (coin.candidates || []).map((c) => `${c.symbol} ${fmt(c.changePct)}% 거래대금 ${musd(c.quoteVolume)} (거래대금 ${c.volumeRank}위)`).join(' / '));
    lines.push('급락: ' + (coin.movers?.losers || []).slice(0, 5).map((c) => `${c.symbol} ${fmt(c.changePct)}%`).join(' / '));
    lines.push('업비트 원화 거래대금 상위: ' + (coin.upbitTop || []).slice(0, 10).map((c) => `${c.base} ${fmt(c.changePct)}%`).join(' / '));
    for (const it of (coin.rss || []).slice(0, 10)) {
      const ref = addSource('r', it.link, it.title);
      lines.push(`[${ref}] (${it.source}, ${kst(it.pubAt)}) ${it.title}`);
    }
  }

  if (stock) {
    const m = stock.moodInputs || {};
    lines.push(`\n## 국내 주식 (갱신 ${kst(stock.at)})`);
    if (stock.calendar) lines.push(`장 운영: ${stock.calendar.date} ${stock.calendar.open ? '개장일' : '휴장일'}`);
    lines.push(`분위기 점수 ${stock.mood?.score ?? '-'} (${stock.mood?.label || '-'}) = 지수 평균 ${fmt(m.indexChangePct)}%, 오른 종목 비율 ${fmt(m.breadthPct, 0)}%, 외국인+기관 순매수 ${eok(m.netBuyKrw)}`);
    for (const i of stock.indices || []) lines.push(`${i.symbol} ${i.last ?? '-'} (${fmt(i.changePct)}%, ${i.date || ''} ${i.time || ''})`);
    for (const [mk, days] of Object.entries(stock.investors || {})) {
      const d = days?.[0];
      if (d) lines.push(`${mk} ${d.date} 외국인 ${eok(d.foreignerNet)}, 기관 ${eok(d.institutionNet)}, 개인 ${eok(d.individualNet)}`);
    }
    lines.push('후보(상승률 상위 ∩ 거래대금 상위): ' + (stock.candidates || []).map((c) => `${c.name}(${c.symbol}) ${fmt(c.changePct)}% 거래대금 ${eok(c.tradingAmount)} ${c.amountRank}위${c.warnings?.length ? ` [유의: ${c.warnings.join(',')}]` : ''}`).join(' / '));
    lines.push('상승률 상위: ' + (stock.rankings?.gainers || []).slice(0, 15).map((c) => `${c.name}(${c.symbol}) ${fmt(c.changePct)}%`).join(' / '));
    lines.push('거래대금 상위: ' + (stock.rankings?.amount || []).slice(0, 15).map((c) => `${c.name}(${c.symbol}) ${fmt(c.changePct)}% ${eok(c.tradingAmount)}`).join(' / '));
    lines.push('하락률 상위: ' + (stock.rankings?.losers || []).slice(0, 8).map((c) => `${c.name}(${c.symbol}) ${fmt(c.changePct)}%`).join(' / '));
    if (stock.krx) lines.push(`KRX ${stock.krx.date}: 오른 ${stock.krx.up} / 내린 ${stock.krx.down} / 전체 ${stock.krx.total}`);
    if (stock.dart) {
      lines.push(`공시(${stock.dart.date}, 중요 공시만):`);
      for (const d of (stock.dart.hot || []).slice(0, 20)) {
        const ref = addSource('d', d.url, `${d.corp} ${d.title}`);
        lines.push(`[${ref}] ${d.corp}(${d.symbol}) ${d.title}`);
      }
      for (const [sym, list] of Object.entries(stock.dart.forSymbols || {})) {
        for (const d of list) {
          const ref = addSource('d', d.url, `${d.corp} ${d.title}`);
          lines.push(`[${ref}] 후보 ${sym} 공시: ${d.title}`);
        }
      }
    }
    for (const n of stock.notes || []) lines.push(`(참고) ${n}`);
  }

  const news = [...(stock?.news?.items || []), ...(coin?.news?.items || [])].slice(0, 70);
  if (news.length) {
    // 본문은 MAX_BODIES 건까지만 (후보 뉴스 먼저) — 장중 갱신으로 본문 읽은 기사가 늘어도 AI 입력·비용이 예전과 비슷하게
    const withBody = news.filter((it) => it.body);
    const bodyOk = new Set([...withBody.filter((it) => it.about), ...withBody.filter((it) => !it.about)].slice(0, MAX_BODIES));
    lines.push('\n## 뉴스 (네이버, 최신순. 본문이 있으면 일부)');
    for (const it of news) {
      const ref = addSource('n', it.originalLink || it.link, it.title);
      lines.push(`[${ref}] (${it.about ? `후보 ${it.about}` : `검색어 ${it.query}`}, ${kst(it.pubAt)}) ${it.title} — ${it.desc}`);
      if (bodyOk.has(it)) lines.push(`    본문: ${it.body.slice(0, 700).replace(/\n/g, ' ')}`);
    }
  }

  if (pplx.length) {
    lines.push('\n## 퍼플렉시티 검색 (오늘 소식, 페이지 본문 일부)');
    for (const g of pplx) {
      lines.push(`검색어: ${g.query}`);
      for (const r of g.results.slice(0, 4)) {
        const ref = addSource('p', r.url, r.title);
        lines.push(`[${ref}] ${r.title} (${r.date || '날짜 없음'}) — ${r.snippet.slice(0, 700).replace(/\n/g, ' ')}`);
      }
    }
  }

  return { text: lines.join('\n'), sources };
}

export const ANALYSIS_SYSTEM = `너는 '내 손안의 회사' 시장조사팀의 수석 애널리스트다. 사장님은 이 분석을 보고 코인·국내 주식 매매 직원(프로그램)을 운영한다.
원칙:
- 숫자(점수·등락률·거래대금)는 이미 프로그램이 계산했다. 숫자를 새로 만들거나 바꾸지 말고 주어진 것만 인용한다.
- '왜 오르고 내리는지'는 반드시 재료의 뉴스·공시·검색 결과로 뒷받침한다. 근거는 refs 에 [n3] 같은 번호로 단다. 근거가 없으면 '이유 확인 안 됨'이라고 쓴다.
- watch(볼 종목)와 avoid(피할 종목)의 symbol 은 재료에 나온 것만 쓴다. 코인은 'SOL/USDT' 형식, 주식은 6자리 코드.
- 매수 추천이나 목표가를 말하지 않는다. '무엇을 왜 지켜볼지, 무엇이 위험한지'를 쓴다.
- 이미 많이 오른 종목은 추격 위험을 같이 적는다. 유의사항(투자주의 등)이 있으면 avoid 쪽에 둔다.
- research_gaps 에는 이번 분석에서 자료가 부족했던 점과, 조사 설정(검색어 등)을 어떻게 바꾸면 좋을지 적는다.
- 한국어, 짧고 분명하게. why·risk 는 각 1~2문장. 개수: themes 최대 4, 테마마다 followers 최대 3, 주식 watch·avoid 각 최대 5, 코인 watch·avoid 각 최대 4, risks·research_gaps 각 최대 4.
- 반드시 아래 JSON 하나만 출력한다 (코드블록 없이).
{"headline":"한 줄",
 "coin":{"view":"2~4문장","watch":[{"symbol":"","why":"","risk":"","refs":[]}],"avoid":[{"symbol":"","why":"","refs":[]}]},
 "stock":{"view":"2~4문장","themes":[{"name":"","why":"","leader":{"symbol":"","name":""},"followers":[{"symbol":"","name":""}],"refs":[]}],
          "watch":[{"symbol":"","name":"","why":"","risk":"","refs":[]}],"avoid":[{"symbol":"","name":"","why":"","refs":[]}]},
 "risks":["오늘 조심할 것"],
 "research_gaps":["부족했던 자료와 바꿀 설정"]}`;

// AI 답에서 JSON 하나를 꺼낸다. 코드블록(```json)이 붙어도, JSON 뒤에 글이 더 있어도 읽는다.
export function firstJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const start = s.indexOf('{');
  if (start < 0) return null;
  // 따옴표 안을 건너뛰며 괄호 짝이 맞는 곳까지
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(s.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null; // 괄호가 안 닫힘 = 답이 중간에 잘림
}

const str = (x, n = 400) => String(x ?? '').trim().slice(0, n);
const refs = (r, known) => (Array.isArray(r) ? r.map((x) => String(x).replace(/[[\]]/g, '')).filter((x) => known.has(x)).slice(0, 6) : []);

// AI 답 → 검사된 분석. 재료에 없는 종목은 버린다.
export function parseBrief(reply, { coin, stock, sources }) {
  const j = firstJson(reply);
  if (!j) return null;
  const known = new Set(sources.map((s) => s.ref));
  const coinSyms = new Set([...(coin?.top || []), ...(coin?.candidates || []), ...(coin?.movers?.losers || []), ...(coin?.movers?.gainers || [])].map((c) => c.symbol));
  const stockNames = new Map();
  for (const list of [stock?.candidates, stock?.rankings?.amount, stock?.rankings?.gainers, stock?.rankings?.losers]) for (const c of list || []) stockNames.set(c.symbol, c.name);
  for (const d of stock?.dart?.hot || []) if (d.symbol && !stockNames.has(d.symbol)) stockNames.set(d.symbol, d.corp);
  const dropped = [];

  const coinItem = (x, withRisk) => {
    const symbol = str(x?.symbol, 20).toUpperCase().replace(/^([A-Z0-9]+)$/, '$1/USDT');
    if (!coinSyms.has(symbol)) {
      if (x?.symbol) dropped.push(String(x.symbol));
      return null;
    }
    return { symbol, why: str(x.why), ...(withRisk ? { risk: str(x.risk, 200) } : {}), refs: refs(x.refs, known) };
  };
  const stockRef = (x) => {
    const symbol = str(x?.symbol, 10);
    if (!stockNames.has(symbol)) {
      if (x?.symbol) dropped.push(String(x.symbol));
      return null;
    }
    return { symbol, name: stockNames.get(symbol) || str(x.name, 40) };
  };
  const stockItem = (x, withRisk) => {
    const s = stockRef(x);
    return s ? { ...s, why: str(x.why), ...(withRisk ? { risk: str(x.risk, 200) } : {}), refs: refs(x.refs, known) } : null;
  };
  const list = (arr, fn, n) => (Array.isArray(arr) ? arr.map(fn).filter(Boolean).slice(0, n) : []);

  return {
    headline: str(j.headline, 200),
    coin: {
      view: str(j.coin?.view, 800),
      watch: list(j.coin?.watch, (x) => coinItem(x, true), 6),
      avoid: list(j.coin?.avoid, (x) => coinItem(x, false), 6),
    },
    stock: {
      view: str(j.stock?.view, 800),
      themes: list(
        j.stock?.themes,
        (t) => ({
          name: str(t?.name, 60),
          why: str(t?.why, 500),
          leader: t?.leader ? stockRef(t.leader) : null,
          followers: list(t?.followers, stockRef, 6),
          refs: refs(t?.refs, known),
        }),
        5,
      ).filter((t) => t.name),
      watch: list(j.stock?.watch, (x) => stockItem(x, true), 8),
      avoid: list(j.stock?.avoid, (x) => stockItem(x, false), 8),
    },
    risks: list(j.risks, (x) => str(x, 300), 6).filter(Boolean),
    researchGaps: list(j.research_gaps, (x) => str(x, 300), 6).filter(Boolean),
    dropped,
  };
}

// 게시판용 마크다운
export function briefMarkdown(brief, sources, meta = {}) {
  const r = (arr) => (arr?.length ? ' ' + arr.map((x) => `[${x}]`).join('') : '');
  const lines = [`# ${brief.headline || '시장 현황'}`, ''];
  if (meta.coinMood != null || meta.stockMood != null) lines.push(`분위기 점수: 코인 **${meta.coinMood ?? '-'}** · 주식 **${meta.stockMood ?? '-'}** (0~100, 프로그램 계산)`, '');
  lines.push('## 국내 주식', brief.stock.view || '-', '');
  if (brief.stock.themes.length) {
    lines.push('### 오늘의 테마');
    for (const t of brief.stock.themes) {
      const lead = t.leader ? `대장 ${t.leader.name}(${t.leader.symbol})` : '';
      const fol = t.followers.length ? ` · 수혜 ${t.followers.map((f) => f.name).join(', ')}` : '';
      lines.push(`- **${t.name}** — ${lead}${fol}. ${t.why}${r(t.refs)}`);
    }
    lines.push('');
  }
  if (brief.stock.watch.length) lines.push('### 지켜볼 종목', ...brief.stock.watch.map((w) => `- ${w.name}(${w.symbol}): ${w.why}${w.risk ? ` (위험: ${w.risk})` : ''}${r(w.refs)}`), '');
  if (brief.stock.avoid.length) lines.push('### 피할 종목', ...brief.stock.avoid.map((w) => `- ${w.name}(${w.symbol}): ${w.why}${r(w.refs)}`), '');
  lines.push('## 코인', brief.coin.view || '-', '');
  if (brief.coin.watch.length) lines.push('### 지켜볼 코인', ...brief.coin.watch.map((w) => `- ${w.symbol}: ${w.why}${w.risk ? ` (위험: ${w.risk})` : ''}${r(w.refs)}`), '');
  if (brief.coin.avoid.length) lines.push('### 피할 코인', ...brief.coin.avoid.map((w) => `- ${w.symbol}: ${w.why}${r(w.refs)}`), '');
  if (brief.risks.length) lines.push('## 오늘 조심할 것', ...brief.risks.map((x) => `- ${x}`), '');
  if (brief.researchGaps.length) lines.push('## 조사에서 부족했던 점', ...brief.researchGaps.map((x) => `- ${x}`), '');
  const used = new Set(
    [brief.stock.themes, brief.stock.watch, brief.stock.avoid, brief.coin.watch, brief.coin.avoid].flat().flatMap((x) => x.refs || []),
  );
  const cited = sources.filter((s) => used.has(s.ref));
  if (cited.length) lines.push('## 출처', ...cited.map((s) => `- [${s.ref}] [${s.title}](${s.url})`));
  lines.push('', '_투자 권유가 아닙니다. 매매는 각 직원의 승인된 전략과 사장님 결정으로만 합니다._');
  return { body: lines.join('\n'), cited };
}
