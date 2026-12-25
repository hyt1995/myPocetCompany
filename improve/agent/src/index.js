// 매일 개선 루프 노트북 프로그램 (pm2 이름 mpc-improve). 주식 매매(mpc-stock)와 따로 돈다 → 여기 오류가 매매를 멈추지 않는다.
//
// - 장 운영일 15:40 (한국 시간): 노트북 파일의 원자료(장중 하루 기록·모의 체결 14일, mpc-stock 이 씀)로
//   손실 원인·다시 돌려 보기·놓친 기회를 계산 → 제안 카드(최대 3장) + 하루 요약 + 디지스트를 Firestore 에 올린다.
//   노트북이 15:40 에 꺼져 있었으면 켤 때 따라잡는다. 계산 코드는 improve/daily.mjs·analyze.mjs, stocktrade replay.mjs 그대로.
// - 05:50·18:40: 디지스트의 카드·프로그램 상태만 새로 (06:00·19:00 개발 세션이 본다).
// - 05:20 (매일, 2026-12-25~): 코인 규칙표 과거 시험(worker/src/backtest-cli.js, 업비트 공개 캔들)을 자식 프로세스로 돌린다.
//   결과 파일이 20시간 안에 있으면 건너뜀, 실패하면 6시간 동안 다시 안 함. 켤 때도 같은 판단. Firestore·AI 안 씀.
// - 매시간 :03 (2026-12-25 저녁~): 코인 모의 직원(worker/src/coinpaper-cli.js) — 과거 시험에서 탈락하지 않은 규칙표 + 뉴스형, 공개 자료로 모의매매. 외국 뉴스 RSS 는 3분마다.
//   켤 때·05:20 과거 시험 뒤에도. 결과 파일은 디지스트 "0-4" (디지스트를 따로 다시 쓰지 않음 → Firestore 쓰기 추가 없음).
// - /improve [지금 분석]·카드 결정: mpc_imp_status/request 를 리스너로 받아 분석 또는 디지스트 새로.
// AI 를 쓰지 않는다 (비용 0). 서명·토큰 없음 (돈·코드를 움직이지 않는다).
// 실행: npm start (계속), npm run once (지금 한 번 분석하고 끝)

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  MIN_REPLAY_DAYS,
  collectorStatusOf,
  describeRules,
  keepFrom,
  missedReport,
  readReview,
  replayFidelity,
  replayRules,
  reviewMembers,
  settingsOf,
  validateRules,
  workerStatusOf,
} from '../../core/laptop.mjs';
import { planDaily } from '../../daily.mjs';
import { digestData, digestMarkdown, scrubSecrets } from '../../digest.mjs';
import { COIN_BT_AT_MIN, COIN_BT_TIMEOUT_MIN, COIN_NEWS_EVERY_MIN, COIN_PAPER_AT_MIN_OF_HOUR, COIN_PAPER_TIMEOUT_MIN, DIGEST_REFRESH_MIN, RUN_AT_MIN, STRATEGY_LOOKBACK_DAYS, kstDate } from '../../protocol.mjs';
import { checkConfig, config, secretValues } from './config.js';
import { analysisDue, coinBacktestDue, freshRequest, lastLine, msUntilKst, msUntilMinuteOfHour } from './plan.js';
import {
  addCard,
  expireCard,
  initDb,
  loadCards,
  loadLastRun,
  loadLock,
  loadMembersAndLedgers,
  loadSettingsDoc,
  loadStatuses,
  onRequest,
  saveAgentStatus,
  saveDigest,
  saveLock,
  saveRun,
  usage,
} from './store.js';

const log = (...a) => console.log(new Date().toISOString(), ...a);
const DAY = 86400_000;
const tools = { replay: replayRules, validate: validateRules, describe: describeRules, fidelity: replayFidelity, missed: missedReport, minDays: MIN_REPLAY_DAYS };
const recentErrors = [];

function noteError(where, err) {
  const e = { at: Date.now(), where, message: scrubSecrets(String(err?.message || err), secretValues()).slice(0, 300) };
  recentErrors.unshift(e);
  recentErrors.length = Math.min(recentErrors.length, 10);
  log(`[오류] ${where}:`, e.message);
}

