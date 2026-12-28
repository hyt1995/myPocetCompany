// 시장 현황판 수집기 (노트북, pm2 이름 mpc-market). 매매 프로그램과 따로 돈다.
//
// - 코인: 매시 5분. 주식: 평일 08:30, 09:10~15:10 매시, 16:00 (한국 시간) 전체 갱신.
// - 주식 장중 빠른 갱신 (조사 설정 stock.intradayEveryMin, 기본 10분, AI 안 씀): 그 사이 09:20~15:20 에 토스 순위·후보·뉴스만 다시.
//   공시·KRX 는 마지막 전체 갱신 것을 그대로 쓴다. 휴장일이면 건너뜀.
// - 사이트 [지금 갱신] 버튼은 mpc_mw_status/request 문서를 바꾸고, 여기서 리스너로 받는다 (폴링 없음).
// - 조사 설정(mpc_mw_settings/current)도 리스너로 받는다. 없거나 잘못되면 기본 설정.
// - 연결 신호는 5분마다 mpc_mw_status/collector 에.
// 실행: npm start (계속), npm run once (한 번만 모으고 끝, 점검용)

import { DEFAULT_SETTINGS, cleanSettings } from '../../protocol.mjs';
import { markFirstSeen, nextRunAt, nextStockRun } from '../../compute.mjs';
import { collectCoin } from './coins.js';
import { checkConfig, config, keyStatus } from './config.js';
import { collectNews, newsMode } from './news.js';
import { FlashNews } from './flash.js';
import { FLASH_KEYWORDS, inFlashHours } from '../../newsflash.mjs';
import { collectStock } from './stocks.js';
import { initDb, onRefreshRequest, onSettings, saveLatest, saveSnapshot, saveStatus } from './store.js';
import { waitUntil } from './wallclock.js';

const once = process.argv.includes('--once');
const log = (...a) => console.log(new Date().toISOString(), ...a);

let settings = DEFAULT_SETTINGS;
let settingsVersion = 0;
const running = { coin: false, stock: false };
const timers = {};
const lastRuns = {};
const startedAt = Date.now();
const handled = { coin: startedAt, stock: startedAt };
// 뉴스 속보 (newsflash.mjs): 장중 몇 분마다 속보형 검색어 → 종목별 호재/악재 신호 → mpc_mw_latest/news
const flash = new FlashNews({ save: (kind, data) => saveLatest(kind, data), log: (...a) => log(...a) });
let flashRunning = false;
let lastFlash = null;
let lastFullStock = null; // 마지막 전체 갱신 결과 (빠른 갱신이 공시·KRX·휴장일 정보를 빌려 씀)
let firstSeen = null; // 후보가 오늘 처음 후보가 된 시각
const SUBJECT_REFRESH_MS = 30 * 60_000; // 같은 후보 뉴스는 30분 안에 다시 검색하지 않음
const kstDate = (ms) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

function newsPlan(kind, data, mode) {
  const s = settings[kind];
  const subjects = [];
  if (kind === 'coin') {
    for (const c of (data.candidates || []).slice(0, s.moverNews)) subjects.push({ query: `${c.base} 코인`, about: c.symbol });
    for (const c of (data.movers?.losers || []).slice(0, 2)) {
      if (c.changePct != null && c.changePct < -5) subjects.push({ query: `${c.base} 코인 급락`, about: c.symbol });
    }
  } else {
    const pool = data.candidates?.length ? data.candidates : (data.rankings?.gainers || []).map((g) => ({ ...g }));
    for (const c of pool.slice(0, s.moverNews)) if (c.name) subjects.push({ query: c.name, about: c.symbol });
  }
  return {
    keywords: s.newsKeywords,
    subjects,
    perQuery: settings.news.perQuery,
    bodyFetch: Math.ceil(settings.news.bodyFetch / 2),
    refreshMs: kind === 'stock' ? SUBJECT_REFRESH_MS : 0,
    includeKeywords: mode !== 'fast',
  };
}

