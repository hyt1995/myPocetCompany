// 국내 주식 매매 프로그램 (노트북, pm2 이름 mpc-stock). 코인 매매(mpc-coin)·시장 현황판(mpc-market)과 따로 돈다.
//
// - 모의매매: 장 운영일 09:05~15:15, 5분마다 직원(전략)별로 판단 → 모의 장부에 기록. 시세는 토스증권 현재가.
//   보유 종목의 팔기(목표·손절·트레일링·시각)는 그 사이에도 1분마다 확인 (보유가 없으면 토스를 부르지 않음, 팔 때만 Firestore 에 씀).
//   종목 고르기·거르기는 시장 현황판(mpc_mw_latest/stock)과 AI 분석(mpc_mw_latest/brief)을 리스너로 받아 쓴다.
// - 실제 주문: 사장님이 /stocks 화면에서 누른 서명된 명령만. .env 의 TOSS_LIVE_ENABLED=true 이고 한 번 금액 한도 안일 때만.
//   직원(전략)은 실제 주문을 내지 않는다.
// 실행: npm start (계속), npm run check (토스 연결만 확인하고 끝)

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMAND_TTL_MS, DAILY_SIGNALS_FILE, EXIT_CHECK_MINUTES, TICK_MINUTES, checkLiveOrder, flowFresh, flowKeep, kst, minutesOf, setupOf, validateRules } from '../../protocol.mjs';
import { VWAP_MIN_BARS, orbSignal, volSignal, vwapSignal } from '../../setups.mjs';
import { applyBuy, applySell, decideExits, decideTick, entryContext, equityOf, marketContext, newLedger, pendingStatusSymbols, resolveUniverse, tallyDay, themeBookLeaders, usesThemeBook } from '../../engine.mjs';
import { BOOK_KEEP_DAYS, BOOK_SEED_LIMIT, bookSummary, emptyBook, mergeBrief } from '../../themebook.mjs';
import { RISK_STATUS_TTL_MS, RISK_WARN_TTL_MS, riskOfStatus } from '../../risk.mjs';
import { newDayRecord, recordTick, trackedSymbols } from '../../replay.mjs';
import { reactLeaders, reactNeed, recordReact } from '../../react.mjs';
import { KEEP_DAYS, appendFill, backfillReview, isBackfilled, keepFrom, loadDayFile, pruneReview, saveDayFile } from '../../review.mjs';
import { verify } from '../../signing.mjs';
import { marketWatch, reconnectOutcome, resubscribeDelayMs } from '../../listenwatch.mjs';
import { inTickWindow } from '../../daywork.mjs';
import { startDailyJob } from './dailyjob.js';
import { checkConfig, config } from './config.js';
import {
  addTrade,
  claimCommand,
  finishCommand,
  initDb,
  loadOldReview,
  loadRecentBriefs,
  loadState,
  onMarket,
  onMembers,
  onPendingCommands,
  removePosition,
  resetNetwork,
  saveAccount,
  saveLedger,
  savePosition,
  saveStatus,
} from './store.js';
import { createToss } from './toss.js';

const log = (...a) => console.log(new Date().toISOString(), ...a);
const toss = createToss({ ...config.toss, tokenPath: resolve(config.dataDir, 'token.json') });

const members = new Map();
const market = { stock: null, brief: null, news: null, themeBook: null, dailySignals: null, openMin: null }; // themeBook = 테마 사전 (노트북 파일, ../../themebook.mjs) · dailySignals = 하루봉 신호 (stocklab 파일) · openMin = 오늘 장 시작(분)
let ledgers = new Map();
let positions = new Map();
let session = { date: null, open: null };
let ticking = false;
let exiting = false; // 1분 팔기 확인 중 (5분 판단과 겹치지 않게)
let baseCache = { date: null, map: new Map() };
let lastTick = null;
let dailyJob = { status: () => null }; // 하루봉 과거 시험 자동 실행 (main 에서 시작)
const riskCache = { info: new Map(), warn: new Map() }; // 위험 점검: 종목 정보 10분·유의사항(VI 포함) 1분 기억 (메모리만)
let dayRec = null; // 오늘 장중 기록 (노트북 파일 data/review/days/{날짜}.json) — 개선 루프(mpc-improve)가 '다시 돌려 보기'·'놓친 기회'에 쓴다
const reviewDir = resolve(config.dataDir, 'review');
const themeBookPath = resolve(config.dataDir, 'themebook.json');
const recentErrors = [];
// 리스너 감시 (../../listenwatch.mjs): 오류 나면 다시 붙이고, 장중 현황판이 오래되면 연결을 다시 한다
const listen = { unsub: {}, failures: {}, retry: {}, reconnects: 0, lastReconnectAt: 0, lastOutcome: null };
let commandsBusy = 0; // 명령 처리 중엔 연결을 끊지 않는다 (실제 주문 확인 중 끊기지 않게)

function noteError(where, err) {
  const e = { at: Date.now(), where, message: String(err?.message || err).slice(0, 300) };
  recentErrors.unshift(e);
  recentErrors.length = Math.min(recentErrors.length, 10);
  log(`[오류] ${where}:`, e.message);
}

const liveStatus = () => ({ enabled: config.live.enabled, maxOrderKrw: config.live.maxOrderKrw, hasSecret: Boolean(config.live.secret) });

// ---------------------------------------------------------------- 모의매매 한 번

async function sessionToday(nowMs) {
  const { date } = kst(nowMs);
  if (session.date === date && session.open !== null) return session;
  try {
    session = await toss.today(date);
  } catch (err) {
    noteError('장 운영 정보', err);
    session = { date, open: null };
  }
  if (session.open === null) {
    const wd = kst(nowMs).weekday;
    session = { date, open: wd !== 0 && wd !== 6, startMin: 540, endMin: 930, guessed: true };
  }
  log(`오늘(${date}) ${session.open ? '개장' : '휴장'}${session.guessed ? ' (평일 기본값)' : ''}`);
  return session;
}

