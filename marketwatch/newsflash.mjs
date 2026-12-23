// 뉴스 속보 신호 (순수 함수, 외부 의존 없음). 2026-12-23 사장님 지시: "뉴스를 최대한 빨리 읽고 남들보다 먼저 산다".
// 노트북 수집기가 장중 몇 분마다 '속보형 검색어'(특징주·수주·공급계약…)를 최신순으로 검색 → 처음 본 기사만
// ① 제목에서 상장 종목 이름을 찾고 ② 호재/악재·강도를 규칙으로 나눈다 (AI 안 씀, 공짜·빠름) → mpc_mw_latest/news 에 쓴다.
// 사고팔지는 주식 매매 프로그램(stocktrade, universe.source 'news_flash')이 숫자로 정한다.

export const FLASH_DOC = 'news';
export const FLASH_EVERY_MIN = 3; // 장중 몇 분마다 검색 (설정 stock.flashEveryMin 으로 바꿈)
export const FLASH_START_MIN = 8 * 60 + 30; // 08:30 (장 전 뉴스도 모아 둔다)
export const FLASH_END_MIN = 15 * 60 + 10;
export const FLASH_KEYWORDS = ['특징주', '단독', '공급계약', '수주', '계약 체결', '품목허가', '임상', '최대 실적', '흑자전환', '인수', '기술이전', '상한가', '급등', '유상증자'];
export const FLASH_PER_QUERY = 20;
const MAX_SIGNALS = 150;

// 제목 → { tone: 'good'|'bad'|null, strength: 0~3, tags }. 악재 말이 하나라도 있으면 악재 (사지 않는 쪽으로).
const GOOD = [
  [3, ['상한가', '사상 최대', '사상최대', '최대 실적', '최대실적', '흑자전환', '흑자 전환', 'FDA 승인', '품목허가', '허가 획득', '단일판매', '공급계약 체결', '대규모 수주']],
  [2, ['수주', '공급계약', '공급 계약', '계약 체결', '기술이전', '기술 수출', '기술수출', '인수', '특허 등록', '특허 취득', '임상 성공', '톱라인', '승인', '선정', '양산', '투자 유치', '지분 투자', '자사주 소각', '자사주 매입', '무상증자', 'MOU', '협약', '독점', '최초', '세계 첫']],
  [1, ['특징주', '급등', '강세', '신고가', '상승세', '기대감', '수혜', '주목', '러브콜', '돌파']],
];
const BAD = ['유상증자', '전환사채', 'CB 발행', '감자', '횡령', '배임', '소송', '거래정지', '상장폐지', '관리종목', '불성실공시', '적자전환', '적자 전환', '하한가', '급락', '약세', '리콜', '임상 실패', '임상 중단', '철회', '계약 해지', '해지', '과징금', '압수수색', '하락', '부진', '손실', '경고', '투자주의', '투자경고'];

export function classifyHeadline(title) {
  const t = String(title || '');
  const bad = BAD.filter((w) => t.includes(w));
  if (bad.length) return { tone: 'bad', strength: 0, tags: bad.slice(0, 3) };
  for (const [strength, words] of GOOD) {
    const hit = words.filter((w) => t.includes(w));
    if (hit.length) return { tone: 'good', strength, tags: hit.slice(0, 3) };
  }
  return { tone: null, strength: 0, tags: [] };
}

// 두 글자 회사 이름 중 흔한 낱말이라 제목에 회사 뜻이 아니게 자주 나오는 것 (잘못 산 게 보이면 여기에 더한다)
const AMBIGUOUS = new Set(['대상', '국보', '태양', '신성', '동양', '대원', '세방', '유성', '신라', '대동', '삼일', '일정', '동방', '신흥', '한일', '대유', '부국', '경인', '이수', '무림', '서원', '우진', '명문', '진도', '방림', '삼영', '성안', '남선', '화신', '상신', '대호', '국동', '한창', '삼화', '에코', '전방', '선진', '한국', '미래', '기신', '조광', '고려', '대한', '서울', '부산', '광주', '인천', '제일', '동원', '대성', '보성', '한양', '대창', '동성', '태원', '대명', '시너지', '로보', '이엠', '코리아']);

