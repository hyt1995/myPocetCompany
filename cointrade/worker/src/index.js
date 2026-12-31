// 코인 매매 프로그램 (노트북, pm2 이름 mpc-coin). 사이트 /coins 는 전략만 고치고, 나머지는 전부 여기서 한다.
//
//   전략      Firestore mpc_coin_members 를 리스너로 → data/members.json. 기본 직원이 없으면 만들어 넣는다.
//             바뀌면 바로: 그 전략만 과거 시험 → 통과하면 모의매매 시작 (과거 자료가 없는 뉴스·급증은 바로 시작)
//   1분마다 보유 중 손절·익절 확인 (watch.js, 닿으면 모의 계산 한 번 더) · 매일 05:20 전체 과거 시험 · 05:50 급증 전략 과거 시험(5분봉 받기는 계산 줄 밖에서, 계산만 줄 안에서) · 15분마다 모의매매 계산 · 매시간 :08 오른 코인 분석 · 5분마다 급증 코인 찾기 · 3분마다 외국 뉴스(새 기사가 있으면 11분 뒤 모의 계산) (모두 자식 프로세스: 오래 걸려도 주문이 안 밀림)
//   실제 주문  사장님 버튼 → 서명된 명령 → upbit/ (기본 꺼짐)
// AI 를 쓰지 않는다.

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { reviveList, staleMembers } from '../../paper.mjs';
import { activeBlocks } from '../../notices.mjs';
import { REVIVE, missingMembers, presetUpgrades } from '../../presets.mjs';
import { COLLECTIONS, strategyView } from '../../protocol.mjs';
import { config, configProblems } from './config.js';
import { readJson, writeJson } from './data.js';
import { log } from './log.js';
import { checkMembers, loadMembers, saveMembers } from './members.js';
import { migrate } from './migrate.js';
import { moneyPath } from './money-data.js';
import { moversPath } from './movers-cli.js';
import { newsPath } from './news-cli.js';
import { DATA_DIR, REPO_DIR, WORKER_DIR, files } from './paths.js';
import { FULL_BACKTEST_AT, MOVERS_MINUTE, NEWS_EVERY_MS, PAPER_MINUTES, SURGE_BT_AT, SURGE_EVERY_MS, fullDue, msUntilKst, msUntilMinute, msUntilStep, surgeFetchDue, waitUntil } from './schedule.js';
import { createMembers, initDb, mergeDoc, onMembers, putDoc, retireMember, reviveMember, upgradeMember } from './store.js';
import { surgeBtPaths } from './surge-backtest-cli.js';
import { surgePath } from './surge-cli.js';
import { runWatch } from './watch.js';
import { surgeCalcDue } from '../../surgebt.mjs';
import { WATCH_EVERY_MS } from '../../watch.mjs';
import { startOrders } from './upbit/index.js';

const problems = configProblems();
if (problems.length) {
  console.error('설정 문제:', problems.join(' '), 'cointrade/worker/.env.example 을 보고 .env 를 만드세요.');
  process.exit(1);
}

const F = files(DATA_DIR);
let runs = { ...readJson(F.runs, {}), code: config.code };
let badMembers = {};
let lastPublished = '';

// 자식 프로세스로 한 번 실행. 키는 넘기지 않는다 (공개 자료만 쓰는 일).
function run(kind, cli, args, timeoutMin, why) {
  const at = Date.now();
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TZ: process.env.TZ || '' };
  return new Promise((done) => {
    execFile(process.execPath, [resolve(WORKER_DIR, 'src', cli), ...args], { cwd: WORKER_DIR, env, timeout: timeoutMin * 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const last = (t) => String(t || '').trim().split('\n').at(-1).slice(0, 300);
      const message = err ? (err.killed ? `${timeoutMin}분 넘게 걸려 멈춤` : last(stderr) || err.message) : last(stdout);
      const r = { at, ok: !err, ms: Date.now() - at, trigger: why, message };
      const before = runs[kind];
      runs = { ...runs, [kind]: r };
      writeJson(F.runs, runs);
      if (!['news', 'surge'].includes(kind) || before?.ok !== r.ok) log(`${kind} ${r.ok ? '끝' : '실패'} (${why}, ${Math.round(r.ms / 1000)}초): ${message}`);
      done(r);
    });
  });
}