// 오늘 기록: 재시작해도 이어서 쓰게 노트북 파일에서 읽는다 (Firestore 읽기 없음). 날이 바뀔 때 14일 지난 파일을 지운다.
async function openDay(date) {
  try {
    const n = pruneReview(reviewDir, date);
    if (n) log(`개선 루프 원자료: ${KEEP_DAYS}일 지난 파일 ${n}개 지움`);
  } catch (err) {
    noteError('지난 원자료 지우기', err);
  }
  try {
    const saved = loadDayFile(reviewDir, date);
    if (saved) return { ...newDayRecord(date), ...saved };
  } catch (err) {
    noteError('하루 기록 읽기', err);
  }
  return newDayRecord(date);
}

// 모의 체결: 화면용 Firestore(mpc_stk_trades) + 개선 루프용 노트북 파일 (같은 id). 파일 쓰기가 실패해도 매매는 계속.
async function recordPaperTrade(t) {
  const id = await addTrade(t);
  try {
    appendFill(reviewDir, { id, ...t });
  } catch (err) {
    noteError('체결 파일 기록', err);
  }
}

// ---------------------------------------------------------------- 하루봉 신호 (universe.source daily_signal 직원, 2027-01-01)
// stocklab 하루봉 과거 시험이 장 뒤 쓰는 파일을 판단 때 읽는다 (파일이 바뀌었을 때만 다시 읽음, Firestore 읽기 0).
// 파일을 쓰는 중이라 못 읽으면 전에 읽은 것을 그대로 쓴다.
const dailySignalsPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../..', DAILY_SIGNALS_FILE);
let dailySignalsMtime = 0;
function refreshDailySignals() {
  try {
    if (!existsSync(dailySignalsPath)) return;
    const mt = statSync(dailySignalsPath).mtimeMs;
    if (mt === dailySignalsMtime) return;
    const doc = JSON.parse(readFileSync(dailySignalsPath, 'utf8'));
    if (!doc || typeof doc !== 'object' || !doc.specs) return;
    market.dailySignals = doc;
    dailySignalsMtime = mt;
    const pass = Object.entries(doc.specs).filter(([, v]) => v?.verdict === '통과').map(([k]) => k);
    log(`하루봉 신호 파일: ${doc.date} 종가 기준 · 규칙표 ${Object.keys(doc.specs).length}개 · 통과 ${pass.length ? pass.join(', ') : '없음'}`);
  } catch (err) {
    noteError('하루봉 신호 파일 읽기', err);
  }
}

// ---------------------------------------------------------------- 테마 사전 (테마 사전 직원 universe.themeBookDays 용)
// AI 분석 문서가 리스너로 올 때마다 더하고 파일에 쓴다 (Firestore 읽기 추가 0). 파일이 없을 때만 켤 때 한 번 최근 분석 기록을 읽어 채운다.
function loadThemeBook() {
  try {
    if (existsSync(themeBookPath)) return JSON.parse(readFileSync(themeBookPath, 'utf8'));
  } catch (err) {
    noteError('테마 사전 파일 읽기', err);
  }
  return null;
}
function saveThemeBook(book) {
  try {
    mkdirSync(config.dataDir, { recursive: true });
    writeFileSync(`${themeBookPath}.tmp`, JSON.stringify(book));
    renameSync(`${themeBookPath}.tmp`, themeBookPath);
  } catch (err) {
    noteError('테마 사전 파일 쓰기', err);
  }
}
async function initThemeBook() {
  let book = loadThemeBook();
  if (!book?.themes) {
    book = emptyBook();
    try {
      const briefs = await loadRecentBriefs(Date.now() - BOOK_KEEP_DAYS * 86_400_000, BOOK_SEED_LIMIT);
      for (const b of briefs) book = mergeBrief(book, b);
      log(`테마 사전 처음 채움: AI 분석 기록 ${briefs.length}개 읽음`);
    } catch (err) {
      noteError('테마 사전 처음 채우기 (오늘부터 분석이 올 때마다 쌓음)', err);
    }
    saveThemeBook(book);
  }
  market.themeBook = book;
  if (market.brief) addBriefToBook(market.brief);
  const s = bookSummary(book, Date.now(), 10);
  log(`테마 사전: 지난 10일 테마 ${s.themes}개 · 수혜주 ${s.followers}종목 (더한 분석 ${s.briefs}개)`);
}
function addBriefToBook(brief) {
  if (!market.themeBook || !brief?.id) return;
  const next = mergeBrief(market.themeBook, brief);
  if (next === market.themeBook) return;
  market.themeBook = next;
  saveThemeBook(next);
}

// 처음 한 번만: 파일이 비어 있으면 예전 Firestore 기록(지난 14일 mpc_stk_days·모의 체결)을 파일로 옮긴다.
async function backfillOnce() {
  if (isBackfilled(reviewDir)) return;
  const today = kst().date;
  const from = keepFrom(today);
  const old = await loadOldReview(from, Date.parse(`${from}T00:00:00Z`) - 9 * 3600_000);
  const r = backfillReview(reviewDir, old, today);
  log(`개선 루프 원자료 처음 옮기기: 하루 기록 ${r.days}개 · 모의 체결 ${r.fills}건 → ${reviewDir}`);
}

