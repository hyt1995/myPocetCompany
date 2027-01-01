// 국내 주식 판단·모의 체결 (순수 함수, 외부 의존 없음). 노트북 프로그램이 5분마다 부른다.
// 숫자는 여기서 계산한다. 시장조사(시장 현황판·AI 분석)는 종목 고르기·거르기에만 쓴다.

import { DAILY_SIGNAL_BUY_MIN, DAILY_SIGNAL_CLOSE_TOL, DAILY_SIGNAL_MAX_AGE_DAYS, DAILY_SIGNAL_PASS, ORB_MAX_SIGNAL_AGE_MIN, PAPER_SLIPPAGE, flowBlockReason, ceilTick, floorTick, kst, minutesOf, setupOf, tradeCosts } from './protocol.mjs';
import { exitPlan, planExitReason } from './exits.mjs';
import { riskBlockReason } from './risk.mjs';
import { hhmm } from './setups.mjs';
import { bookThemes, themeKey } from './themebook.mjs';

const round2 = (x) => Math.round(x * 100) / 100;

// 두 날짜(YYYY-MM-DD) 사이 평일 수 (산 날 = 0). 공휴일은 세지 않는 대략 값.
export function weekdaysBetween(fromDate, toDate) {
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  if (!(b > a)) return 0;
  let n = 0;
  for (let t = a + 86400_000; t <= b; t += 86400_000) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) n += 1;
  }
  return n;
}