// 결과를 사이트로. 내용이 바뀌었을 때만 1번 쓴다.
async function publish() {
  const news = readJson(newsPath(DATA_DIR), {});
  const m = readJson(moneyPath(DATA_DIR), null);
  const view = strategyView({ backtest: readJson(F.backtest, null), paper: readJson(F.paper, null), bad: badMembers, runs, feeds: news.feeds, news: news.signals, read: news.read, blocks: activeBlocks(news.blocks, Date.now()), surges: readJson(surgePath(DATA_DIR), {}).signals, money: m && { etf: m.etf?.rows?.at(-1), stable: m.stable?.rows?.at(-1) } });
  const key = JSON.stringify(view);
  if (key === lastPublished) return;
  await putDoc(COLLECTIONS.status, 'strategies', view);
  lastPublished = key;
}

let tail = Promise.resolve(); // 계산은 한 번에 하나씩
const enqueue = (name, fn) => {
  tail = tail.then(fn).then(publish).catch((e) => log(`${name} 오류: ${e.message}`));
  return tail;
};
// 내보낼 직원 (모의 결과 retire, 들고 있는 것이 없을 때) → Firestore 에 한 번만 끈다. 한 기록은 data/retired.json
const retiredPath = resolve(DATA_DIR, 'retired.json');
async function retireDue() {
  const done = readJson(retiredPath, {});
  const list = (readJson(F.paper, null)?.retire || []).filter((r) => !done[r.id]);
  for (const r of list) {
    try {
      const did = await retireMember(r);
      done[r.id] = { at: Date.now(), did, why: r.why };
      writeJson(retiredPath, done);
      if (did) log(`직원 내보냄: ${r.name || r.id} — ${r.why}`);
    } catch (e) { log(`직원 내보내기 오류 (${r.id}): ${e.message}`); }
  }
}
const paper = async (why) => { const r = await run('paper', 'paper-cli.js', [], 10, why); if (r.ok) await retireDue(); return r; };
async function backtest(why) { // 했으면 true
  if (fullDue({ fullAt: readJson(F.backtest, null)?.full_at || 0, lastFailAt: runs.backtest?.ok === false ? runs.backtest.at : 0, now: Date.now() })) await run('backtest', 'backtest-cli.js', [], 40, why);
  else if (staleMembers(loadMembers(DATA_DIR), readJson(F.backtest, null)).length) await run('backtest', 'backtest-cli.js', ['--stale'], 40, why);
  else return false;
  return true;
}
// 급증 전략 과거 시험: 받아 둔 5분봉으로 계산만 (줄 안에서). 5분봉을 받는 중이면 끝난 뒤에 한다
let surgeFetching = false;
async function surgeCalc(why) {
  const meta = readJson(surgeBtPaths(DATA_DIR).meta, null);
  const failAt = runs.surgebt?.ok === false ? runs.surgebt.at : 0;
  if (failAt && Date.now() - failAt < 6 * 3600e3 && (meta?.at || 0) <= failAt) return false; // 실패했으면 새 봉이 오거나 6시간 뒤
  if (surgeFetching || !surgeCalcDue(readJson(F.backtest, null), meta, loadMembers(DATA_DIR))) return false;
  await run('surgebt', 'surge-backtest-cli.js', ['--calc'], 20, why);
  return true;
}
// 5분봉 받기 (처음 한 번 30분쯤): 계산 줄 밖에서 → 끝나면 계산을 줄에 넣는다
async function surgeBacktest(why) {
  if (surgeFetching) return;
  const meta = readJson(surgeBtPaths(DATA_DIR).meta, null);
  const failAt = runs.surgebt_fetch?.ok === false ? runs.surgebt_fetch.at : 0;
  if (surgeFetchDue({ at: meta?.at || 0, complete: meta?.complete, lastFailAt: failAt, now: Date.now() })) {
    surgeFetching = true;
    try { await run('surgebt_fetch', 'surge-backtest-cli.js', ['--fetch'], 120, why); } finally { surgeFetching = false; }
  }
  enqueue(why, () => surgeCalc(why));
}
// 모의매매를 먼저 한 번 (들고 있는 것·뉴스·급증), 과거 시험을 했으면 통과한 것을 시작하려고 한 번 더
const both = (why) => enqueue(why, async () => { await paper(why); await publish(); if (await backtest(why)) await paper(why); await surgeCalc(why); });
let paperQueued = false; // 과거 시험이 오래 걸려도 계산이 쌓이지 않게
const paperOnly = (why) => {
  if (paperQueued) return;
  paperQueued = true;
  enqueue(why, () => { paperQueued = false; return paper(why); });
};