// onlyIds: 뉴스 속보 신호가 바뀌었을 때 그 직원들만 바로 판단 (5분을 기다리지 않음)
async function runTick(why = 'timer', onlyIds = null) {
  if (ticking) return;
  ticking = true;
  for (let i = 0; exiting && i < 100; i += 1) await new Promise((r) => setTimeout(r, 200)); // 1분 확인이 끝나길 잠깐 기다림
  const nowMs = Date.now();
  const t = kst(nowMs);
  try {
    const s = await sessionToday(nowMs);
    if (!s.open) return;
    if (!inTickWindow(t.minutes, s)) return; // 장 시작 5분 뒤 ~ 끝 15분 전 (토스 장 운영 시각, 10시 개장일 포함 — ../../daywork.mjs)
    if (why !== 'news') await watchMarket(nowMs, s);
    market.openMin = Number.isFinite(s.startMin) ? s.startMin : null;
    refreshDailySignals();

    const list = [...members.values()].filter((m) => m.rulesOk && (!onlyIds || onlyIds.includes(m.id)));
    if (dayRec?.day !== t.date) dayRec = await openDay(t.date);
    const want = new Set();
    const names = new Map();
    const universes = new Map();
    const bookLeaders = new Set(); // 테마 사전 직원 때문에만 묻는 대장주 (하루 기록에는 기준을 넘은 대장만 남긴다)
    const bookIds = [];
    for (const m of list) {
      for (const p of positions.get(m.id) || []) want.add(p.symbol);
      if (!m.active) continue;
      // 테마 사전 직원: 대장 현재가를 먼저 받아야 어느 수혜주를 볼지 정해진다 → 여기서는 대장만, 현재가를 받은 뒤 다시 고른다
      if (usesThemeBook(m.rules)) {
        for (const l of themeBookLeaders(m.rules, market, nowMs)) {
          want.add(l.symbol);
          names.set(l.symbol, l.name);
          bookLeaders.add(l.symbol);
        }
        bookIds.push(m.id);
      }
      const u = resolveUniverse(m.rules, market, nowMs);
      universes.set(m.id, u);
      for (const x of u) {
        want.add(x.symbol);
        names.set(x.symbol, x.name);
        if (x.leader) {
          want.add(x.leader.symbol); // 수혜주 직원: 대장 등락률을 봐야 한다 (전일 종가도 같이)
          names.set(x.leader.symbol, x.leader.name);
        }
      }
    }
    // 테마 사전 대장 말고도 필요한 종목 (보유·다른 직원이 살펴볼 종목·하루 기록 종목)
    const otherWant = new Set();
    for (const m of list) for (const p of positions.get(m.id) || []) otherWant.add(p.symbol);
    for (const u of universes.values()) for (const x of u) {
      otherWant.add(x.symbol);
      if (x.leader) otherWant.add(x.leader.symbol);
    }
    for (const s of trackedSymbols(dayRec, market, nowMs)) otherWant.add(s);
    // 하루 기록용: 후보 위 10개·AI 지켜볼 종목·오늘 이미 기록 중인 종목도 같이 묻는다 (토스 현재가 한 번에, 판단에는 영향 없음)
    const decisionWant = want.size;
    const decisionSet = new Set(want);
    for (const s of trackedSymbols(dayRec, market, nowMs)) want.add(s);
    // 수혜주 반응 기록 (../../react.mjs, 지시서 #10 3-5): 테마 대장 현재가·전일 종가. 판단에는 안 쓴다. 5분 판단 때만 (뉴스 즉시 판단 땐 안 함)
    // 테마 사전 직원이 켜져 있으면 이미 묻는 대장과 같은 목록이라 토스 호출이 늘지 않는다
    const reactOnly = new Set();
    if (!onlyIds) {
      for (const l of reactLeaders(market, nowMs)) {
        if (!want.has(l.symbol)) reactOnly.add(l.symbol);
        want.add(l.symbol);
        decisionSet.add(l.symbol);
        if (!names.has(l.symbol)) names.set(l.symbol, l.name);
      }
    }
    for (const c of market.stock?.candidates || []) if (c?.symbol && !names.has(c.symbol)) names.set(c.symbol, c.name);
    if (!decisionWant) {
      if (why === 'news') return; // 뉴스 즉시 판단인데 살 만한 신호가 없음 → 상태는 그대로
      lastTick = { at: nowMs, why, note: '살펴볼 종목이 없어요 (시장 현황판 후보가 비었거나 켜진 직원이 없음)' };
      return;
    }
    const quotes = await toss.prices([...want]);
    // 전일 종가가 없는 종목은 일봉에서 (하루 한 번만 묻고 기억)
    if (baseCache.date !== t.date) baseCache = { date: t.date, map: new Map() };
    const fillBases = async (qs) => {
      for (const [sym, q] of qs) {
        if (q.base || !decisionSet.has(sym)) continue; // 기록만 하는 종목은 일봉을 따로 묻지 않는다
        if (!baseCache.map.has(sym)) {
          try {
            baseCache.map.set(sym, await toss.prevClose(sym, t.date));
          } catch (err) {
            noteError(`전일 종가 ${sym}`, err);
            baseCache.map.set(sym, null);
          }
        }
        q.base = baseCache.map.get(sym);
      }
    };
    await fillBases(quotes);
    // 테마 사전 직원: 대장 등락률을 본 뒤 수혜주를 고르고, 아직 안 물은 수혜주만 토스에 한 번 더 묻는다
    const liveLeaders = new Set();
    if (bookIds.length) {
      const extra = new Set();
      for (const id of bookIds) {
        const m = members.get(id);
        const u = resolveUniverse(m.rules, market, nowMs, quotes);
        universes.set(id, u);
        for (const x of u) {
          if (x.leader) liveLeaders.add(x.leader.symbol);
          names.set(x.symbol, x.name);
          decisionSet.add(x.symbol);
          if (!quotes.has(x.symbol)) extra.add(x.symbol);
        }
      }
      if (extra.size) {
        try {
          const more = await toss.prices([...extra]);
          await fillBases(more);
          for (const [sym, q] of more) quotes.set(sym, q);
        } catch (err) {
          noteError('테마 사전 수혜주 현재가', err);
        }
      }
      await fillBases(quotes); // 기록용으로만 물었던 종목이 수혜주가 됐으면 전일 종가도 (하루 한 번 기억)
    }
    // 수혜주 반응 기록: 대장이 +5% 에 닿은 테마(오늘 이미 기록 중인 테마 포함)의 대장·수혜주 현재가. 판단용 quotes 와 따로 담는다 (판단에 안 섞임)
    let reactQuotes = null;
    if (!onlyIds) {
      try {
        const need = [...reactNeed(dayRec, market, nowMs, quotes).keys()];
        reactQuotes = new Map(need.filter((sym) => quotes.has(sym)).map((sym) => [sym, quotes.get(sym)]));
        const miss = need.filter((sym) => !quotes.has(sym));
        if (miss.length) {
          const more = await toss.prices(miss);
          for (const sym of more.keys()) decisionSet.add(sym); // 전일 종가가 없으면 일봉에서 (종목당 하루 한 번 기억)
          await fillBases(more);
          for (const [sym, q] of more) reactQuotes.set(sym, q);
        }
      } catch (err) {
        noteError('수혜주 반응 기록 현재가', err);
      }
    }
    const signals = await setupSignals(list, universes, nowMs);
    const flows = await loadFlows(list, universes, t.date, nowMs);
    const ctx = marketContext(market, nowMs);
    const risk = new Map(); // 이번 판단의 위험 점검 결과 (종목 → { always, warn }) — 직원끼리 같이 쓴다
    let buys = 0;
    let sells = 0;
    const recorded = [];

    for (const m of list) {
      let ledger = ledgers.get(m.id) || newLedger(m.paperCash);
      let held = positions.get(m.id) || [];
      if (!m.active && !held.length) continue;
      let d = decideTick({ rules: m.rules, ledger, positions: held, quotes, market, nowMs, signals, risk, flows });
      // 다른 살 조건을 다 통과한 종목만 토스에서 종목 상태(거래정지·VI·유의사항)를 받아 한 번 더 판단 (risk.mjs)
      for (let pass = 0; pass < 2 && m.active; pass += 1) {
        const pend = pendingStatusSymbols(d);
        if (!pend.length) break;
        await loadRisk(pend, t.date, nowMs, risk);
        d = decideTick({ rules: m.rules, ledger, positions: held, quotes, market, nowMs, signals, risk, flows });
      }
      if (!m.active) d.buys = [];
      if (m.active) recorded.push({ id: m.id, v: m.rulesVersion || 1, rules: m.rules, universe: universes.get(m.id) || [], decision: d });

      for (const s of d.sells) {
        const pos = held.find((p) => p.symbol === s.symbol);
        const r = applySell(ledger, pos, s.price, nowMs, s.reason, ctx);
        ledger = r.ledger;
        held = held.filter((p) => p.symbol !== s.symbol);
        await recordPaperTrade({ ...r.trade, memberId: m.id, memberName: m.name, mode: 'paper', rulesVersion: m.rulesVersion || 1 });
        await removePosition(m.id, s.symbol);
        sells += 1;
        log(`[${m.name}] 모의 매도 ${pos.name} ${pos.qty}주 @${r.trade.price} 손익 ${r.trade.pnl}원 (${s.reason})`);
      }
      for (const b of d.buys) {
        const r = applyBuy(ledger, b, nowMs, entryContext(ctx, b, m.rules.universe.source));
        ledger = r.ledger;
        held = [...held, r.position];
        await recordPaperTrade({ ...r.trade, memberId: m.id, memberName: m.name, mode: 'paper', reason: b.reason, rulesVersion: m.rulesVersion || 1 });
        buys += 1;
        log(`[${m.name}] 모의 매수 ${b.name} ${b.qty}주 @${r.trade.price} (${b.reason})`);
      }
      for (const p of held) {
        const q = quotes.get(p.symbol);
        if (q?.price) {
          p.lastPrice = q.price;
          p.peak = Math.max(p.peak || p.avgPrice, q.price);
        }
        await savePosition(m.id, p);
      }
      const eq = equityOf(ledger, held);
      ledger = { ...ledger, ...eq, dayStats: tallyDay(ledger.dayStats, d, t.date), lastTick: { at: nowMs, notes: d.notes.slice(0, 5), skipped: d.skipped.slice(0, 8), buys: d.buys.length, sells: d.sells.length } };
      ledgers.set(m.id, ledger);
      positions.set(m.id, held);
      await saveLedger(m.id, ledger);
    }
    try {
      // 테마 사전 때문에만 물은 대장주는 기준을 넘은 것만 기록 (하루 기록 종목 칸 60개를 다른 직원 몫으로 남김)
      // 수혜주 반응 기록 때문에만 물은 대장주도 같은 이유로 빼고, 반응 기록은 따로 react 칸에 (../../react.mjs)
      const skipRec = new Set([...bookLeaders, ...reactOnly]);
      const recQuotes = skipRec.size ? new Map([...quotes].filter(([sym]) => !skipRec.has(sym) || liveLeaders.has(sym) || otherWant.has(sym))) : quotes;
      recordTick(dayRec, { nowMs, market, quotes: recQuotes, names, members: recorded, signals, risk });
      if (reactQuotes) recordReact(dayRec, { nowMs, market, quotes: reactQuotes });
      saveDayFile(reviewDir, dayRec);
    } catch (err) {
      noteError('하루 기록 저장', err);
    }
    lastTick = { at: nowMs, why, symbols: want.size, quotes: quotes.size, buys, sells, ...(dayRec?.react?.th ? { reactThemes: Object.keys(dayRec.react.th).length } : {}), ...(signals.size ? { setupSymbols: [...signals.values()].reduce((n, m) => n + m.size, 0) } : {}), ...(risk.size ? { riskChecked: risk.size } : {}) };
  } catch (err) {
    noteError('모의매매 판단', err);
    lastTick = { at: nowMs, why, error: String(err.message).slice(0, 200) };
  } finally {
    ticking = false;
    saveStatus({ lastTick, session, live: liveStatus(), errors: recentErrors }).catch(() => {});
  }
}

