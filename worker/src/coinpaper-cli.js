// 코인 모의 직원 실행 (노트북): cd worker && npm run coinpaper   — 보통은 mpc-improve 가 매시간 :03 에 자식 프로세스로 띄운다.
//   1. 과거 시험 결과(worker/data/backtest/coin_summary.json)에서 '통과' 규칙표를 찾는다 → 없으면 업비트에 묻지 않고 끝.
//   2. 직원 명부(worker/data/coinpaper/state.json)를 맞춘다 (처음 통과를 본 시각 = 시작 시각).
//   3. 업비트 공개 캔들을 받아(과거 시험과 같은 저장 파일, 새 봉만 더 받음) 시작 시각 뒤 봉으로 모의매매를 계산한다 (coinPaper.js).
//   4. 결과: worker/data/coinpaper/summary.json → 디지스트 "0-4".
// 키·계좌·주문 없음, Firebase·Firestore·AI 안 씀.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COST } from './backtest.js';
import { DATA_DIR, dropOpenCandle, fetchUpbitCandles, getJson } from './backtest-cli.js';
import { candleNeeds, paperMember, paperSummary, passedPresets, syncRoster } from './coinPaper.js';
import { COIN_PRESETS, upbitMarketOf } from './coinPresets.js';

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
export async function runPaper({ now = Date.now(), getJsonFn = getJson, cost = DEFAULT_COST, log = console.log, dataDir = DATA_DIR } = {}) {
  const dir = resolve(dataDir, 'coinpaper');
  const statePath = resolve(dir, 'state.json');
  const summaryPath = resolve(dir, 'summary.json');
  const bt = readJson(resolve(dataDir, 'backtest', 'coin_summary.json'), null); // = backtest-cli SUMMARY_PATH
  const passed = passedPresets(COIN_PRESETS, bt);
  const { state, started } = syncRoster(readJson(statePath, {}), { presets: COIN_PRESETS, passed, btMadeAt: bt?.made_at || null, now });
  mkdirSync(dir, { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  for (const id of started) log(`코인 모의 직원 시작: ${COIN_PRESETS.find((p) => p.id === id)?.name} (과거 시험 통과)`);

  const needs = candleNeeds(COIN_PRESETS, state.members);
  if (!needs.length) {
    const note = !bt ? '과거 시험 결과가 아직 없어요 (mpc-improve 가 05:20·켤 때 돌림)' : '과거 시험을 통과한 규칙표가 없어 코인 모의 직원이 없어요';
    writeFileSync(summaryPath, JSON.stringify(paperSummary({ presets: COIN_PRESETS, state, results: {}, coinSummary: bt, madeAt: kst(now), cost, note }), null, 2));
    return { members: 0, message: note };
  }

  mkdirSync(resolve(dataDir, 'candles'), { recursive: true });
  const series = {}; // timeframe → symbol → 완성 봉
  let got = 0;
  for (const { timeframe, symbol, since } of needs) {
    const market = upbitMarketOf(symbol);
    const file = resolve(dataDir, 'candles', `${market}_${timeframe}.json`);
    try {
      const cached = readJson(file, []);
      const have = cached.filter((c) => c.time >= since);
      const fresh = await fetchUpbitCandles(market, timeframe, { since, until: now, getJson: getJsonFn, have });
      writeFileSync(file, JSON.stringify(mergeCandles(cached, fresh)));
      (series[timeframe] ||= {})[symbol] = dropOpenCandle(fresh, timeframe, now);
      got += 1;
    } catch (e) {
      log(`캔들 ${market} ${timeframe} 받기 실패: ${e.message} (이번엔 이 코인 빼고 계산)`);
    }
  }
  if (!got) throw new Error('업비트 캔들을 하나도 못 받았어요 (인터넷·업비트 상태 확인). 예전 결과 파일은 그대로 둡니다.');

  const results = {};
  for (const p of COIN_PRESETS) {
    const m = state.members[p.id];
    if (!m || m.gone) continue;
    results[p.id] = paperMember(p, series[p.rules.timeframe] || {}, { startAt: m.startAt, now, cost, holdHours: bt?.strategies?.[p.id]?.hold_h ?? null });
  }
  const summary = paperSummary({ presets: COIN_PRESETS, state, results, coinSummary: bt, madeAt: kst(now), cost });
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  const line = summary.members.map((m) => `${m.name} 거래 ${m.n}·평균 ${m.net_mean ?? '-'}%·보유 ${m.open?.length || 0}`).join(' / ');
  return { members: summary.members.length, message: `코인 모의 직원 ${summary.members.length}명: ${line}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPaper()
    .then((r) => console.log(r.message))
    .catch((e) => { console.error('코인 모의 실패:', e.message); process.exit(1); });
}
