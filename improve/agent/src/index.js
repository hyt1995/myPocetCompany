// 매일 개선 루프 노트북 프로그램 (pm2 이름 mpc-improve). 주식 매매(mpc-stock)와 따로 돈다 → 여기 오류가 매매를 멈추지 않는다.
//
// - 장 운영일 15:40 (한국 시간): 노트북 파일의 원자료(장중 하루 기록·모의 체결 14일, mpc-stock 이 씀)로
//   손실 원인·다시 돌려 보기·놓친 기회를 계산 → 제안 카드(최대 3장) + 하루 요약 + 디지스트를 Firestore 에 올린다.
//   노트북이 15:40 에 꺼져 있었으면 켤 때 따라잡는다. 계산 코드는 improve/daily.mjs·analyze.mjs, stocktrade replay.mjs 그대로.
// - 05:50·18:40: 디지스트의 카드·프로그램 상태만 새로 (06:00·19:00 개발 세션이 본다).
// - 코인 과거 시험·모의매매는 2026-12-26 부터 mpc-coin(cointrade/worker)이 한다. 여기서는 그 결과 파일만 읽어 디지스트 0-3·0-4 에 싣는다.
// - /improve [지금 분석]·카드 결정: mpc_imp_status/request 를 리스너로 받아 분석 또는 디지스트 새로.
// AI 를 쓰지 않는다 (비용 0). 서명·토큰 없음 (돈·코드를 움직이지 않는다).
// 실행: npm start (계속), npm run once (지금 한 번 분석하고 끝)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  MIN_REPLAY_DAYS,
  collectorStatusOf,
  describeRules,
  keepFrom,
  missedReport,
  reactionReport,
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
import { DIGEST_REFRESH_MIN, RUN_AT_MIN, STRATEGY_LOOKBACK_DAYS, kstDate } from '../../protocol.mjs';
import { checkConfig, config, secretValues } from './config.js';
import { analysisDue, expectedMarketDay, freshRequest, marketOverlapDays, msUntilKst, noteAwake, waitUntil } from './plan.js';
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
const tools = { replay: replayRules, validate: validateRules, describe: describeRules, fidelity: replayFidelity, missed: missedReport, reaction: reactionReport, minDays: MIN_REPLAY_DAYS };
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
  const s = { ...loadState(), ...patch }; // 다른 칸을 지우지 않게 합친다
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
  const coinRuns = readJsonFile(join(config.coinDataDir, 'runs.json'), '코인 프로그램 상태');
  const latestReviewDay = readReview(config.reviewDir, keepFrom(kstDate(now), 7)).days[0]?.day || null; // 노트북 파일만 읽음
  const laptop = { gaps: (loadState().gaps || []).map((g) => ({ ...g, market: marketOverlapDays(g) })), latestReviewDay, expectedDay: expectedMarketDay(now) };
  const data = digestData({ laptop, run, cards, worker: workerStatusOf(st.worker, now), collector: collectorStatusOf(st.collector, now), brief: st.brief, q2: readQ2Summary(), bt: readJsonFile(config.strategiesSummary, '과거 시험 요약'), dailyBt: readJsonFile(config.dailyBtSummary, '하루봉 과거 시험 요약'), coinBt: readJsonFile(join(config.coinDataDir, 'backtest', 'coin_summary.json'), '코인 과거 시험 요약'), coinBtRun: coinRuns?.backtest || null, coinSurgeRun: coinRuns?.surgebt || null, coinSurgeFetchRun: coinRuns?.surgebt_fetch || null, coinPaper: readJsonFile(join(config.coinDataDir, 'coinpaper', 'summary.json'), '코인 모의 직원 결과'), coinPaperRun: coinRuns?.paper || null, coinCode: coinRuns?.code || null, code: config.code, now });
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

// 한국 시간 HH:MM 마다. 긴 setTimeout 하나 대신 waitUntil (1분씩 벽시계 확인) → 노트북이 잠들었다 깨도 지난 예약이 깨어난 뒤 1분 안에 돈다.
function every(minute, name, fn) {
  const arm = () =>
    waitUntil(Date.now() + msUntilKst(minute) + 5_000, () => {
      enqueue(name, fn);
      arm();
    });
  arm();
}

// 잠든 시간 재기 (노트북 파일만, Firestore 없음). 30분 넘게 잠들었다 깨면 디지스트를 한 번 새로 (한 시간에 최대 1번).
const WAKE_REFRESH_MS = 30 * 60_000;
let lastWakeRefresh = 0;
function watchAwake() {
  const tick = (kind) => {
    try {
      const { state, gap } = noteAwake(loadState(), Date.now(), kind);
      saveState(state);
      if (!gap) return;
      const mins = Math.round((gap.to - gap.from) / 60_000);
      log(`${kind === 'off' ? '꺼져 있던' : '잠들어 있던'} 시간 ${mins}분 (마지막 깨어 있던 때 ${new Date(gap.from).toISOString()})`);
      if (kind === 'sleep' && gap.to - gap.from >= WAKE_REFRESH_MS && Date.now() - lastWakeRefresh > 3600_000) {
        lastWakeRefresh = Date.now();
        enqueue('깨어남 디지스트', () => refreshDigest('노트북 깨어남'));
      }
    } catch (err) {
      noteError('잠든 시간 기록', err);
    }
  };
  tick('off');
  setInterval(() => tick('sleep'), 60_000);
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

  watchAwake();
  every(RUN_AT_MIN, '15:40 분석', () => catchUp('laptop'));
  for (const m of DIGEST_REFRESH_MIN) every(m, '디지스트 새로', () => refreshDigest('개발 세션 전'));
  await enqueue('켤 때 따라잡기', () => catchUp('catchup'));
  await enqueue('켤 때 디지스트', () => refreshDigest('켤 때'));
  log(`매일 개선 루프 프로그램 시작. 원자료 ${config.reviewDir}`);
}

process.on('unhandledRejection', (err) => noteError('처리 안 된 오류', err));
main();