// 사는 순간(entry.setup = orb) 신호: 켜진 orb 직원이 살펴볼 종목만 토스 1분봉을 받아 계산한다 (사는 시간 안, 범위가 끝난 뒤, 보유 안 한 종목).
// 반환 Map(신호 이름 → Map(종목 → 신호)). 같은 범위 길이를 쓰는 직원끼리는 한 번만 계산한다. orb 직원이 없으면 토스를 더 부르지 않는다.
async function setupSignals(list, universes, nowMs) {
  const out = new Map();
  const t = kst(nowMs);
  const openMin = session.startMin || 9 * 60;
  const want = new Map(); // 종목 → [setupOf]
  for (const m of list) {
    if (!m.active) continue;
    const so = setupOf(m.rules);
    if (so.setup !== 'orb' && so.setup !== 'vol' && so.setup !== 'vwap') continue;
    const ws = Math.max(openMin + (so.setup === 'orb' ? so.orMinutes : so.setup === 'vwap' ? VWAP_MIN_BARS * 5 : 15), minutesOf(m.rules.entry.windowStart));
    const we = minutesOf(m.rules.entry.windowEnd);
    if (t.minutes < ws || t.minutes > we) continue;
    if (!out.has(so.key)) out.set(so.key, new Map());
    const held = new Set((positions.get(m.id) || []).map((p) => p.symbol));
    for (const u of universes.get(m.id) || []) {
      if (held.has(u.symbol)) continue;
      const arr = want.get(u.symbol) || [];
      if (!arr.some((x) => x.key === so.key)) arr.push(so);
      want.set(u.symbol, arr);
    }
  }
  for (const [sym, sos] of want) {
    let bars;
    try {
      bars = await toss.minuteBars(sym, t.date, nowMs);
    } catch (err) {
      noteError(`1분봉 ${sym}`, err);
      continue;
    }
    for (const so of sos)
      out
        .get(so.key)
        .set(
          sym,
          so.setup === 'vol'
            ? volSignal({ bars, nowMs, openMin, surgeX: so.surgeX })
            : so.setup === 'vwap'
              ? vwapSignal({ bars, nowMs, openMin, maxAbovePct: so.vwapMaxPct })
              : orbSignal({ bars, nowMs, openMin, orMinutes: so.orMinutes, minVolumeX: so.minVolumeX }),
        );
  }
  return out;
}