// 1분씩 벽시계 확인 (노트북이 잠들었다 깨도 지난 예약이 1분 안에 돈다, schedule.js waitUntil)
const every = (ms, fn) => { const arm = () => waitUntil(Date.now() + ms() + 5000, () => { fn(); arm(); }); arm(); };

let seeding = false;
let timer = null;
let lastMembers = JSON.stringify(readJson(F.members, null));
async function membersChanged(list) {
  const add = missingMembers(list.map((m) => m.id));
  if (add.length && !seeding) {
    seeding = true;
    try { await createMembers(add); log(`기본 직원 ${add.length}명 만듦`); } finally { seeding = false; }
    return; // 만든 뒤의 목록이 리스너로 다시 온다
  }
  const back = reviveList(list, REVIVE);
  if (back.length && !seeding) {
    seeding = true;
    try { for (const r of back) if (await reviveMember(r)) log(`직원 다시 켬: ${r.name || r.id} — ${r.why}`); } catch (e) { log(`직원 다시 켜기 오류: ${e.message}`); } finally { seeding = false; }
    return; // 바뀐 목록이 리스너로 다시 온다
  }
  const up = presetUpgrades(list);
  if (up.length && !seeding) {
    seeding = true;
    try { for (const u of up) if (await upgradeMember(u)) log(`전략 새 버전: ${u.name}`); } finally { seeding = false; }
    return;
  }
  badMembers = checkMembers(list).bad;
  for (const [id, why] of Object.entries(badMembers)) log(`전략 검사 실패 → 실행 안 함: ${id} ${why}`);
  const slim = list.map(({ id, name, group, control, active, activatedAt, rulesVersion, rules }) => ({ id, name, group, control, active, activatedAt, rulesVersion, rules })).sort((a, b) => a.id.localeCompare(b.id));
  if (JSON.stringify(slim) === lastMembers) return;
  lastMembers = JSON.stringify(slim);
  saveMembers(slim, DATA_DIR);
  clearTimeout(timer);
  timer = setTimeout(() => both('전략 바뀜'), 5000); // 연달아 고치면 한 번에
}

const moveProblem = migrate({ from: resolve(REPO_DIR, 'worker', 'data'), to: DATA_DIR, log });
initDb();
const orders = startOrders({ moveProblem });
const beat = () => mergeDoc(COLLECTIONS.status, 'worker', { lastSeenAt: Date.now(), host: config.host, code: config.code, program: 'mpc-coin', ...orders.status() }).catch((e) => log(`연결 신호 오류: ${e.message}`));
beat();
setInterval(beat, config.heartbeatMs);
writeJson(F.runs, runs);

onMembers((list) => membersChanged(list).catch((e) => log(`전략 받기 오류: ${e.message}`)), (e) => log(`전략 구독 오류: ${e.message}`));
if (readJson(F.members, null)) both('켤 때');
every(() => msUntilKst(FULL_BACKTEST_AT, Date.now()), () => both('매일 05:20'));
every(() => msUntilKst(SURGE_BT_AT, Date.now()), () => surgeBacktest('매일 05:50'));
setTimeout(() => surgeBacktest('켤 때'), 3 * 60e3); // 켤 때 시세·뉴스를 먼저 받은 뒤
for (const m of PAPER_MINUTES) every(() => msUntilMinute(m, Date.now()), () => (m === PAPER_MINUTES[0] ? both('매시간') : paperOnly('15분마다')));