// ---------------------------------------------------------------- 마지막 처리 요청 (노트북 파일)

function loadState() {
  try {
    return existsSync(config.statePath) ? JSON.parse(readFileSync(config.statePath, 'utf8')) : {};
  } catch {
    return {};
  }
}
function saveState(patch) {
  const s = { ...loadState(), ...patch }; // 다른 칸(lastHandledAt·coinBt)을 지우지 않게 합친다
  mkdirSync(dirname(config.statePath), { recursive: true });
  writeFileSync(config.statePath, JSON.stringify(s));
}

// ---------------------------------------------------------------- 디지스트

// stocklab report 가 만든 Q2-2 숫자 요약 (노트북 파일, 없으면 null). 읽기만 한다.
function readQ2Summary() {
  try {
    return existsSync(config.q2Summary) ? JSON.parse(readFileSync(config.q2Summary, 'utf8')) : null;
  } catch (e) {
    log('Q2 요약 읽기 실패:', e.message);
    return null;
  }
}

function readJsonFile(path, what) {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  } catch (e) {
    log(`${what} 읽기 실패:`, e.message);
    return null;
  }
}

async function writeDigest({ run, cards, why }) {
  const st = await loadStatuses();
  const now = Date.now();
  const data = digestData({ run, cards, worker: workerStatusOf(st.worker, now), collector: collectorStatusOf(st.collector, now), brief: st.brief, q2: readQ2Summary(), bt: readJsonFile(config.strategiesSummary, '과거 시험 요약'), coinBt: readJsonFile(config.coinSummary, '코인 과거 시험 요약'), coinBtRun: loadState().coinBt || null, coinPaper: readJsonFile(config.coinPaperSummary, '코인 모의 직원 결과'), coinPaperRun: loadState().coinPaper || null, code: config.code, now });
  const secrets = secretValues();
  const markdown = scrubSecrets(digestMarkdown(data), secrets);
  await saveDigest({ at: now, why, markdown, data: JSON.parse(scrubSecrets(JSON.stringify(data), secrets)) });
  return now;
}

async function refreshDigest(why) {
  const [run, cards] = await Promise.all([loadLastRun(), loadCards(30)]);
  const at = await writeDigest({ run, cards, why });
  await saveAgentStatus({ lastDigestAt: at, errors: recentErrors });
  log(`디지스트 새로 (${why})`);
}

// ---------------------------------------------------------------- 코인 과거 시험 (자식 프로세스)

const fileTime = (path) => {
  try {
    return existsSync(path) ? statSync(path).mtimeMs : 0;
  } catch {
    return 0;
  }
};

// worker 의 `npm run backtest`·`npm run coinpaper` 와 같은 프로그램을 따로 띄운다 (가져오지 않음 → 여기서 멈추거나 메모리를 많이 써도 개선 분석에 안 섞임).
// 키 없음·주문 없음·Firestore 없음. 결과는 worker/data/ 아래 파일 (실패하면 예전 파일 그대로). 상태는 노트북 state 파일의 stateKey 칸.
function runWorkerChild({ cli, timeoutMin, stateKey, label, repeatQuiet = false }, trigger) {
  const failedBefore = loadState()[stateKey]?.ok === false;
  const startedAt = Date.now();
  return new Promise((done) => {
    execFile(process.execPath, [cli], { cwd: dirname(dirname(cli)), timeout: timeoutMin * 60_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const ms = Date.now() - startedAt;
      const message = scrubSecrets(err ? lastLine(stderr) || lastLine(err.killed ? `${timeoutMin}분 넘게 걸려 멈춤` : err.message) : lastLine(stdout), secretValues());
      const result = { at: startedAt, ok: !err, ms, trigger, message };
      saveState({ [stateKey]: result });
      if (err && !(repeatQuiet && failedBefore)) noteError(label, new Error(message)); // 매시간 같은 실패로 오류 목록(10개)을 채우지 않게
      else if (err) log(`[오류 반복] ${label}: ${message}`);
      else log(`${label} 끝 (${trigger}, ${Math.round(ms / 1000)}초): ${message}`);
      done(result);
    });
  });
}