// 수급 (filters.requireNetBuy 직원만): 그 직원이 살펴볼 종목의 오늘 잠정 외국인·기관 순매수를 토스에서 (종목마다 5분 기억).
// 그런 직원이 없으면 토스를 더 부르지 않는다. 못 받은 종목은 Map 에 없음 → 엔진이 '자료 없음'으로 안 산다.
const flowCache = new Map();
async function loadFlows(list, universes, date, nowMs) {
  const syms = new Set();
  for (const m of list) {
    if (!m.active || !m.rules.filters.requireNetBuy) continue;
    const held = new Set((positions.get(m.id) || []).map((p) => p.symbol));
    for (const u of universes.get(m.id) || []) if (!held.has(u.symbol)) syms.add(u.symbol);
  }
  const out = new Map();
  for (const s of syms) {
    let e = flowCache.get(s);
    if (!flowFresh(e, nowMs, date)) {
      try {
        e = { at: nowMs, date, v: await toss.investorToday(s, date) };
        flowCache.set(s, e);
      } catch (err) {
        // 2026-12-24: 토스가 이 종목 매매동향을 모르면(404 stock-not-found) 그날은 다시 묻지 않는다 (5분마다 같은 오류가 쌓이던 것).
        // 그 종목은 지금처럼 '오늘 수급 자료 없음'으로 수급 직원만 안 산다. 오류는 그날 종목당 1번만 남긴다.
        if (err?.status === 404) {
          flowCache.set(s, { at: nowMs, date, v: null, missing: true });
          noteError(`수급 ${s}`, new Error(`토스에 이 종목 투자자 매매동향이 없어요 (HTTP 404) — 오늘은 다시 묻지 않고, 수급 조건 직원은 이 종목을 안 사요`));
        } else noteError(`수급 ${s}`, err);
        continue;
      }
    }
    if (e.v) out.set(s, e.v);
  }
  for (const [k, e] of flowCache) if (!flowKeep(e, nowMs, date)) flowCache.delete(k);
  return out;
}

// 위험 점검 재료: 토스 종목 정보(거래정지·정리매매·상장 상태, 10분 기억)와 유의사항(투자경고·단기과열·VI 발동 중 등, 1분 기억).
// 다른 살 조건을 다 통과한 종목만 묻는다 (보통 5분에 몇 종목). 못 받으면 그 종목은 '종목 상태를 못 받음'으로 안 산다 (원본과 같이 막는 쪽).
// Firestore 읽기·쓰기는 늘지 않는다.
async function loadRisk(symbols, date, nowMs, into) {
  const fresh = (e, ttl) => e && nowMs - e.at < ttl;
  const needInfo = symbols.filter((s) => !fresh(riskCache.info.get(s), RISK_STATUS_TTL_MS));
  let infoErr = null;
  if (needInfo.length) {
    try {
      const got = await toss.stockInfo(needInfo);
      for (const s of needInfo) riskCache.info.set(s, { at: nowMs, v: got.get(s) || null });
    } catch (err) {
      infoErr = err;
      noteError('위험 점검 종목 정보', err);
    }
  }
  for (const s of symbols) {
    const info = riskCache.info.get(s);
    let w = riskCache.warn.get(s);
    let err = info ? null : infoErr || new Error('종목 정보 없음');
    if (!err && !fresh(w, RISK_WARN_TTL_MS)) {
      try {
        w = { at: nowMs, v: await toss.warnings(s) };
        riskCache.warn.set(s, w);
      } catch (e) {
        err = e;
        noteError(`위험 점검 유의사항 ${s}`, e);
      }
    }
    into.set(s, riskOfStatus(err ? { error: err.message } : { stock: info.v, warnings: w.v }, date));
  }
  // 오래된 기억은 지운다 (하루 동안 종목이 쌓이지 않게)
  for (const box of [riskCache.info, riskCache.warn]) for (const [k, e] of box) if (nowMs - e.at > RISK_STATUS_TTL_MS * 3) box.delete(k);
}