// [[code, name], ...] → 찾기용 (긴 이름 먼저: '삼성전자우' 가 '삼성전자' 보다 먼저)
export function nameIndex(pairs) {
  const list = [];
  const seen = new Set();
  for (const [code, name] of pairs || []) {
    const n = String(name || '').trim();
    const c = String(code || '').trim();
    if (!/^[0-9A-Z]{6}$/.test(c) || n.length < 2 || AMBIGUOUS.has(n) || seen.has(n)) continue;
    seen.add(n);
    list.push({ code: c, name: n });
  }
  return list.sort((a, b) => b.name.length - a.name.length);
}

// 제목에 나온 종목들 (긴 이름부터 찾고 찾은 자리는 지운다 → 'SK하이닉스' 안의 'SK' 를 따로 안 셈)
export function matchStocks(title, index) {
  let rest = ` ${String(title || '').replace(/<[^>]+>/g, ' ')} `;
  const out = [];
  for (const { code, name } of index) {
    const i = rest.indexOf(name);
    if (i < 0) continue;
    // 두 글자 이름은 앞이 한글이면(다른 낱말 안) 안 셈
    if (name.length === 2 && /[가-힣A-Za-z]/.test(rest[i - 1] || '')) continue;
    out.push({ symbol: code, name });
    rest = rest.slice(0, i) + ' '.repeat(name.length) + rest.slice(i + name.length);
    if (out.length >= 3) break;
  }
  return out;
}

// 새로 본 기사들 → 종목별 신호 (오늘 것만). prev = 지난번 signals 배열.
// 신호: { symbol, name, tone, strength, title, link, pubAt, seenAt, count, tags, badTitle? }
// - 호재 첫 기사 시각(pubAt)·제목은 처음 것을 남긴다 (언제 처음 났는지가 중요). 강도는 가장 센 것.
// - 같은 날 악재 기사가 나오면 tone = 'bad' (그날은 안 산다).
export function mergeFlash(prev, items, index, nowMs, date) {
  const map = new Map((prev || []).filter((s) => s.date === date).map((s) => [s.symbol, { ...s }]));
  let matched = 0;
  for (const it of items || []) {
    const c = classifyHeadline(it.title);
    if (!c.tone) continue;
    const hits = matchStocks(it.title, index);
    if (!hits.length) continue;
    matched += 1;
    const pubAt = Number(it.pubAt) || nowMs;
    for (const h of hits) {
      const s = map.get(h.symbol);
      if (!s) {
        map.set(h.symbol, {
          symbol: h.symbol, name: h.name, date, tone: c.tone, strength: c.strength, tags: c.tags,
          title: String(it.title).slice(0, 140), link: it.originalLink || it.link || null, pubAt, seenAt: nowMs, count: 1,
          ...(c.tone === 'bad' ? { badTitle: String(it.title).slice(0, 140) } : {}),
        });
        continue;
      }
      s.count += 1;
      if (c.tone === 'bad') {
        s.tone = 'bad';
        s.badTitle = s.badTitle || String(it.title).slice(0, 140);
        continue;
      }
      if (s.tone !== 'good') continue;
      if (c.strength > s.strength) Object.assign(s, { strength: c.strength, tags: c.tags });
      if (pubAt < s.pubAt) Object.assign(s, { pubAt, title: String(it.title).slice(0, 140), link: it.originalLink || it.link || null });
    }
  }
  const signals = [...map.values()].sort((a, b) => b.pubAt - a.pubAt).slice(0, MAX_SIGNALS);
  return { signals, matched };
}

export const inFlashHours = (minutes) => minutes >= FLASH_START_MIN && minutes <= FLASH_END_MIN;
