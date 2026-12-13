// 시장 현황판 수집기 (노트북, pm2 이름 mpc-market). 매매 프로그램(mpc-worker)과 따로 돈다.
//
// - 코인: 매시 5분. 주식: 평일 08:30, 09:10~15:10 매시, 16:00 (한국 시간).
// - 사이트 [지금 갱신] 버튼은 mpc_mw_status/request 문서를 바꾸고, 여기서 리스너로 받는다 (폴링 없음).
// - 조사 설정(mpc_mw_settings/current)도 리스너로 받는다. 없거나 잘못되면 기본 설정.
// - 연결 신호는 5분마다 mpc_mw_status/collector 에.
// 실행: npm start (계속), npm run once (한 번만 모으고 끝, 점검용)

import { DEFAULT_SETTINGS, cleanSettings } from '../../protocol.mjs';
import { nextRunAt } from '../../compute.mjs';
import { collectCoin } from './coins.js';
import { checkConfig, config, keyStatus } from './config.js';
import { collectNews, newsMode } from './news.js';
import { collectStock } from './stocks.js';
import { initDb, onRefreshRequest, onSettings, saveLatest, saveSnapshot, saveStatus } from './store.js';

const once = process.argv.includes('--once');
const log = (...a) => console.log(new Date().toISOString(), ...a);

let settings = DEFAULT_SETTINGS;
let settingsVersion = 0;
const running = { coin: false, stock: false };
const timers = {};
const lastRuns = {};
const startedAt = Date.now();
const handled = { coin: startedAt, stock: startedAt };

function newsPlan(kind, data) {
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
  return { keywords: s.newsKeywords, subjects, perQuery: settings.news.perQuery, bodyFetch: Math.ceil(settings.news.bodyFetch / 2) };
}

async function run(kind, why) {
  if (running[kind]) return;
  running[kind] = true;
  const t0 = Date.now();
  try {
    log(`[${kind}] 수집 시작 (${why})`);
    const data = kind === 'coin' ? await collectCoin(settings) : await collectStock(settings);
    const skipNews = kind === 'stock' && data.calendar && data.calendar.open === false && why === 'schedule';
    data.news = skipNews ? { mode: newsMode(), queries: [], items: [], skipped: '휴장일' } : await collectNews(newsPlan(kind, data), data.errors);
    data.settingsVersion = settingsVersion;
    data.tookMs = Date.now() - t0;
    await saveLatest(kind, data);
    await saveSnapshot(kind, data);
    lastRuns[kind] = { at: Date.now(), ok: !data.errors.length, errors: data.errors.slice(0, 8), tookMs: data.tookMs, why };
    await saveStatus({ lastRuns, keys: keyStatus(), newsMode: newsMode(), stockKeys: kind === 'stock' ? data.keys : undefined });
    log(`[${kind}] 저장 (점수 ${data.mood?.score ?? '-'}, 뉴스 ${data.news.items.length}건, 오류 ${data.errors.length}건, ${data.tookMs}ms)`);
  } catch (err) {
    lastRuns[kind] = { at: Date.now(), ok: false, errors: [{ where: 'run', message: String(err.message).slice(0, 300) }], why };
    log(`[${kind}] 실패:`, err.message);
    await saveStatus({ lastRuns }).catch(() => {});
  } finally {
    running[kind] = false;
  }
}

function schedule(kind) {
  clearTimeout(timers[kind]);
  const at = nextRunAt(kind);
  timers[kind] = setTimeout(async () => {
    await run(kind, 'schedule');
    schedule(kind);
  }, Math.max(1000, at - Date.now()));
  saveStatus({ nextRuns: { [kind]: at } }).catch(() => {});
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
      log(`조사 설정 v${settingsVersion} 적용`);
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
  // 켜자마자 한 번 모아서 화면이 비어 있지 않게
  run('coin', 'start');
  setTimeout(() => run('stock', 'start'), 20_000);
  log('시장 현황판 수집기 시작.');
}

process.on('unhandledRejection', (err) => log('처리 안 된 오류:', err?.message || err));
main();