// 보유 종목만 1분마다 팔지 확인 (새로 사기는 5분 판단에서만). 12/16 손절 −2.5% 가 5분 간격 때문에 −4.2%·−3.3% 로 체결된 문제.
// 보유가 없으면 아무것도 안 부른다. 팔 때만 체결·보유·장부를 쓴다 (최고가는 메모리에만 두고 5분 판단 때 저장).
async function runExitCheck() {
  if (ticking || exiting) return;
  const nowMs = Date.now();
  const t = kst(nowMs);
  if (t.minutes % TICK_MINUTES === 0) return; // 이 분은 5분 판단이 한다
  if (session.date !== t.date || !session.open) return; // 오늘 장 운영은 5분 판단이 먼저 확인
  if (!inTickWindow(t.minutes, session)) return;
  const list = [...members.values()].filter((m) => m.rulesOk && (positions.get(m.id) || []).length);
  if (!list.length) return;
  exiting = true;
  try {
    const syms = new Set();
    for (const m of list) for (const p of positions.get(m.id)) syms.add(p.symbol);
    const quotes = await toss.prices([...syms]);
    const ctx = { ...marketContext(market, nowMs), check: `${EXIT_CHECK_MINUTES}m` };
    for (const m of list) {
      let ledger = ledgers.get(m.id) || newLedger(m.paperCash);
      let held = positions.get(m.id) || [];
      const d = decideExits({ rules: m.rules, positions: held, quotes, nowMs });
      for (const s of d.sells) {
        const pos = held.find((p) => p.symbol === s.symbol);
        const r = applySell(ledger, pos, s.price, nowMs, s.reason, ctx);
        ledger = r.ledger;
        held = held.filter((p) => p.symbol !== s.symbol);
        await recordPaperTrade({ ...r.trade, memberId: m.id, memberName: m.name, mode: 'paper', rulesVersion: m.rulesVersion || 1 });
        await removePosition(m.id, s.symbol);
        log(`[${m.name}] 모의 매도(1분 확인) ${pos.name} ${pos.qty}주 @${r.trade.price} 손익 ${r.trade.pnl}원 (${s.reason})`);
      }
      for (const p of held) {
        const q = quotes.get(p.symbol);
        if (q?.price) {
          p.lastPrice = q.price;
          p.peak = Math.max(p.peak || p.avgPrice, q.price);
        }
      }
      positions.set(m.id, held);
      if (d.sells.length) {
        ledger = { ...ledger, ...equityOf(ledger, held) };
        ledgers.set(m.id, ledger);
        await saveLedger(m.id, ledger);
      }
    }
  } catch (err) {
    noteError('1분 팔기 확인', err);
  } finally {
    exiting = false;
  }
}

function scheduleExitChecks() {
  const step = EXIT_CHECK_MINUTES * 60_000;
  const next = Math.ceil((Date.now() + 1000) / step) * step + 40_000; // 매분 40초 (5분 판단 20초와 안 겹치게)
  setTimeout(async () => {
    await runExitCheck();
    scheduleExitChecks();
  }, next - Date.now());
}

function scheduleTicks() {
  const step = TICK_MINUTES * 60_000;
  const next = Math.ceil((Date.now() + 1000) / step) * step + 20_000; // 5분 단위 + 20초 (현황판 갱신 뒤)
  setTimeout(async () => {
    await runTick();
    scheduleTicks();
  }, next - Date.now());
}

// ---------------------------------------------------------------- 명령

async function runLiveOrder(id, c) {
  if (!config.live.enabled) throw new Error('노트북 .env 의 TOSS_LIVE_ENABLED 가 false 라서 실제 주문을 막았어요.');
  if (!verify(c, id, config.live.secret)) throw new Error('서명이 맞지 않아요 (Vercel 과 노트북의 COMMAND_SIGNING_SECRET 이 같은지 확인).');
  if (Date.now() > c.expiresAt || Date.now() - c.createdAt > COMMAND_TTL_MS) throw new Error('명령이 만료됐어요 (5분). 다시 눌러 주세요.');
  const problems = checkLiveOrder(c);
  if (problems.length) throw new Error(problems.join(' '));

  let refPrice = c.orderType === 'LIMIT' ? c.price : null;
  if (!refPrice) refPrice = (await toss.prices([c.symbol])).get(c.symbol)?.price;
  if (!refPrice) throw new Error('현재가를 몰라서 금액 한도를 확인하지 못했어요.');
  const amount = refPrice * c.quantity;
  if (amount > config.live.maxOrderKrw) throw new Error(`주문 금액 약 ${amount.toLocaleString('ko-KR')}원이 한도 ${config.live.maxOrderKrw.toLocaleString('ko-KR')}원을 넘어요 (노트북 .env TOSS_LIVE_MAX_ORDER_KRW).`);

  const placed = await toss.placeOrder({ clientOrderId: id.slice(0, 36), symbol: c.symbol, side: c.side, orderType: c.orderType, quantity: c.quantity, price: c.price });
  const orderId = placed?.orderId;
  log(`[실제 주문] ${c.side} ${c.symbol} ${c.quantity}주 ${c.orderType}${c.price ? ` @${c.price}` : ''} → 주문번호 ${orderId}`);
  let order = null;
  for (let i = 0; i < 6 && orderId; i += 1) {
    await new Promise((r) => setTimeout(r, 4000));
    try {
      order = await toss.getOrder(orderId);
      if (['FILLED', 'CANCELED', 'REJECTED'].includes(order?.status)) break;
    } catch (err) {
      noteError('주문 확인', err);
    }
  }
  const ex = order?.execution || {};
  const filledQty = Number(ex.filledQuantity || 0);
  if (filledQty > 0) {
    await addTrade({
      mode: 'live',
      side: c.side,
      symbol: c.symbol,
      name: c.name || c.symbol,
      qty: filledQty,
      price: Number(ex.averageFilledPrice || 0),
      amount: Number(ex.filledAmount || 0),
      fee: Number(ex.commission || 0),
      tax: Number(ex.tax || 0),
      orderId,
      commandId: id,
      at: Date.now(),
    });
  }
  refreshAccount().catch((err) => noteError('계좌 새로고침', err));
  return {
    orderId,
    status: order?.status || 'PENDING',
    filledQuantity: filledQty,
    averageFilledPrice: ex.averageFilledPrice ?? null,
    message: order?.status === 'FILLED' ? '체결됐어요.' : order?.status ? `주문 상태: ${order.status}` : '주문을 넣었어요. 체결은 계좌에서 확인하세요.',
  };
}

