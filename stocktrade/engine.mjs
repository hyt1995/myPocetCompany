// 국내 주식 판단·모의 체결 (순수 함수, 외부 의존 없음). 노트북 프로그램이 5분마다 부른다.
// 숫자는 여기서 계산한다. 시장조사(시장 현황판·AI 분석)는 종목 고르기·거르기에만 쓴다.

import { PAPER_SLIPPAGE, ceilTick, floorTick, kst, minutesOf, tradeCosts } from './protocol.mjs';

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

// 규칙표의 종목 고르기 → [{ symbol, name, base, warnings, inWatch, inAvoid }]
export function resolveUniverse(rules, { stock, brief }, nowMs) {
  const today = briefForToday(brief, nowMs);
  const watch = new Map((today?.stock?.watch || []).map((w) => [w.symbol, w]));
  const avoid = new Set((today?.stock?.avoid || []).map((w) => w.symbol));
  const idx = marketIndex(stock);
  // 현황판 숫자로 전일 종가를 거꾸로 구하는 건 오늘 장중에 모은 자료일 때만 (장 전 자료는 어제 등락률이라 기준이 틀린다)
  const snapNow = stock?.at ? kst(stock.at) : null;
  const snapToday = Boolean(snapNow && snapNow.date === kst(nowMs).date && snapNow.minutes >= 9 * 60);
  const candRank = new Map((stock?.candidates || []).map((c, i) => [c.symbol, i + 1]));
  let list;
  if (rules.universe.source === 'market_candidates') list = (stock?.candidates || []).map((c) => c.symbol);
  else if (rules.universe.source === 'market_watch') list = [...watch.keys()];
  else list = rules.universe.symbols || [];
  return list.slice(0, rules.universe.max).map((symbol) => {
    const m = idx.get(symbol) || {};
    return {
      symbol,
      name: m.name || watch.get(symbol)?.name || symbol,
      base: snapToday ? m.base || null : null,
      warnings: m.warnings || [],
      inWatch: watch.has(symbol),
      inAvoid: avoid.has(symbol),
      candRank: candRank.get(symbol) || null, // 현황판 후보 순위 (뉴스는 위에서부터 moverNews 개만 찾아본다)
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

// 분위기 점수로 금액 비율 (sizing.moodSteps). 반환 { pct } 또는 { block: '이유' }. moodSteps 가 없으면 { pct: 100 }.
export function moodSizing(sizing, mood) {
  const steps = sizing?.moodSteps;
  if (!steps?.length) return { pct: 100 };
  if (mood == null) return { block: '주식 분위기 점수를 몰라 금액을 정할 수 없어 새로 사지 않음' };
  if (mood < steps[0].min) return { block: `주식 분위기 ${mood} < ${steps[0].min} 이라 새로 사지 않음 (금액 조절 가장 낮은 칸)` };
  let pct = steps[0].pct;
  for (const x of steps) if (mood >= x.min) pct = x.pct;
  return { pct };
}

// 그날 손실 기록 (장부 risk 칸): 판 거래 손익 합, 연속 손실 횟수, 손해 보고 판 종목. 날이 바뀌면 새로.
export function riskToday(ledger, date) {
  const r = ledger?.risk;
  return r?.day === date ? r : { day: date, pnl: 0, streak: 0, stopped: [] };
}
function bumpRisk(ledger, date, symbol, pnl) {
  const r = riskToday(ledger, date);
  const loss = !(pnl > 0);
  const stopped = pnl < 0 && !r.stopped.includes(symbol) ? [...r.stopped, symbol].slice(-30) : r.stopped;
  return { day: date, pnl: Math.round(r.pnl + pnl), streak: loss ? r.streak + 1 : 0, stopped };
}

// 손실 차단기: 그날 새로 사기를 멈춰야 하면 이유, 아니면 null
export function riskBlock(rules, ledger, date) {
  const rk = rules.risk || {};
  const r = riskToday(ledger, date);
  if (rk.dailyLossStopPct != null && r.pnl < 0) {
    const limit = ((ledger.initialCash || 0) * rk.dailyLossStopPct) / 100;
    if (-r.pnl >= limit) return `오늘 손실 ${Math.round(-r.pnl).toLocaleString('ko-KR')}원이 한도(모의 자금의 ${rk.dailyLossStopPct}%)를 넘어 새로 사지 않음 (손실 차단기)`;
  }
  if (rk.maxConsecutiveLosses != null && r.streak >= rk.maxConsecutiveLosses) return `오늘 연속 ${r.streak}번 손해 보고 팔아서 새로 사지 않음 (손실 차단기)`;
  return null;
}

// 보유 종목 팔지 판단
export function exitReason(pos, price, rules, nowMs) {
  const e = pos.avgPrice;
  const x = rules.exit;
  if (price >= e * (1 + x.takeProfitPct / 100)) return `목표 이익 ${x.takeProfitPct}% 도달`;
  if (price <= e * (1 - x.stopLossPct / 100)) return `손절 ${x.stopLossPct}%`;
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

export function decideTick({ rules, ledger, positions, quotes, market, nowMs }) {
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
  if (newToday >= rules.entry.maxNewPerDay) {
    out.notes.push(`오늘 새로 사기 ${rules.entry.maxNewPerDay}번을 다 씀`);
    return out;
  }
  const stock = market.stock;
  if (!stock?.at || (nowMs - stock.at) / 60000 > f.maxDataAgeMin) {
    out.notes.push(`시장 현황판 자료가 ${f.maxDataAgeMin}분보다 오래돼서 새로 사지 않음`);
    return out;
  }
  if (!isIntradayToday(stock, nowMs)) {
    out.notes.push('오늘 장중 시장 현황판 자료가 아직 없어서(장 전 자료) 새로 사지 않음');
    return out;
  }
  const blocked = riskBlock(rules, ledger, now.date);
  if (blocked) {
    out.notes.push(blocked);
    return out;
  }
  if (f.stockMoodMin != null) {
    const mood = stock.mood?.score;
    if (mood == null || mood < f.stockMoodMin) {
      out.notes.push(`주식 분위기 ${mood ?? '모름'} < ${f.stockMoodMin} 이라 새로 사지 않음`);
      return out;
    }
  }
  const size = moodSizing(rules.sizing, stock.mood?.score ?? null);
  if (size.block) {
    out.notes.push(size.block);
    return out;
  }
  const perTrade = Math.round((rules.sizing.perTradeKrw * size.pct) / 100);
  const noReentry = rules.entry.noReentryAfterStop !== false;
  const stoppedToday = new Set(riskToday(ledger, now.date).stopped);
  if (rules.universe.source === 'market_watch' && !briefForToday(market.brief, nowMs)) {
    out.notes.push('오늘 AI 분석이 아직 없어서 새로 사지 않음');
    return out;
  }

  const held = new Set(positions.map((p) => p.symbol));
  const selling = new Set(out.sells.map((s) => s.symbol));
  let slots = rules.sizing.maxPositions - positions.filter((p) => !selling.has(p.symbol)).length;
  let cash = ledger.cash;
  let left = rules.entry.maxNewPerDay - newToday;

  for (const u of resolveUniverse(rules, market, nowMs)) {
    if (slots <= 0 || left <= 0) break;
    const skip = (why) => out.skipped.push({ symbol: u.symbol, name: u.name, why });
    if (held.has(u.symbol)) {
      skip('이미 보유');
      continue;
    }
    if (noReentry && stoppedToday.has(u.symbol)) {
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
    const chg = round2((q.price / base - 1) * 100);
    if (chg < f.minChangePct || chg > f.maxChangePct) {
      skip(`등락률 ${chg}% (범위 ${f.minChangePct}~${f.maxChangePct}% 밖)`);
      continue;
    }
    const fill = paperBuyPrice(q.price);
    let qty = Math.floor(perTrade / fill);
    while (qty > 0 && fill * qty + tradeCosts('buy', fill, qty).fee > cash) qty -= 1;
    if (qty < 1) {
      skip('모의 현금 부족');
      continue;
    }
    out.buys.push({
      symbol: u.symbol,
      name: u.name,
      price: q.price,
      qty,
      changePct: chg,
      inWatch: u.inWatch,
      candRank: u.candRank,
      sizePct: size.pct,
      reason: `${u.inWatch ? 'AI 지켜볼 종목, ' : ''}등락률 ${chg}%${size.pct !== 100 ? `, 분위기 금액 ${size.pct}%` : ''}`,
    });
    cash -= fill * qty + tradeCosts('buy', fill, qty).fee;
    slots -= 1;
    left -= 1;
  }
  return out;
}

// 산 그때의 판단 재료 (체결 context 에 붙인다 → 개선 루프 improve/ 가 손실 원인을 나눌 때 쓴다)
export function entryContext(ctx, buy, source) {
  return { ...ctx, why: buy.reason, changePct: buy.changePct ?? null, inWatch: Boolean(buy.inWatch), candRank: buy.candRank ?? null, sizePct: buy.sizePct ?? 100, source: source || null };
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

export function applyBuy(ledger, { symbol, name, price, qty }, nowMs, context = {}) {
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
  const position = { symbol, name, qty, avgPrice: fill, buyFee: fee, entryAt: nowMs, entryDay: now.date, peak: fill, lastPrice: price, context };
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