// 오늘 오른 코인: 시세 파일을 같이 안 쓰므로 계산 줄과 따로 돈다
const movers = async (why) => {
  const r = await run('movers', 'movers-cli.js', [], 5, why);
  if (r.ok) await putDoc(COLLECTIONS.status, 'movers', readJson(moversPath(DATA_DIR), null)).catch((e) => log(`오른 코인 올리기 오류: ${e.message}`));
};
setTimeout(() => movers('켤 때'), 60_000); // 첫 뉴스를 읽은 뒤
every(() => msUntilMinute(MOVERS_MINUTE, Date.now()), () => movers('매시간'));

// 급증 코인: 봉이 끝난 직후(5초 뒤) 전체 시세 한 번
let surgeBusy = false;
const findSurge = async () => {
  if (surgeBusy) return;
  surgeBusy = true;
  try { await run('surge', 'surge-cli.js', [], 1, '5분마다'); } finally { surgeBusy = false; }
};
findSurge();
every(() => msUntilStep(SURGE_EVERY_MS, Date.now()), findSurge);

// 보유 중 손절·익절 1분 확인 (watch.js): 닿으면 기록하고 모의 계산을 바로 한 번. 공개 시세만, 주문 없음.
//   1분마다라 runs.json 에는 결과가 바뀔 때(실패↔성공, 판 것이 있을 때)만 쓴다.
let watchBusy = false;
const watchTick = async () => {
  if (watchBusy) return;
  watchBusy = true;
  try {
    const r = await runWatch();
    const ok = r.problems.length === 0 || r.problems.length < r.checked;
    if (r.fired.length) {
      for (const e of r.fired) log(`1분 확인: ${e.id} ${e.symbol} ${e.reason} (${e.price}, 계획 ${e.level})`);
      paperOnly('1분 손절·익절 확인');
    }
    if (r.fired.length || runs.watch?.ok !== ok) {
      runs = { ...runs, watch: { at: Date.now(), ok, trigger: '1분마다', message: ok ? `보유 ${r.checked}개 확인${r.fired.length ? ` · 판 것 ${r.fired.length}개` : ''}` : `업비트 시세 못 받음: ${r.problems[0]}` } };
      writeJson(F.runs, runs);
    }
  } catch (e) {
    if (runs.watch?.ok !== false) { runs = { ...runs, watch: { at: Date.now(), ok: false, trigger: '1분마다', message: e.message.slice(0, 300) } }; writeJson(F.runs, runs); log(`1분 확인 오류: ${e.message}`); }
  } finally { watchBusy = false; }
};
setTimeout(() => { watchTick(); setInterval(watchTick, WATCH_EVERY_MS); }, msUntilStep(WATCH_EVERY_MS, Date.now()) + 2000); // 분이 바뀐 2초 뒤

let newsBusy = false;
let newsPaper = null;
const lastNewsAt = () => (readJson(newsPath(DATA_DIR), {}).signals || []).at(-1)?.at || 0;
const readNews = async () => {
  if (newsBusy) return;
  newsBusy = true;
  const before = lastNewsAt();
  await run('news', 'news-cli.js', [], 1, '3분마다');
  newsBusy = false;
  if (lastNewsAt() === before) return;
  enqueue('새 뉴스', () => {}); // 기사 목록을 사이트에 바로
  // 산 봉이 끝나야 거래가 잡힌다: 11분 뒤 모의 계산 한 번 (그 사이 온 기사는 같이)
  newsPaper ||= setTimeout(() => { newsPaper = null; paperOnly('새 뉴스'); }, 11 * 60e3);
};
readNews();
setInterval(readNews, NEWS_EVERY_MS);

process.on('unhandledRejection', (e) => log(`처리 안 된 오류: ${e?.message || e}`));
log(`코인 매매 프로그램 시작 (코드 ${config.code || '-'})`);