async function runCancel(id, c) {
  if (!config.live.enabled) throw new Error('실제 주문이 꺼져 있어요 (TOSS_LIVE_ENABLED=false).');
  if (!verify(c, id, config.live.secret)) throw new Error('서명이 맞지 않아요.');
  if (Date.now() > c.expiresAt) throw new Error('명령이 만료됐어요.');
  const r = await toss.cancelOrder(c.orderId);
  refreshAccount().catch(() => {});
  return { orderId: r?.orderId || c.orderId, message: '취소를 요청했어요.' };
}

async function refreshAccount() {
  const [holdings, power, open] = await Promise.all([
    toss.holdings(),
    toss.buyingPower().catch((err) => ({ error: err.message })),
    toss.openOrders().catch(() => null),
  ]);
  const items = (holdings?.items || []).map((h) => ({
    symbol: h.symbol,
    name: h.name,
    quantity: Number(h.quantity),
    averagePurchasePrice: Number(h.averagePurchasePrice),
    lastPrice: Number(h.lastPrice),
    marketValue: Number(h.marketValue),
    profitLoss: Number(h.profitLoss),
    marketCountry: h.marketCountry,
  }));
  const data = {
    holdings: items,
    totals: { purchase: Number(holdings?.totalPurchaseAmount || 0), marketValue: Number(holdings?.marketValue || 0), profitLoss: Number(holdings?.profitLoss || 0) },
    cashBuyingPower: power?.cashBuyingPower != null ? Number(power.cashBuyingPower) : null,
    openOrders: Array.isArray(open) ? open.slice(0, 20) : Array.isArray(open?.orders) ? open.orders.slice(0, 20) : null,
    error: power?.error || null,
  };
  await saveAccount(data);
  return { message: `계좌를 새로 읽었어요 (보유 ${items.length}종목).` };
}

async function resetPaper(c) {
  const m = members.get(c.memberId);
  if (!m) throw new Error('직원을 찾지 못했어요.');
  for (const p of positions.get(m.id) || []) await removePosition(m.id, p.symbol);
  positions.set(m.id, []);
  const ledger = { ...newLedger(m.paperCash), resetAt: Date.now() };
  ledgers.set(m.id, ledger);
  await saveLedger(m.id, { ...ledger, ...equityOf(ledger, []) });
  return { message: `${m.name} 모의 장부를 ${m.paperCash.toLocaleString('ko-KR')}원으로 새로 시작했어요.` };
}

async function handleCommand(id) {
  commandsBusy += 1;
  try {
    await handleCommandInner(id);
  } finally {
    commandsBusy -= 1;
  }
}

async function handleCommandInner(id) {
  let c;
  try {
    c = await claimCommand(id);
  } catch (err) {
    return noteError('명령 가져오기', err);
  }
  if (!c) return;
  try {
    let result;
    if (c.type === 'live_order') result = await runLiveOrder(id, c);
    else if (c.type === 'cancel_order') result = await runCancel(id, c);
    else if (c.type === 'refresh_account') result = await refreshAccount();
    else if (c.type === 'reset_paper') result = await resetPaper(c);
    else if (c.type === 'tick_now') {
      await runTick('button');
      result = { message: lastTick?.error ? `판단 실패: ${lastTick.error}` : lastTick?.note || `판단 끝 (매수 ${lastTick?.buys ?? 0} · 매도 ${lastTick?.sells ?? 0})` };
    } else throw new Error(`모르는 명령: ${c.type}`);
    await finishCommand(id, { status: 'done', result });
  } catch (err) {
    log(`[명령 ${c.type}] 실패:`, err.message);
    await finishCommand(id, { status: 'failed', error: String(err.message).slice(0, 400) }).catch(() => {});
  }
}

// ---------------------------------------------------------------- 리스너 (직원·시장 현황판·명령)
// 12/29: 리스너가 오류로 끝나면 다시 붙이는 코드가 없었고, 오류 없이 조용히 멈출 수도 있다 → 하루 거래 0.
// 오류 → 1·2·4…15분 뒤 다시 붙임. 장중 현황판이 25분 넘게 오래되면 Firestore 연결을 다시 (20분에 한 번까지).

function onMembersList(list) {
  members.clear();
  for (const m of list) {
    const v = validateRules(m.rules);
    if (!v.ok) log(`[${m.name}] 규칙표 검사 실패 → 실행 안 함: ${v.problems.join(' ')}`);
    members.set(m.id, { ...m, rules: v.rules, rulesOk: v.ok, paperCash: Number(m.paperCash) || 10_000_000 });
  }
  log(`직원 ${list.length}명 (자동 모의매매 켜짐 ${list.filter((m) => m.active).length}명)`);
}

