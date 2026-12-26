// 테마 사전 (순수 함수, 외부 의존 없음 → stocktrade/test 에서 테스트). 2026-12-26 저녁, 지시서 #10 3-2 출처 ① "AI 시장 분석이 매번 뽑는 테마 → 대장·수혜를 날마다 쌓기".
//
// 지금 수혜주 직원(theme_followers)은 '오늘' AI 분석에 나온 테마만 본다 (분석 1번 = 테마 최대 4개 × 수혜 최대 3개, 그중 universe.max 6개).
// 대장이 오른 테마가 오늘 분석에 없거나 뒤쪽 테마면 살펴보지도 못한다. 사장님 가설의 신호는 'AI 가 오늘 골랐나' 가 아니라 '대장이 올랐나' 이므로,
// 지난 며칠 분석에 나온 테마를 모아 두고(테마 사전) 그중 대장이 지금 기준 이상 오른 테마의 수혜주를 본다 (universe.themeBookDays).
//
// 사전은 노트북 파일(stocktrade/worker/data/themebook.json)에만 있다. 노트북이 AI 분석 문서(mpc_mw_latest/brief)를 리스너로 받을 때마다 더한다
// → Firestore 읽기 추가 0. 파일이 없을 때만 처음 한 번 mpc_mw_briefs 의 최근 기록을 읽어 채운다 (많아야 BOOK_SEED_LIMIT 개).
// 테마 이름은 공백·대소문자를 무시해서 같은 테마로 본다. 대장·이름은 가장 최근 분석의 것, 수혜주는 최근 것부터 BOOK_FOLLOWERS 개.

export const BOOK_KEEP_DAYS = 30; // 이보다 오래 안 나온 테마는 지운다
export const BOOK_MAX_THEMES = 60; // 파일에 남기는 테마 수
export const BOOK_FOLLOWERS = 6; // 테마마다 수혜주
export const BOOK_USE_MAX_THEMES = 30; // 한 번 판단에서 대장을 확인하는 테마 수 (최근에 나온 것부터) — 토스 현재가는 한 번에 묻는다
export const BOOK_SEED_LIMIT = 60; // 처음 채울 때 읽는 AI 분석 기록 수 한도
const DAY_MS = 86_400_000;

export const themeKey = (name) => String(name || '').replace(/\s+/g, '').toLowerCase();
const ref = (x) => (x && /^[0-9A-Z]{6}$/.test(String(x.symbol || '')) ? { symbol: String(x.symbol), name: String(x.name || x.symbol).slice(0, 40) } : null);

export function emptyBook() {
  return { v: 1, briefs: [], themes: {} };
}

// AI 분석 1개(brief: { id, at, stock: { themes: [{ name, leader, followers }] } })를 사전에 더한 새 사전. 이미 더한 분석(id)·테마 없는 분석은 그대로.
export function mergeBrief(book, brief) {
  const base = book && typeof book === 'object' && book.themes ? book : emptyBook();
  const id = brief?.id ? String(brief.id) : null;
  const at = Number(brief?.at);
  const themes = Array.isArray(brief?.stock?.themes) ? brief.stock.themes : [];
  if (!id || !Number.isFinite(at) || base.briefs.includes(id)) return base;
  const out = { v: 1, briefs: [...base.briefs, id].slice(-200), themes: { ...base.themes } };
  for (const t of themes) {
    const key = themeKey(t?.name);
    const leader = ref(t?.leader);
    if (!key || !leader) continue;
    const prev = out.themes[key];
    const newer = !prev || at >= prev.lastAt;
    const fresh = (Array.isArray(t.followers) ? t.followers : []).map(ref).filter((x) => x && x.symbol !== leader.symbol);
    const older = (prev?.followers || []).filter((x) => x.symbol !== leader.symbol);
    const followers = [];
    for (const x of newer ? [...fresh, ...older] : [...older, ...fresh]) if (!followers.some((y) => y.symbol === x.symbol)) followers.push(x);
    out.themes[key] = {
      name: newer ? String(t.name).slice(0, 40) : prev.name,
      leader: newer ? leader : prev.leader,
      followers: followers.slice(0, BOOK_FOLLOWERS),
      firstAt: Math.min(prev?.firstAt ?? at, at),
      lastAt: Math.max(prev?.lastAt ?? at, at),
      seen: (prev?.seen || 0) + 1,
    };
  }
  return pruneBook(out, at);
}

export function pruneBook(book, nowMs) {
  const keep = Object.entries(book.themes || {})
    .filter(([, t]) => nowMs - t.lastAt <= BOOK_KEEP_DAYS * DAY_MS)
    .sort((a, b) => b[1].lastAt - a[1].lastAt)
    .slice(0, BOOK_MAX_THEMES);
  return { ...book, themes: Object.fromEntries(keep) };
}

// 지난 days 일 안에 나온 테마 (최근에 나온 것부터, 많아야 BOOK_USE_MAX_THEMES 개). 미래 시각(nowMs 뒤) 분석은 안 쓴다 — 다시 돌려 보기에서 미래를 보지 않게.
export function bookThemes(book, nowMs, days) {
  if (!book?.themes || !(days > 0)) return [];
  return Object.values(book.themes)
    .filter((t) => t?.leader?.symbol && t.lastAt <= nowMs + 60_000 && nowMs - t.lastAt <= days * DAY_MS)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, BOOK_USE_MAX_THEMES);
}

// 사람이 읽는 한 줄 (노트북 로그·상태)
export function bookSummary(book, nowMs, days) {
  const list = bookThemes(book, nowMs, days);
  const syms = new Set();
  for (const t of list) for (const f of t.followers) syms.add(f.symbol);
  return { themes: list.length, followers: syms.size, briefs: book?.briefs?.length || 0 };
}