// ---------------------------------------------------------------- 하루봉 신호 (universe.source daily_signal, 2027-01-01)
// doc = stocklab/data/report/dailybt_signals.json ({ date, specs: { id: { verdict, date, top: [{ code, name, close, rank_value }] } } })
const isoDate = (d) => {
  const v = String(d || '');
  return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6)}` : v;
};
// 지금 이 규칙표의 신호로 살 수 있나 → { ok, spec, date, why }. 판정이 '통과'가 아니거나 신호가 없으면·오늘 것·너무 오래된 것이면 안 삼.
export function dailySignalState(rules, doc, nowMs) {
  const id = rules?.universe?.dailySpec;
  const spec = doc?.specs?.[id];
  if (!spec) return { ok: false, why: `하루봉 신호 파일에 규칙표 ${id} 가 아직 없음 (노트북 과거 시험이 아직 안 돎)` };
  if (spec.verdict !== DAILY_SIGNAL_PASS) return { ok: false, why: `하루봉 과거 시험 판정 '${spec.verdict || '?'}' — 통과 전엔 안 삼 (대기)` };
  const date = isoDate(spec.date || doc.date);
  const today = kst(nowMs).date;
  const ageDays = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400_000;
  if (!(ageDays >= 1)) return { ok: false, why: `하루봉 신호 날짜 ${date || '?'} 가 오늘 이전이 아님` };
  if (ageDays > DAILY_SIGNAL_MAX_AGE_DAYS) return { ok: false, why: `하루봉 신호가 ${date} 것 (${DAILY_SIGNAL_MAX_AGE_DAYS}일 넘게 오래됨 — 과거 시험 자동 실행 확인)` };
  return { ok: true, spec, date };
}

// 시장 현황판 문서에서 종목 정보 (이름, 전일 종가 추정, 유의사항)
export function marketIndex(stock) {
  const map = new Map();
  const add = (r, extra = {}) => {
    if (!r?.symbol) return;
    const prev = map.get(r.symbol) || {};
    const base = r.price && r.changePct != null ? r.price / (1 + r.changePct / 100) : prev.base;
    map.set(r.symbol, { ...prev, symbol: r.symbol, name: r.name || prev.name, base: base || prev.base, changePct: r.changePct ?? prev.changePct, ...extra });
  };
  for (const k of ['amount', 'gainers', 'losers']) for (const r of stock?.rankings?.[k] || []) add(r);
  for (const c of stock?.candidates || []) add(c, { warnings: c.warnings || [] });
  return map;
}

export function briefForToday(brief, nowMs) {
  if (!brief?.at) return null;
  return kst(brief.at).date === kst(nowMs).date ? brief : null;
}

// 뉴스 속보 신호 (mpc_mw_latest/news) 중 지금 살 만한 호재: 첫 보도 후 maxAgeMin 안, 강도 minStrength 이상, 그날 악재 없음. 최신 먼저.
export function freshNews(newsDoc, nowMs, { maxAgeMin = 20, minStrength = 1 } = {}) {
  const today = kst(nowMs).date;
  const list = Array.isArray(newsDoc?.signals) ? newsDoc.signals : [];
  return list
    .filter((s) => s && s.tone === 'good' && (s.date == null || s.date === today) && (s.strength || 0) >= minStrength && Number.isFinite(s.pubAt))
    .filter((s) => nowMs - s.pubAt >= -5 * 60_000 && nowMs - s.pubAt <= maxAgeMin * 60_000)
    .sort((a, b) => b.pubAt - a.pubAt);
}

// 테마 사전 직원(theme_followers + universe.themeBookDays)이 볼 테마: 오늘 AI 분석 테마 먼저, 그다음 사전에서 지난 N일 안에 나온 테마 (같은 이름은 한 번).
// market.themeBook 이 없으면(예전 하루 기록 다시 돌려 보기 등) 오늘 테마만.
export const usesThemeBook = (rules) => rules?.universe?.source === 'theme_followers' && rules.universe.themeBookDays > 0;
export function themesForBook(rules, { brief, themeBook } = {}, nowMs) {
  const out = [];
  const seen = new Set();
  const DAY = 86_400_000;
  for (const t of briefForToday(brief, nowMs)?.stock?.themes || []) {
    const k = themeKey(t?.name);
    if (!k || !t?.leader?.symbol || seen.has(k)) continue;
    seen.add(k);
    out.push({ name: t.name, leader: t.leader, followers: t.followers || [], today: true, daysAgo: 0 });
  }
  for (const t of bookThemes(themeBook, nowMs, rules.universe.themeBookDays)) {
    const k = themeKey(t.name);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: t.name, leader: t.leader, followers: t.followers || [], today: false, daysAgo: Math.max(0, Math.floor((nowMs - t.lastAt) / DAY)) });
  }
  return out;
}
// 노트북이 먼저 현재가를 받아 둘 대장주 (테마 사전 직원만). 대장 등락률을 본 뒤에야 어느 수혜주를 볼지 정해진다.
export function themeBookLeaders(rules, market, nowMs) {
  if (!usesThemeBook(rules)) return [];
  const m = new Map();
  for (const t of themesForBook(rules, market, nowMs)) if (!m.has(t.leader.symbol)) m.set(t.leader.symbol, { symbol: t.leader.symbol, name: t.leader.name });
  return [...m.values()];
}

// 규칙표의 종목 고르기 → [{ symbol, name, base, warnings, inWatch, inAvoid }]
// quotes(Map 종목 → { price, base })는 테마 사전 직원만 쓴다: 대장이 filters.leaderMinPct 이상 오른 테마만, 많이 오른 대장의 테마부터 수혜주를 고른다.
// quotes 가 없으면 테마 사전 직원은 빈 목록 (노트북은 themeBookLeaders 로 대장 현재가를 먼저 받고 다시 부른다). 다른 직원은 quotes 를 안 본다.
export function resolveUniverse(rules, { stock, brief, news, themeBook, dailySignals }, nowMs, quotes = null) {
  const today = briefForToday(brief, nowMs);
  const watch = new Map((today?.stock?.watch || []).map((w) => [w.symbol, w]));
  const avoid = new Set((today?.stock?.avoid || []).map((w) => w.symbol));
  const idx = marketIndex(stock);
  // 현황판 숫자로 전일 종가를 거꾸로 구하는 건 오늘 장중에 모은 자료일 때만 (장 전 자료는 어제 등락률이라 기준이 틀린다)
  const snapNow = stock?.at ? kst(stock.at) : null;
  const snapToday = Boolean(snapNow && snapNow.date === kst(nowMs).date && snapNow.minutes >= 9 * 60);
  const candRank = new Map((stock?.candidates || []).map((c, i) => [c.symbol, i + 1]));
  let list;
  const flash = new Map();
  if (rules.universe.source === 'daily_signal') {
    const st = dailySignalState(rules, dailySignals, nowMs);
    (st.ok ? st.spec.top || [] : []).forEach((t, i) => {
      if (t?.code && /^\d{6}$/.test(String(t.code)) && !flash.has(String(t.code))) flash.set(String(t.code), { name: t.name, daily: { spec: rules.universe.dailySpec, date: st.date, rank: i + 1, close: Number(t.close) || null } });
    });
    list = [...flash.keys()];
  } else if (rules.universe.source === 'news_flash') {
    for (const s of freshNews(news, nowMs, { maxAgeMin: rules.filters.newsMaxAgeMin, minStrength: rules.filters.newsMinStrength })) if (!flash.has(s.symbol)) flash.set(s.symbol, s);
    list = [...flash.keys()];
  } else if (usesThemeBook(rules)) {
    const ranked = [];
    for (const t of quotes ? themesForBook(rules, { brief, themeBook }, nowMs) : []) {
      const lq = quotes.get(t.leader.symbol);
      if (!lq?.price || !lq?.base) continue;
      const chg = round2((lq.price / lq.base - 1) * 100);
      if (chg >= rules.filters.leaderMinPct) ranked.push({ t, chg });
    }
    ranked.sort((a, b) => b.chg - a.chg);
    for (const { t } of ranked) {
      for (const x of t.followers) {
        if (!x?.symbol || x.symbol === t.leader.symbol || flash.has(x.symbol)) continue;
        flash.set(x.symbol, { theme: t.name, name: x.name, leader: { symbol: t.leader.symbol, name: t.leader.name }, book: t.today ? null : { daysAgo: t.daysAgo } });
      }
    }
    list = [...flash.keys()];
  } else if (rules.universe.source === 'theme_followers' || rules.universe.source === 'theme_leaders') {
    // AI 분석 오늘의 테마 → 수혜주(대장 정보를 붙여서) 또는 대장주. 같은 종목이 여러 테마에 있으면 처음 것.
    for (const t of today?.stock?.themes || []) {
      if (!t?.leader?.symbol) continue;
      const pick = rules.universe.source === 'theme_leaders' ? [t.leader] : t.followers || [];
      for (const x of pick) if (x?.symbol && x.symbol !== t.leader.symbol && !flash.has(x.symbol)) flash.set(x.symbol, { theme: t.name, name: x.name, leader: { symbol: t.leader.symbol, name: t.leader.name } });
      if (rules.universe.source === 'theme_leaders' && !flash.has(t.leader.symbol)) flash.set(t.leader.symbol, { theme: t.name, name: t.leader.name, leader: null });
    }
    list = [...flash.keys()];
  } else if (rules.universe.source === 'market_candidates') list = (stock?.candidates || []).map((c) => c.symbol);
  else if (rules.universe.source === 'market_watch') list = [...watch.keys()];
  else list = rules.universe.symbols || [];
  return list.slice(0, rules.universe.max).map((symbol) => {
    const m = idx.get(symbol) || {};
    return {
      symbol,
      name: m.name || watch.get(symbol)?.name || flash.get(symbol)?.name || symbol,
      base: snapToday ? m.base || null : null,
      warnings: m.warnings || [],
      inWatch: watch.has(symbol),
      inAvoid: avoid.has(symbol),
      candRank: candRank.get(symbol) || null, // 현황판 후보 순위 (뉴스는 위에서부터 moverNews 개만 찾아본다)
      ...(flash.get(symbol)?.theme ? { theme: flash.get(symbol).theme, ...(flash.get(symbol).leader ? { leader: flash.get(symbol).leader } : {}), ...(flash.get(symbol).book ? { themeBook: flash.get(symbol).book } : {}) } : {}),
      ...(flash.get(symbol)?.daily ? { daily: flash.get(symbol).daily } : {}),
      ...(flash.get(symbol)?.pubAt ? { news: { title: flash.get(symbol).title, pubAt: flash.get(symbol).pubAt, strength: flash.get(symbol).strength, tags: flash.get(symbol).tags || [], link: flash.get(symbol).link || null } } : {}),
    };
  });
}

// 이 시점의 시장 상황 기록 (체결에 붙여서 나중에 손실 원인 분석)
export function marketContext({ stock, brief }, nowMs) {
  const today = briefForToday(brief, nowMs);
  return {
    stockMood: stock?.mood?.score ?? null,
    stockAgeMin: stock?.at ? Math.round((nowMs - stock.at) / 60000) : null,
    briefId: today?.id || null,
  };
}

// 시장 현황판 자료가 오늘 장중(09:00 이후)에 모은 것인가. 아니면(장 전 08:30 자료·어제 자료) 새로 사지 않는다 (12/15 강세장 직원이 09:05 에 전날 기준으로 매수).
export function isIntradayToday(stock, nowMs) {
  if (!stock?.at) return false;
  const s = kst(stock.at);
  return s.date === kst(nowMs).date && s.minutes >= 9 * 60;
}

// 그날 손해 보고 판 종목 (장부 risk 칸). 날이 바뀌면 새로. 같은 날 같은 종목을 다시 사지 않는 데 쓴다.
export function riskToday(ledger, date) {
  const r = ledger?.risk;
  return r?.day === date ? r : { day: date, stopped: [] };
}
function bumpRisk(ledger, date, symbol, pnl) {
  const r = riskToday(ledger, date);
  const stopped = pnl < 0 && !r.stopped.includes(symbol) ? [...r.stopped, symbol].slice(-30) : r.stopped;
  return { day: date, stopped };
}

// 보유 종목 팔지 판단
export function exitReason(pos, price, rules, nowMs) {
  const e = pos.avgPrice;
  const x = rules.exit;
  // 살 때 정한 청산 계획이 있으면 그 손절가·목표가 (규칙표가 바뀌어도 산 뒤에는 안 바꿈). 없으면 예전처럼 %
  if (pos.plan) {
    const why = planExitReason(pos.plan, price);
    if (why) return why;
  } else {
    if (price >= e * (1 + x.takeProfitPct / 100)) return `목표 이익 ${x.takeProfitPct}% 도달`;
    if (price <= e * (1 - x.stopLossPct / 100)) return `손절 ${x.stopLossPct}%`;
  }
  const peak = Math.max(pos.peak || e, price);
  if (x.trailingStopPct > 0 && peak > e && price <= peak * (1 - x.trailingStopPct / 100)) return `최고가(${peak.toLocaleString('ko-KR')})에서 ${x.trailingStopPct}% 내림`;
  const now = kst(nowMs);
  const held = weekdaysBetween(pos.entryDay, now.date);
  const closeMin = x.closeAt ? minutesOf(x.closeAt) : null;
  if (x.maxHoldDays === 0 && closeMin != null && now.minutes >= closeMin) return `단타 정리 (${x.closeAt})`;
  if (x.maxHoldDays > 0 && held >= x.maxHoldDays && (closeMin == null || now.minutes >= closeMin)) return `최대 보유 ${x.maxHoldDays}거래일`;
  return null;
}

// 한 번의 판단. quotes: Map(symbol → { price }) 토스 현재가.
// 반환: { sells: [{symbol, price, reason}], buys: [{symbol, name, price, qty, reason}], skipped: [{symbol, why}], notes: [] }
// 보유 종목만 팔지 판단 (노트북이 1분마다, 5분 판단 사이에도 부른다)
export function decideExits({ rules, positions, quotes, nowMs }) {
  const out = { sells: [], notes: [] };
  for (const p of positions) {
    const q = quotes.get(p.symbol);
    if (!q?.price) {
      out.notes.push(`${p.name || p.symbol} 현재가를 못 받아 이번엔 팔지 판단을 건너뜀`);
      continue;
    }
    const reason = exitReason(p, q.price, rules, nowMs);
    if (reason) out.sells.push({ symbol: p.symbol, price: q.price, reason });
  }
  return out;
}

// 사는 순간 확인 (entry.setup). sig = setups.mjs orbSignal() 결과 (노트북은 토스 1분봉으로, 다시 돌려 보기는 하루 기록으로 만든다)
// 반환: { ok: true, reason, setup } | { ok: false, why }
export function setupGate(rules, sig, nowMs) {
  const so = setupOf(rules);
  if (so.setup === 'none') return { ok: true, reason: '', setup: null };
  if (so.setup === 'vol') {
    if (!sig) return { ok: false, why: '분봉 자료 없음 (거래량 급증 판단 불가)' };
    if (sig.status !== 'triggered') return { ok: false, why: `거래량: ${sig.reason || sig.status}` };
    const vt = sig.trigger;
    const vage = kst(nowMs).minutes - vt.endMin;
    if (vage > ORB_MAX_SIGNAL_AGE_MIN) return { ok: false, why: `거래량 급증 봉(${hhmm(vt.barStartMin)})이 ${vage}분 지남` };
    return { ok: true, reason: `거래량 급증 (${hhmm(vt.barStartMin)} 봉 ${vt.volumeX}배), `, setup: { kind: so.key, barStartMin: vt.barStartMin, ageMin: vage, volumeX: vt.volumeX } };
  }
  if (so.setup === 'vwap') {
    if (!sig) return { ok: false, why: '분봉 자료 없음 (VWAP 판단 불가)' };
    if (sig.status !== 'triggered') return { ok: false, why: `VWAP: ${sig.reason || sig.status}` };
    const wt = sig.trigger;
    const wage = kst(nowMs).minutes - wt.endMin;
    if (wage > ORB_MAX_SIGNAL_AGE_MIN) return { ok: false, why: `VWAP 확인 봉(${hhmm(wt.barStartMin)})이 ${wage}분 지남` };
    const pa = wt.pctAbove != null ? ` +${wt.pctAbove}%` : '';
    return { ok: true, reason: `VWAP 위${pa} (${hhmm(wt.barStartMin)} 봉), `, setup: { kind: so.key, barStartMin: wt.barStartMin, ageMin: wage, vwap: wt.vwap ?? null, pctAbove: wt.pctAbove ?? null } };
  }
  if (!sig) return { ok: false, why: '분봉 자료 없음 (시가 범위 돌파 판단 불가)' };
  if (sig.status !== 'triggered') return { ok: false, why: sig.status === 'waiting' ? sig.reason || '시가 범위 고가 아직 안 넘음' : `시가 범위: ${sig.reason || sig.status}` };
  const t = sig.trigger;
  const age = kst(nowMs).minutes - t.endMin;
  if (age > ORB_MAX_SIGNAL_AGE_MIN) return { ok: false, why: `돌파 신호(${hhmm(t.barStartMin)} 봉)가 ${age}분 지남 (늦은 진입 안 함)` };
  const over = t.pctOver != null ? `, 범위 고가 +${t.pctOver}%` : '';
  return {
    ok: true,
    reason: `시가 범위 돌파 (${hhmm(t.barStartMin)} 봉${over}), `,
    setup: { kind: so.key, level: sig.level ?? null, barStartMin: t.barStartMin, ageMin: age, volumeX: t.volumeX ?? null },
  };
}

// 사기 직전 위험 점검 (risk.mjs). risk = Map(symbol → { always, warn }) 이면 다른 살 조건을 다 통과한 종목마다 확인하고,
// 그 종목이 Map 에 없으면 '종목 상태 확인 전'(needStatus)으로 안 산다 → 노트북이 그 종목만 토스에서 받아 한 번 더 판단한다.
// risk = null 이면 점검하지 않는다 (예전 하루 기록 다시 돌려 보기 등).
export const STATUS_PENDING = '종목 상태 확인 전';
export function riskGate(rules, risk, symbol) {
  if (!risk) return { ok: true };
  const r = risk.get(symbol);
  if (!r) return { ok: false, why: STATUS_PENDING, needStatus: true };
  const why = riskBlockReason(rules, r);
  return why ? { ok: false, why: `위험 점검: ${why}` } : { ok: true };
}
// 판단 결과에서 상태를 받아야 하는 종목
export const pendingStatusSymbols = (decision) => (decision?.skipped || []).filter((s) => s.needStatus).map((s) => s.symbol);

// signals: Map(setupKey → Map(symbol → 신호)) — entry.setup 이 있는 직원만 쓴다 (없으면 그 직원은 '분봉 자료 없음'으로 안 삼)
export function decideTick({ rules, ledger, positions, quotes, market, nowMs, signals = null, risk = null, flows = null }) {
  const ex = decideExits({ rules, positions, quotes, nowMs });
  const out = { sells: ex.sells, buys: [], skipped: [], notes: ex.notes };
  const now = kst(nowMs);

  const f = rules.filters;
  const ws = minutesOf(rules.entry.windowStart);
  const we = minutesOf(rules.entry.windowEnd);
  if (now.minutes < ws || now.minutes > we) {
    out.notes.push(`사는 시간(${rules.entry.windowStart}~${rules.entry.windowEnd}) 밖`);
    return out;
  }
  const newToday = ledger.day === now.date ? ledger.newToday || 0 : 0;
  const cap = rules.entry.maxNewPerDay || Infinity; // 0 = 하루 횟수 제한 없음
  if (newToday >= cap) {
    out.notes.push(`오늘 새로 사기 ${rules.entry.maxNewPerDay}번을 다 씀`);
    return out;
  }
  const stock = market.stock;
  // 뉴스 속보 직원은 현황판 후보가 아니라 뉴스 신호·토스 현재가로 산다 → 현황판 자료 나이는 안 본다 (09:05 장 초반 뉴스를 놓치지 않게)
  const newsOnly = rules.universe.source === 'news_flash';
  const dailyOnly = rules.universe.source === 'daily_signal';
  if (dailyOnly) {
    // 하루봉 신호 직원: 시장 현황판·AI 분석을 안 본다. 과거 시험 '통과' + 어제 종가 신호 + 장 시작 직후만 (시험의 '다음 날 시가')
    const st = dailySignalState(rules, market.dailySignals, nowMs);
    if (!st.ok) {
      out.notes.push(st.why);
      return out;
    }
    const openMin = Number.isFinite(market.openMin) ? market.openMin : 9 * 60;
    if (now.minutes > openMin + DAILY_SIGNAL_BUY_MIN) {
      out.notes.push(`하루봉 신호는 장 시작 뒤 ${DAILY_SIGNAL_BUY_MIN}분 안에만 삼 (과거 시험의 다음 날 시가)`);
      return out;
    }
  }
  if (newsOnly && !market.news?.at) {
    out.notes.push('뉴스 속보 신호가 아직 없어서 새로 사지 않음 (수집기 확인)');
    return out;
  }
  if (!newsOnly && !dailyOnly && (!stock?.at || (nowMs - stock.at) / 60000 > f.maxDataAgeMin)) {
    out.notes.push(`시장 현황판 자료가 ${f.maxDataAgeMin}분보다 오래돼서 새로 사지 않음`);
    return out;
  }
  if (!newsOnly && !dailyOnly && !isIntradayToday(stock, nowMs)) {
    out.notes.push('오늘 장중 시장 현황판 자료가 아직 없어서(장 전 자료) 새로 사지 않음');
    return out;
  }
  if (f.stockMoodMin != null) {
    const mood = stock?.mood?.score;
    if (mood == null || mood < f.stockMoodMin) {
      out.notes.push(`주식 분위기 ${mood ?? '모름'} < ${f.stockMoodMin} 이라 새로 사지 않음`);
      return out;
    }
  }
  // 테마 사전 직원은 지난 분석의 테마로도 사므로 오늘 분석을 기다리지 않는다 (오늘 분석이 없으면 'AI 피할 종목' 거르기만 빠진다)
  if (['market_watch', 'theme_followers', 'theme_leaders'].includes(rules.universe.source) && !usesThemeBook(rules) && !briefForToday(market.brief, nowMs)) {
    out.notes.push('오늘 AI 분석이 아직 없어서 새로 사지 않음');
    return out;
  }

  const stoppedToday = new Set(riskToday(ledger, now.date).stopped);
  const held = new Set(positions.map((p) => p.symbol));
  const selling = new Set(out.sells.map((s) => s.symbol));
  let slots = rules.sizing.maxPositions - positions.filter((p) => !selling.has(p.symbol)).length;
  let cash = ledger.cash;
  let left = cap - newToday;

  for (const u of resolveUniverse(rules, market, nowMs, quotes)) {
    if (slots <= 0 || left <= 0) break;
    const skip = (why) => out.skipped.push({ symbol: u.symbol, name: u.name, why });
    if (held.has(u.symbol)) {
      skip('이미 보유');
      continue;
    }
    if (stoppedToday.has(u.symbol)) {
      skip('오늘 손해 보고 판 종목 (그날 다시 안 삼)');
      continue;
    }
    if (f.excludeWarnings && u.warnings.length) {
      skip(`유의사항: ${u.warnings.join(', ')}`);
      continue;
    }
    if (f.excludeAiAvoid && u.inAvoid) {
      skip('AI 피할 종목');
      continue;
    }
    if (f.requireAiWatch && !u.inWatch) {
      skip('AI 지켜볼 종목 아님');
      continue;
    }
    const q = quotes.get(u.symbol);
    if (!q?.price) {
      skip('현재가 없음');
      continue;
    }
    const base = q.base || u.base;
    if (!base) {
      skip('전일 종가를 몰라 등락률 판단 불가');
      continue;
    }
    if (u.daily?.close && Math.abs(base / u.daily.close - 1) > DAILY_SIGNAL_CLOSE_TOL) {
      skip(`하루봉 신호 종가 ${u.daily.close.toLocaleString('ko-KR')} ≠ 전일 종가 ${Math.round(base).toLocaleString('ko-KR')} (${u.daily.date} 신호가 어제 것이 아님)`);
      continue;
    }
    const chg = round2((q.price / base - 1) * 100);
    if (chg < f.minChangePct || chg > f.maxChangePct) {
      skip(`등락률 ${chg}% (범위 ${f.minChangePct}~${f.maxChangePct}% 밖)`);
      continue;
    }
    let lead = null;
    if (u.leader) {
      const lq = quotes.get(u.leader.symbol);
      const lb = lq?.base;
      if (!lq?.price || !lb) {
        skip(`대장 ${u.leader.name} 현재가·전일 종가 모름`);
        continue;
      }
      const lchg = round2((lq.price / lb - 1) * 100);
      if (lchg < f.leaderMinPct) {
        skip(`대장 ${u.leader.name} ${lchg}% < +${f.leaderMinPct}% (테마에 돈이 아직 안 들어옴)`);
        continue;
      }
      lead = { symbol: u.leader.symbol, name: u.leader.name, changePct: lchg };
    }
    // 수급 (flows = Map(종목 → 오늘 잠정 외국인·기관 순매수), null 이면 안 봄 — 예전 하루 기록 다시 돌려 보기 등)
    if (f.requireNetBuy && flows) {
      const fw = flowBlockReason(f.requireNetBuy, flows.get(u.symbol));
      if (fw) {
        skip(fw);
        continue;
      }
    }
    const sig = signals?.get(setupOf(rules).key)?.get(u.symbol);
    const gate = setupGate(rules, sig, nowMs);
    if (!gate.ok) {
      skip(gate.why);
      continue;
    }
    const fill = paperBuyPrice(q.price);
    const xp = exitPlan(rules, { entry: fill, range: sig?.range, base });
    if (!xp.ok) {
      skip(xp.why);
      continue;
    }
    const rg = riskGate(rules, risk, u.symbol);
    if (!rg.ok) {
      out.skipped.push({ symbol: u.symbol, name: u.name, why: rg.why, ...(rg.needStatus ? { needStatus: true } : {}) });
      continue;
    }
    let qty = Math.floor(rules.sizing.perTradeKrw / fill);
    while (qty > 0 && fill * qty + tradeCosts('buy', fill, qty).fee > cash) qty -= 1;
    if (qty < 1) {
      skip('모의 현금 부족');
      continue;
    }
    const themeWhy = u.theme ? `테마 ${u.theme}${lead ? ` (대장 ${lead.name} ${lead.changePct}%)` : ' 대장'}${u.themeBook ? ` [테마 사전, ${u.themeBook.daysAgo ? `${u.themeBook.daysAgo}일 전 분석` : '오늘 앞선 분석'}]` : ''}, ` : '';
    const dailyWhy = u.daily ? `하루봉 ${u.daily.spec} 신호 (${u.daily.date} 종가, ${u.daily.rank}위), ` : '';
    const newsWhy = u.news ? `호재 보도 ${Math.max(0, Math.round((nowMs - u.news.pubAt) / 60000))}분 뒤 (${u.news.tags.join('·') || '호재'}): ${u.news.title.slice(0, 40)}, ` : '';
    out.buys.push({ symbol: u.symbol, name: u.name, price: q.price, qty, changePct: chg, inWatch: u.inWatch, candRank: u.candRank, setup: gate.setup, ...(u.news ? { news: { ...u.news, delayMin: Math.round((nowMs - u.news.pubAt) / 60000) } } : {}), ...(u.theme ? { theme: { name: u.theme, leader: lead, ...(u.themeBook ? { fromBook: true, daysAgo: u.themeBook.daysAgo } : {}) } } : {}), ...(f.requireNetBuy && flows?.get(u.symbol) ? { flow: { foreignNet: flows.get(u.symbol).foreignNet, instNet: flows.get(u.symbol).instNet } } : {}), ...(xp.plan ? { plan: xp.plan } : {}), ...(u.daily ? { daily: u.daily } : {}), reason: `${gate.reason}${dailyWhy}${themeWhy}${newsWhy}${u.inWatch ? 'AI 지켜볼 종목, ' : ''}등락률 ${chg}%` });
    cash -= fill * qty + tradeCosts('buy', fill, qty).fee;
    slots -= 1;
    left -= 1;
  }
  return out;
}

// 산 그때의 판단 재료 (체결 context 에 붙인다 → 개선 루프 improve/ 가 손실 원인을 나눌 때 쓴다)
export function entryContext(ctx, buy, source) {
  return { ...ctx, why: buy.reason, changePct: buy.changePct ?? null, inWatch: Boolean(buy.inWatch), candRank: buy.candRank ?? null, source: source || null, ...(buy.setup ? { setup: buy.setup } : {}), ...(buy.news ? { news: buy.news } : {}), ...(buy.theme ? { theme: buy.theme } : {}), ...(buy.flow ? { flow: buy.flow } : {}), ...(buy.plan ? { plan: buy.plan } : {}), ...(buy.daily ? { daily: buy.daily } : {}) };
}

// 하루 동안 '못 산 이유'·'안 산 이유' 횟수 (장부에 붙인다. 쓰기가 늘지 않는다 — 장부는 어차피 판단마다 저장)
// 숫자는 지워서 같은 이유끼리 모은다: '등락률 3.2% (범위 3~15% 밖)' → '등락률 #% (범위 #~#% 밖)'
export const reasonKey = (s) => String(s || '').replace(/[-+]?\d[\d,.]*/g, '#').slice(0, 60);
export function tallyDay(prev, decision, date) {
  const base = prev?.day === date ? prev : { day: date, ticks: 0, notes: {}, skipped: {} };
  const out = { day: date, ticks: base.ticks + 1, notes: { ...base.notes }, skipped: { ...base.skipped } };
  const bump = (obj, k) => {
    if (!(k in obj) && Object.keys(obj).length >= 30) return; // 종류가 너무 많아지지 않게
    obj[k] = (obj[k] || 0) + 1;
  };
  for (const n of decision.notes || []) bump(out.notes, reasonKey(n));
  for (const s of decision.skipped || []) bump(out.skipped, reasonKey(s.why));
  return out;
}

// ---------------------------------------------------------------- 모의 체결

export const paperBuyPrice = (price) => ceilTick(price * (1 + PAPER_SLIPPAGE));
export const paperSellPrice = (price) => floorTick(price * (1 - PAPER_SLIPPAGE));

export function applyBuy(ledger, { symbol, name, price, qty, plan = null }, nowMs, context = {}) {
  const fill = paperBuyPrice(price);
  const { fee } = tradeCosts('buy', fill, qty);
  const now = kst(nowMs);
  const nextLedger = {
    ...ledger,
    cash: ledger.cash - fill * qty - fee,
    fees: (ledger.fees || 0) + fee,
    day: now.date,
    newToday: (ledger.day === now.date ? ledger.newToday || 0 : 0) + 1,
  };
  const position = { symbol, name, qty, avgPrice: fill, buyFee: fee, entryAt: nowMs, entryDay: now.date, peak: fill, lastPrice: price, context, ...(plan ? { plan } : {}) };
  const trade = { side: 'buy', symbol, name, qty, price: fill, amount: fill * qty, fee, tax: 0, at: nowMs, context };
  return { ledger: nextLedger, position, trade };
}

export function applySell(ledger, pos, price, nowMs, reason, context = {}) {
  const fill = paperSellPrice(price);
  const { fee, tax } = tradeCosts('sell', fill, pos.qty);
  const proceeds = fill * pos.qty - fee - tax;
  const costBasis = pos.avgPrice * pos.qty + (pos.buyFee || 0);
  const pnl = proceeds - costBasis;
  const win = pnl > 0;
  const nextLedger = {
    ...ledger,
    risk: bumpRisk(ledger, kst(nowMs).date, pos.symbol, pnl),
    cash: ledger.cash + proceeds,
    realizedPnl: (ledger.realizedPnl || 0) + pnl,
    fees: (ledger.fees || 0) + fee + tax,
    closed: (ledger.closed || 0) + 1,
    wins: (ledger.wins || 0) + (win ? 1 : 0),
    losses: (ledger.losses || 0) + (win ? 0 : 1),
  };
  const trade = {
    side: 'sell',
    symbol: pos.symbol,
    name: pos.name,
    qty: pos.qty,
    price: fill,
    amount: fill * pos.qty,
    fee,
    tax,
    pnl,
    pnlPct: round2((pnl / costBasis) * 100),
    holdMin: Math.round((nowMs - pos.entryAt) / 60000),
    reason,
    entryContext: pos.context || {},
    at: nowMs,
    context,
  };
  return { ledger: nextLedger, trade };
}

export function equityOf(ledger, positions) {
  const held = positions.reduce((s, p) => s + p.qty * (p.lastPrice || p.avgPrice), 0);
  const equity = Math.round(ledger.cash + held);
  return { equity, returnPct: round2((equity / ledger.initialCash - 1) * 100), held: Math.round(held) };
}

export function newLedger(initialCash) {
  return { initialCash, cash: initialCash, realizedPnl: 0, fees: 0, closed: 0, wins: 0, losses: 0, day: null, newToday: 0 };
}