function onMarketDoc(k, d) {
  const prevAt = market[k]?.at;
  market[k] = d;
  listen.failures.market = 0;
  if (k === 'brief' && d) addBriefToBook(d);
  // 새 뉴스 속보 신호 → 뉴스 직원만 바로 판단 (5분 판단과 겹치면 runTick 이 알아서 건너뜀)
  if (k === 'news' && d?.at && d.at !== prevAt) {
    const ids = [...members.values()].filter((m) => m.rulesOk && m.active && m.rules.universe.source === 'news_flash').map((m) => m.id);
    if (ids.length) runTick('news', ids).catch((e) => noteError('뉴스 즉시 판단', e));
  }
}

const LISTENERS = {
  members: { label: '직원 리스너', start: (onErr) => onMembers(onMembersList, onErr) },
  market: { label: '시장 현황판 리스너', start: (onErr) => onMarket(onMarketDoc, onErr) },
  // 명령은 claimCommand 트랜잭션(pending → running)이라 다시 붙여서 같은 명령이 또 와도 두 번 실행되지 않는다
  commands: { label: '명령 리스너', start: (onErr) => onPendingCommands((id) => handleCommand(id), onErr) },
};

function subscribe(name) {
  const L = LISTENERS[name];
  clearTimeout(listen.retry[name]);
  try {
    listen.unsub[name]?.();
  } catch {
    /* 이미 끝난 리스너 */
  }
  let failed = false;
  listen.unsub[name] = L.start((err) => {
    if (failed) return; // 시장 현황판은 문서 3개라 오류가 여러 번 올 수 있음 → 한 번만 다시 붙임
    failed = true;
    listen.failures[name] = (listen.failures[name] || 0) + 1;
    const wait = resubscribeDelayMs(listen.failures[name]);
    noteError(L.label, `${err?.message || err} → ${Math.round(wait / 60000)}분 뒤 다시 붙임`);
    listen.retry[name] = setTimeout(() => subscribe(name), wait);
  });
}

async function watchMarket(nowMs, s) {
  const w = marketWatch({ stockAt: market.stock?.at, nowMs, open: s.open, lastReconnectAt: listen.lastReconnectAt });
  if (!w.reconnect || commandsBusy) return;
  const beforeAt = market.stock?.at || null;
  listen.lastReconnectAt = nowMs;
  listen.reconnects += 1;
  log(`[리스너] 현황판 자료가 ${w.ageMin ?? '?'}분 전 것 → Firestore 연결 다시`);
  try {
    await resetNetwork();
  } catch (err) {
    noteError('연결 다시', err);
  }
  for (const name of Object.keys(LISTENERS)) subscribe(name);
  for (let i = 0; i < 40 && (market.stock?.at || null) === beforeAt; i += 1) await new Promise((r) => setTimeout(r, 250)); // 최대 10초 기다림
  const out = reconnectOutcome({ beforeAt, afterAt: market.stock?.at || null, nowMs: Date.now() });
  listen.lastOutcome = { at: Date.now(), ...out };
  noteError('시장 현황판 리스너', out.message); // 상태 문서 errors → 디지스트 4장
}

const listenStatus = () => ({
  stockAt: market.stock?.at || null,
  briefAt: market.brief?.at || null,
  newsAt: market.news?.at || null,
  reconnects: listen.reconnects,
  lastReconnectAt: listen.lastReconnectAt || null,
  lastOutcome: listen.lastOutcome,
});

// ---------------------------------------------------------------- 시작

async function check() {
  const today = kst().date;
  log('토스 연결 확인…');
  const s = await toss.today(today);
  log('장 운영:', JSON.stringify(s));
  const q = await toss.prices(['005930']);
  log('삼성전자 현재가:', JSON.stringify(q.get('005930') || null));
  try {
    const h = await toss.holdings();
    log(`계좌 보유 ${h?.items?.length ?? 0}종목 (읽기만)`);
  } catch (err) {
    log('계좌 읽기 실패 (모의매매에는 필요 없어요):', err.message);
  }
  log(`실제 주문: ${config.live.enabled ? `켜짐 (1번 최대 ${config.live.maxOrderKrw.toLocaleString('ko-KR')}원)` : '꺼짐'}`);
}

async function main() {
  const problems = checkConfig();
  if (problems.length) {
    console.error('설정 문제:', problems.join(' '));
    console.error('stocktrade/worker/.env.example 을 .env 로 복사하고 값을 채우세요.');
    process.exit(1);
  }
  if (process.argv.includes('--check')) {
    await check().catch((err) => console.error('확인 실패:', err.message));
    process.exit(0);
  }
  initDb();
  ({ ledgers, positions } = await loadState());
  await backfillOnce().catch((err) => noteError('예전 원자료 옮기기', err));
  await initThemeBook().catch((err) => noteError('테마 사전', err));

  subscribe('members');
  subscribe('market');
  subscribe('commands');

  await saveStatus({ startedAt: Date.now(), live: liveStatus(), errors: [] });
  setInterval(() => saveStatus({ live: liveStatus(), lastTick, session, errors: recentErrors, listen: listenStatus(), dailybt: dailyJob.status() }).catch((e) => log('신호 실패:', e.message)), config.heartbeatMs);
  // 하루봉 과거 시험 자동 실행 (장 운영일 16:30 뒤 하루 한 번, 노트북 파일만 · 주문 없음, ./dailyjob.js)
  dailyJob = startDailyJob({ config, log, noteError, isOpenToday: () => (session.date === kst().date ? session.open : null) });
  scheduleTicks();
  scheduleExitChecks();
  log(`주식 매매 프로그램 시작. 실제 주문 ${config.live.enabled ? '켜짐' : '꺼짐'}.`);
}

process.on('unhandledRejection', (err) => noteError('처리 안 된 오류', err));
main();

