// 취재 결과(AI 가 낸 JSON) 검사. 외부 의존 없음 → marketing/test 에서 테스트.
// 원칙: 형식이 틀리거나, 출처가 검색 결과에 없거나, 기간 밖인 카드는 프로그램이 버린다.
// 버린 개수는 기록해서 화면에 보여 준다 (본문에는 쓰지 않는다).

const DAY_MS = 86_400_000;
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v.replace(/[,%+\s원$]/g, ''));
    return Number.isFinite(n) && v.trim() !== '' ? n : null;
  }
  return null;
};

// AI 답에서 JSON 꺼내기: ```json ... ``` 블록 → 없으면 첫 '{' ~ 마지막 '}'
export function extractJson(reply) {
  const text = String(reply || '');
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fenced?.[1], text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)].filter(Boolean);
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v === 'object') return v;
    } catch {
      // 다음 후보
    }
  }
  return null;
}

// 여러 취재 호출의 출처를 합쳐 B1, B2 … 번호를 붙인다 (같은 주소는 한 번만).
export function numberAllSources(lists, prefix = 'B', max = 80) {
  const seen = new Map();
  for (const list of lists) {
    for (const s of list || []) {
      if (!s?.url || !/^https?:\/\//.test(s.url) || seen.has(s.url)) continue;
      if (seen.size >= max) break;
      seen.set(s.url, { ref: `${prefix}${seen.size + 1}`, url: s.url, title: str(s.title, 200) || s.url });
    }
  }
  return [...seen.values()];
}

function refOf(url, byUrl) {
  return typeof url === 'string' ? byUrl.get(url.trim()) || null : null;
}

// period: { from, to } 브리핑 기간, next: { from, to } 다음 주(일정용)
export function validateCards(raw, { period, next, sources }) {
  const byUrl = new Map(sources.map((s) => [s.url, s.ref]));
  const dropped = { noSource: 0, outOfRange: 0, badFormat: 0 };
  const lo = addDays(period.from, -1);
  const hi = addDays(period.to, 1);
  const keep = (ok, why) => {
    if (!ok) dropped[why] += 1;
    return ok;
  };

  const events = [];
  const seenTitles = new Set();
  for (const e of raw.events || []) {
    const card = {
      topic: str(e.topic, 20) || 'market',
      date: str(e.date, 10),
      title: str(e.title, 120),
      what: str(e.what, 400),
      market: str(e.market, 120),
      move: str(e.move, 120),
      cause: str(e.cause, 400),
      ref: refOf(e.url, byUrl),
    };
    if (!keep(card.title && card.what && DATE.test(card.date), 'badFormat')) continue;
    if (!keep(card.ref, 'noSource')) continue;
    if (!keep(card.date >= lo && card.date <= hi, 'outOfRange')) continue;
    const key = card.title.replace(/\s+/g, '');
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    events.push(card);
  }

  const indices = [];
  for (const i of raw.indices || []) {
    const row = { name: str(i.name, 30), close: num(i.close), changePct: num(i.changePct), date: str(i.date, 10), ref: refOf(i.url, byUrl) };
    if (!keep(row.name && row.close !== null && DATE.test(row.date), 'badFormat')) continue;
    if (!keep(row.ref, 'noSource')) continue;
    if (!keep(row.date >= addDays(period.from, -3) && row.date <= hi, 'outOfRange')) continue;
    if (indices.some((x) => x.name === row.name)) continue;
    indices.push(row);
  }

  const sectors = [];
  for (const s of raw.sectors || []) {
    const row = { name: str(s.name, 40), move: str(s.move, 60), why: str(s.why, 300), ref: refOf(s.url, byUrl) };
    if (!keep(row.name && row.why, 'badFormat')) continue;
    if (!keep(row.ref, 'noSource')) continue;
    sectors.push(row);
  }

  const calendar = [];
  for (const c of raw.calendar || []) {
    const row = { date: str(c.date, 10), event: str(c.event, 150), country: str(c.country, 20), ref: refOf(c.url, byUrl) };
    if (!keep(DATE.test(row.date) && row.event, 'badFormat')) continue;
    if (!keep(!next || (row.date >= next.from && row.date <= next.to), 'outOfRange')) continue;
    calendar.push(row);
  }

  const keywords = [];
  for (const k of raw.keywords || []) {
    const row = {
      keyword: str(k.keyword, 60),
      why: str(k.why, 250),
      category: str(k.category, 20),
      money: ['상', '중', '하'].includes(k.money) ? k.money : '하',
      moneyWhy: str(k.moneyWhy, 200),
      ref: refOf(k.url, byUrl),
    };
    if (!keep(row.keyword && row.why, 'badFormat')) continue;
    if (keywords.some((x) => x.keyword === row.keyword)) continue;
    keywords.push(row); // 이유는 출처가 없어도 남기되, 표에서 '출처 없음'으로 보인다
  }

  return { events, indices, sectors, calendar, keywords, dropped };
}

// 글을 쓸 만큼 자료가 있는지. 부족하면 이유 목록, 충분하면 [].
export function insufficientReasons(cards, data) {
  const reasons = [];
  if (cards.events.length < 3) reasons.push(`기간 안의 출처 있는 사건이 ${cards.events.length}개뿐이에요 (3개 이상 필요).`);
  const hasMarket = cards.indices.length >= 2 || (data?.fx || []).some((f) => Number.isFinite(f.close));
  if (!hasMarket) reasons.push('지수·환율 숫자를 하나도 확보하지 못했어요.');
  return reasons;
}