async function run(kind, why, mode = 'full') {
  if (running[kind]) return;
  const fast = kind === 'stock' && mode === 'fast';
  // 빠른 갱신: 오늘 전체 갱신이 휴장일이라고 했으면 아무것도 안 함 (토스 호출·DB 쓰기 없음)
  if (fast && lastFullStock?.calendar?.open === false && lastFullStock.calendar.date === kstDate(Date.now())) return;
  running[kind] = true;
  const t0 = Date.now();
  try {
    log(`[${kind}] 수집 시작 (${why}${fast ? ', 빠른 갱신' : ''})`);
    const data = kind === 'coin' ? await collectCoin(settings) : await collectStock(settings, { fast, carry: lastFullStock });
    if (fast && !data.rankings) {
      // 빠른 갱신이 순위를 못 받으면 이전 자료를 덮어쓰지 않는다 (빈 후보·모르는 분위기로 매매 직원이 헷갈리지 않게)
      throw new Error(`빠른 갱신 실패, 이전 자료 유지: ${data.errors.map((e) => e.message).join(' / ').slice(0, 240)}`);
    }
    if (fast && data.calendar?.open === false) {
      lastFullStock = { ...(lastFullStock || {}), calendar: data.calendar };
      log('[stock] 휴장일 — 빠른 갱신 건너뜀');
      return;
    }
    if (kind === 'stock') {
      const m = markFirstSeen(firstSeen, data.candidates, Date.now(), data.calendar?.open !== false);
      firstSeen = m.book;
      data.candidates = m.candidates;
    }
    const skipNews = kind === 'stock' && data.calendar && data.calendar.open === false && why === 'schedule';
    data.news = skipNews ? { mode: newsMode(), queries: [], items: [], skipped: '휴장일' } : await collectNews(kind, newsPlan(kind, data, mode), data.errors);
    if (kind === 'stock' && !fast && data.rankings) lastFullStock = { calendar: data.calendar, dart: data.dart, krx: data.krx, keys: data.keys, notes: data.notes, fullAt: data.fullAt };
    data.settingsVersion = settingsVersion;
    data.tookMs = Date.now() - t0;
    if (kind === 'stock') {
      const r = data.rankings || {};
      flash.addNames([...(data.candidates || []), ...(r.amount || []), ...(r.gainers || [])].map((x) => [x.symbol, x.name]));
    }
    await saveLatest(kind, data);
    await saveSnapshot(kind, data);
    lastRuns[kind] = { at: Date.now(), ok: !data.errors.length, errors: data.errors.slice(0, 8), tookMs: data.tookMs, why, mode: fast ? 'fast' : 'full' };
    const newsBody = data.news.bodyStats ? { [kind]: data.news.bodyStats } : undefined;
    await saveStatus({ lastRuns, keys: keyStatus(), newsMode: newsMode(), stockKeys: kind === 'stock' && !fast ? data.keys : undefined, newsBody });
    const b = data.news.bodyStats;
    log(
      `[${kind}] 저장 (점수 ${data.mood?.score ?? '-'}, 뉴스 ${data.news.items.length}건·검색 ${data.news.searched ?? '-'}번, 본문 오늘 ${b ? `${b.ok}/${b.tried}` : '-'}, 오류 ${data.errors.length}건, ${data.tookMs}ms)`,
    );
  } catch (err) {
    lastRuns[kind] = { at: Date.now(), ok: false, errors: [{ where: 'run', message: String(err.message).slice(0, 300) }], why, mode: fast ? 'fast' : 'full' };
    log(`[${kind}] 실패:`, err.message);
    await saveStatus({ lastRuns }).catch(() => {});
  } finally {
    running[kind] = false;
  }
}

