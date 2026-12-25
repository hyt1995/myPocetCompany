// 코인 모의 직원 실행 (노트북): cd worker && npm run coinpaper   — 보통은 mpc-improve 가 매시간 :03 에 자식 프로세스로 띄운다.
//   1. 과거 시험 결과(worker/data/backtest/coin_summary.json)로 시작할 직원을 정한다 (coinPaper.js eligiblePresets).
//   2. 직원 명부(worker/data/coinpaper/state.json)를 맞춘다 (처음 본 시각 = 시작 시각). 모의에서 탈락한 직원은 성적을 남기고 끈다.
//   3. 업비트 공개 캔들을 받아(과거 시험과 같은 저장 파일, 새 봉만 더 받음) 시작 시각 뒤 봉으로 모의매매를 계산한다 (coinPaper.js).
//   4. 결과: worker/data/coinpaper/summary.json → 디지스트 "0-4".
// 키·계좌·주문 없음, Firebase·Firestore·AI 안 씀.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COST } from './backtest.js';
import { DATA_DIR, getJson, upbitSource } from './backtest-cli.js';
import { PAPER_MIN_TRADES, WARMUP_BARS, btVerdictOf, eligiblePresets, paperMember, paperSummary, syncRoster } from './coinPaper.js';
import { httpBuffer, httpJson, loadSeries, needsList } from './coinData.js';
import { needsOf } from './coinFeatures.js';
import { TIMEFRAME_MS } from './strategy.js';
import { newsPath } from './coinnews-cli.js';
import { COIN_PRESETS } from './coinPresets.js';

export const PAPER_DIR = resolve(DATA_DIR, 'coinpaper');
export const PAPER_STATE_PATH = resolve(PAPER_DIR, 'state.json');
export const PAPER_SUMMARY_PATH = resolve(PAPER_DIR, 'summary.json');

const readJson = (path, dflt) => {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : dflt; } catch { return dflt; }
};
const kst = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

// 저장해 둔 캔들 + 새로 받은 캔들 (저장 파일은 줄이지 않는다 — 과거 시험이 1년치를 쓴다)
export function mergeCandles(a, b) {
  const m = new Map();
  for (const c of a || []) m.set(c.time, c);
  for (const c of b || []) m.set(c.time, c);
  return [...m.values()].sort((x, y) => x.time - y.time);
}

// dataDir 은 테스트에서만 바꾼다 (기본 worker/data)
export async function runPaper({ now = Date.now(), getJsonFn = getJson, cost = DEFAULT_COST, log = console.log, dataDir = DATA_DIR, presets = COIN_PRESETS, getBinance = httpJson, getBuffer = httpBuffer, sleepMs = 120 } = {}) {
  const dir = resolve(dataDir, 'coinpaper');
  const statePath = resolve(dir, 'state.json');
  const summaryPath = resolve(dir, 'summary.json');
  const bt = readJson(resolve(dataDir, 'backtest', 'coin_summary.json'), null); // = backtest-cli SUMMARY_PATH
  const passed = eligiblePresets(presets, bt);
  const { state, started } = syncRoster(readJson(statePath, {}), { presets, passed, btMadeAt: bt?.made_at || null, now });
  mkdirSync(dir, { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  for (const id of started) log(`코인 모의 직원 시작: ${presets.find((p) => p.id === id)?.name}`);

  const active = presets.filter((p) => { const m = state.members[p.id]; return m && !m.gone && !m.ended; });
  const save = (results, note = '', problems = []) => {
    const summary = { ...paperSummary({ presets, state, results, coinSummary: bt, madeAt: kst(now), cost, note }), problems };
    writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    return summary;
  };
  if (!active.length) {
    const note = !bt ? '과거 시험 결과가 아직 없어요 (mpc-improve 가 05:20·켤 때 돌림)' : '지금 도는 코인 모의 직원이 없어요 (과거 시험이나 모의에서 모두 탈락)';
    save({}, note);
    return { members: 0, message: note };
  }

  const needs = needsList(active, (p) => state.members[p.id].startAt - WARMUP_BARS * TIMEFRAME_MS[p.rules.timeframe], needsOf);
  const { series, problems } = await loadSeries(needs, {
    dataDir, now, log, getUpbit: upbitSource({ now, dataDir, getJsonFn, sleepMs }), getJson: getBinance, getBuffer, budgetMs: 90_000,
    news: readJson(newsPath(dataDir), {}).signals || [],
  });
  if (!Object.keys(series).length) throw new Error('업비트 캔들을 하나도 못 받았어요 (인터넷·업비트 상태 확인). 예전 결과 파일은 그대로 둡니다.');

  const results = {};
  for (const p of active) {
    const m = state.members[p.id];
    const r = paperMember(p, series[p.rules.timeframe] || {}, { startAt: m.startAt, now, cost, holdHours: bt?.strategies?.[p.id]?.hold_h ?? null, btOk: Boolean(p.noBacktest) || btVerdictOf(bt, p.id) === '통과' });
    results[p.id] = r;
    if (r.verdict.state === 'fail' && !p.control) { // 진 직원은 끈다 (성적은 남김). 자료를 못 받은 코인이 있으면 다음에 다시 본다
      if (!r.missing.length || r.n >= PAPER_MIN_TRADES) { state.members[p.id] = { ...m, ended: { at: now, result: r } }; log(`코인 모의 직원 끔: ${p.name} (${r.verdict.label})`); }
    }
  }
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  const summary = save(results, '', problems);
  const line = summary.members.map((m) => `${m.name} 거래 ${m.n}·평균 ${m.net_mean ?? '-'}%·보유 ${m.open?.length || 0}`).join(' / ');
  return { members: active.length, message: `코인 모의 직원 ${active.length}명 계산: ${line}`.slice(0, 280) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPaper()
    .then((r) => console.log(r.message))
    .catch((e) => { console.error('코인 모의 실패:', e.message); process.exit(1); });
}