const runCoinBacktest = (trigger) => runWorkerChild({ cli: config.coinBacktestCli, timeoutMin: COIN_BT_TIMEOUT_MIN, stateKey: 'coinBt', label: '코인 과거 시험' }, trigger);

// 코인 모의 직원 (매시간). 실패해도 다음 시간에 다시 (통과 규칙표가 없으면 업비트에 안 묻고 바로 끝남)
async function runCoinPaper(trigger) {
  if (!existsSync(config.coinPaperCli)) {
    saveState({ coinPaper: { at: Date.now(), ok: false, ms: 0, trigger, message: '노트북에 worker/src/coinpaper-cli.js 가 없어요 ([업데이트] 필요)' } });
    return;
  }
  await runWorkerChild({ cli: config.coinPaperCli, timeoutMin: COIN_PAPER_TIMEOUT_MIN, stateKey: 'coinPaper', label: '코인 모의 직원', repeatQuiet: true }, trigger);
}

// 외국 코인 뉴스: 줄(enqueue) 밖에서 3분마다. 앞의 것이 안 끝났으면 건너뛴다. 실패는 상태가 바뀔 때만 적는다.
let newsBusy = false;
let newsOk = null;
function readCoinNews() {
  if (newsBusy || !existsSync(config.coinNewsCli)) return;
  newsBusy = true;
  execFile(process.execPath, [config.coinNewsCli], { cwd: dirname(dirname(config.coinNewsCli)), timeout: 60_000 }, (err, stdout, stderr) => {
    newsBusy = false;
    const ok = !err;
    if (ok !== newsOk) (ok ? log(`외국 코인 뉴스 읽기 정상: ${lastLine(stdout)}`) : noteError('외국 코인 뉴스', new Error(lastLine(stderr) || err.message)));
    newsOk = ok;
  });
}

function everyHour(minuteOfHour, name, fn) {
  const arm = () =>
    setTimeout(() => {
      enqueue(name, fn);
      arm();
    }, msUntilMinuteOfHour(minuteOfHour) + 5_000);
  arm();
}

async function coinBacktestIfDue(trigger) {
  const due = coinBacktestDue({ summaryAt: fileTime(config.coinSummary), lastTryAt: loadState().coinBt?.at || 0 });
  if (!due) return false;
  if (!existsSync(config.coinBacktestCli)) {
    saveState({ coinBt: { at: Date.now(), ok: false, ms: 0, trigger, message: '노트북에 worker/src/backtest-cli.js 가 없어요 ([업데이트] 필요)' } });
    return false;
  }
  log(`코인 과거 시험 시작 (${trigger})`);
  await runCoinBacktest(trigger);
  return true;
}

// ---------------------------------------------------------------- 하루 개선 분석

async function runAnalysis(trigger) {
  const now = Date.now();
  const day = kstDate(now);
  const before = { ...usage };
  await saveLock({ day, at: now, trigger });

  const since = keepFrom(day, STRATEGY_LOOKBACK_DAYS);
  const files = readReview(config.reviewDir, since); // 원자료 = 노트북 파일 (Firestore 읽기 없음)
  const [{ members, ledgers }, settingsDoc, cards] = await Promise.all([loadMembersAndLedgers(), loadSettingsDoc(), loadCards(30)]);
  const review = { members: reviewMembers(members, ledgers), trades: files.trades, days: files.days };
  const existing = cards.filter((c) => c.createdAt >= now - 14 * DAY);

  const plan = planDaily({ review, settings: settingsOf(settingsDoc).settings, existing, now, trigger, tools });
  for (const id of plan.expire) await expireCard(id, now);
  const made = [];
  for (const c of plan.cards) {
    const card = { ...c, status: 'open', createdAt: now, day, trigger };
    const id = await addCard(card);
    made.push({ id, ...card });
  }
  const record = { ...plan.record, cards: made.map((c) => ({ id: c.id, kind: c.kind, title: c.title })), source: { days: files.days.length, trades: files.trades.length, from: since } };
  await saveRun(record);

  const expired = new Set(plan.expire);
  const after = [...made, ...cards.map((c) => (expired.has(c.id) ? { ...c, status: 'expired', decidedAt: now } : c))];
  const digestAt = await writeDigest({ run: record, cards: after, why: `분석 (${trigger})` });
  const used = { reads: usage.reads - before.reads, writes: usage.writes - before.writes + 1 };
  await saveAgentStatus({ lastRun: { at: now, day, trigger, cards: made.length, expired: plan.expire.length, days: files.days.length, trades: files.trades.length, firestore: used }, lastDigestAt: digestAt, errors: recentErrors });
  log(`개선 분석 끝 (${trigger}): 기록 ${files.days.length}일 · 체결 ${files.trades.length}건 · 카드 ${made.length}장 · 만료 ${plan.expire.length}장 · Firestore 읽기 ${used.reads} 쓰기 ${used.writes}`);
}