// 뉴스 속보: 1분마다 시각만 보고, 간격이 된 분에만 검색 (휴장일·장 밖은 안 함). 무료 프록시면 10분·검색어 6개로 줄인다.
async function flashTick() {
  const every = settings.stock.flashEveryMin ?? 3;
  if (!every || flashRunning) return;
  const nowMs = Date.now();
  const k = new Date(nowMs + 9 * 3600_000);
  const minutes = k.getUTCHours() * 60 + k.getUTCMinutes();
  const day = k.getUTCDay();
  if (day === 0 || day === 6 || !inFlashHours(minutes)) return;
  const cal = lastFullStock?.calendar;
  if (cal?.open === false && cal.date === kstDate(nowMs)) return;
  const proxy = newsMode() === 'kskill-proxy';
  const step = proxy ? Math.max(every, 10) : every;
  if (minutes % step !== 0) return;
  flashRunning = true;
  try {
    const r = await flash.cycle(proxy ? FLASH_KEYWORDS.slice(0, 6) : FLASH_KEYWORDS);
    lastFlash = { at: nowMs, ok: !r.errors.length, fresh: r.fresh, matched: r.matched, names: r.names, changed: r.changed, errors: r.errors, every: step, proxy };
    if (r.fresh || r.errors.length) log(`[속보] 새 기사 ${r.fresh} · 종목 찾음 ${r.matched}${r.changed ? ' · 신호 갱신' : ''}${r.errors.length ? ` · 오류 ${r.errors.length}` : ''}`);
    await saveStatus({ flash: lastFlash });
  } catch (err) {
    lastFlash = { at: nowMs, ok: false, errors: [String(err.message).slice(0, 200)] };
    log('[속보] 실패:', err.message);
    await saveStatus({ flash: lastFlash }).catch(() => {});
  } finally {
    flashRunning = false;
  }
}

function schedule(kind) {
  timers[kind]?.cancel();
  const next = kind === 'stock' ? nextStockRun(Date.now(), settings.stock.intradayEveryMin) : { at: nextRunAt(kind), mode: 'full' };
  // 긴 setTimeout 대신 1분씩 벽시계 확인 (노트북이 잠들었다 깨도 지난 예약이 1분 안에 돈다, wallclock.js)
  timers[kind] = waitUntil(Math.max(Date.now() + 1000, next.at), async () => {
    await run(kind, 'schedule', next.mode);
    schedule(kind);
  });
  saveStatus({ nextRuns: { [kind]: next.at } }).catch(() => {});
}

async function main() {
  const problems = checkConfig();
  if (problems.length) {
    console.error('설정 문제:', problems.join(' '));
    console.error('marketwatch/collector/.env.example 을 .env 로 복사하고 값을 채우세요.');
    process.exit(1);
  }
  initDb();

  if (once) {
    await run('coin', 'once');
    await run('stock', 'once');
    log('한 번 모으기 끝.');
    process.exit(0);
  }

  onSettings(
    (doc) => {
      const { settings: s } = cleanSettings(doc?.settings || {});
      settings = s || DEFAULT_SETTINGS;
      settingsVersion = doc?.version || 0;
      log(`조사 설정 v${settingsVersion} 적용 (장중 빠른 갱신 ${settings.stock.intradayEveryMin ? `${settings.stock.intradayEveryMin}분` : '끔'})`);
      if (timers.stock && !running.stock) schedule('stock'); // 간격이 바뀌었을 수 있으니 다음 시각 다시
    },
    (err) => log('설정 리스너 오류:', err.message),
  );

  onRefreshRequest(
    (req) => {
      for (const kind of ['coin', 'stock']) {
        const ts = Number(req?.[kind] || 0);
        if (ts > handled[kind]) {
          handled[kind] = ts;
          run(kind, 'button');
        }
      }
    },
    (err) => log('갱신 요청 리스너 오류:', err.message),
  );

  await saveStatus({ startedAt, keys: keyStatus(), newsMode: newsMode() });
  setInterval(() => saveStatus({ keys: keyStatus(), newsMode: newsMode() }).catch((e) => log('신호 실패:', e.message)), config.heartbeatMs);

  schedule('coin');
  schedule('stock');
  setInterval(() => flashTick().catch((e) => log('[속보] 오류:', e.message)), 60_000);
  // 켜자마자 한 번 모아서 화면이 비어 있지 않게
  run('coin', 'start');
  setTimeout(() => run('stock', 'start'), 20_000);
  log('시장 현황판 수집기 시작.');
}

process.on('unhandledRejection', (err) => log('처리 안 된 오류:', err?.message || err));
main();