// ---------------------------------------------------------------- 한 번에 하나씩

let busy = Promise.resolve();
function enqueue(name, fn) {
  busy = busy.then(fn).catch((err) => {
    noteError(name, err);
    return saveAgentStatus({ errors: recentErrors }).catch(() => {});
  });
  return busy;
}

async function catchUp(why) {
  const files = readReview(config.reviewDir, keepFrom(kstDate(), 7)); // 연휴가 있어도 마지막 장 운영일이 들어오게
  const latestDay = files.days[0]?.day || null;
  const lock = await loadLock();
  if (analysisDue({ latestDay, lockAt: lock?.at || 0 })) await runAnalysis(why);
  else log(`분석할 새 장 운영일 기록 없음 (최근 기록 ${latestDay || '-'}, 마지막 분석 ${lock?.day || '-'})`);
}

function every(minute, name, fn) {
  const arm = () =>
    setTimeout(() => {
      enqueue(name, fn);
      arm();
    }, msUntilKst(minute) + 5_000);
  arm();
}

async function main() {
  const problems = checkConfig();
  if (problems.length) {
    console.error('설정 문제:', problems.join(' '));
    console.error('improve/agent/.env.example 을 보고 .env 를 만드세요 (Firebase 두 값).');
    process.exit(1);
  }
  initDb();
  if (process.argv.includes('--once')) {
    await runAnalysis('once').catch((err) => console.error('분석 실패:', err.message));
    process.exit(0);
  }

  const state = loadState();
  let lastHandledAt = state.lastHandledAt || Date.now(); // 처음 켤 때는 예전 요청을 다시 하지 않는다 (밀린 분석은 catchUp 이 한다)
  onRequest(
    (req) => {
      const r = freshRequest(req, lastHandledAt);
      if (!r) return;
      lastHandledAt = r.at;
      saveState({ lastHandledAt });
      log(`요청 받음: ${r.action}`);
      if (r.action === 'run') enqueue('요청 분석', () => runAnalysis('button'));
      else enqueue('요청 디지스트', () => refreshDigest('카드 결정'));
    },
    (err) => noteError('요청 리스너', err),
  );

  every(RUN_AT_MIN, '15:40 분석', () => catchUp('laptop'));
  for (const m of DIGEST_REFRESH_MIN) every(m, '디지스트 새로', () => refreshDigest('개발 세션 전'));
  every(COIN_BT_AT_MIN, '05:20 코인 과거 시험', async () => {
    if (await coinBacktestIfDue('daily')) await runCoinPaper('과거 시험 뒤'); // 새로 통과한 규칙표가 있으면 바로 시작
  });
  everyHour(COIN_PAPER_AT_MIN_OF_HOUR, '매시간 코인 모의 직원', () => runCoinPaper('hourly'));

  readCoinNews();
  setInterval(readCoinNews, COIN_NEWS_EVERY_MIN * 60_000);

  await enqueue('켤 때 따라잡기', () => catchUp('catchup'));
  await enqueue('켤 때 디지스트', () => refreshDigest('켤 때'));
  // 켤 때 결과가 없거나 오래됐으면 한 번 (끝나면 디지스트를 다시 써서 바로 보이게)
  enqueue('켤 때 코인 과거 시험·모의 직원', async () => {
    const ran = await coinBacktestIfDue('startup');
    await runCoinPaper('startup');
    if (ran) await refreshDigest('코인 과거 시험 뒤');
  });
  log(`매일 개선 루프 프로그램 시작. 원자료 ${config.reviewDir}`);
}

process.on('unhandledRejection', (err) => noteError('처리 안 된 오류', err));
main();
