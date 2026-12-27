// 코인 모의매매 (노트북): npm run paper — 보통은 mpc-coin 이 15분마다 + 전략이 바뀌면 바로 자식 프로세스로 띄운다.
//   전략 사본(data/members.json) + 과거 시험 결과로 명부를 맞추고(paper.mjs syncRoster), 시작 시각 뒤 업비트 봉으로 계산한다.
//   결과: data/coinpaper/summary.json. 키·주문·Firestore·AI 없음.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COST, SURGE_COST } from '../../backtest.mjs';
import { PAPER_MIN_TRADES, WARMUP_BARS, btOf, paperMember, paperSummary, syncRoster } from '../../paper.mjs';
import { TIMEFRAME_MS, hasBacktest, surgeBacktestable, usesSurge } from '../../rules.mjs';
import { surgeCoins } from '../../surge.mjs';
import { kst } from './backtest-cli.js';
import { getJson, upbitSource } from './candles.js';
import { httpBuffer, httpJson, loadSeries, needsList, readJson, writeJson } from './data.js';
import { loadMembers } from './members.js';
import { newsPath } from './news-cli.js';
import { DATA_DIR, files } from './paths.js';
import { surgePath } from './surge-cli.js';

export async function runPaper({ now = Date.now(), dataDir = DATA_DIR, cost = DEFAULT_COST, log = console.log, getUpbitJson = getJson, getBinance = httpJson, getBuffer = httpBuffer, sleepMs = 120 } = {}) {
  const f = files(dataDir);
  const members = loadMembers(dataDir);
  const bt = readJson(f.backtest, null);
  const { state, status, started } = syncRoster(readJson(f.paperState, {}), members, now);
  writeJson(f.paperState, state); // 시작 시각을 먼저 남긴다 (아래에서 시세를 못 받아도)
  for (const id of started) log(`모의 시작: ${members.find((m) => m.id === id).name}`);
  const running = members.filter((m) => status[m.id] === 'running');
  const save = (note = '', problems = []) => writeJson(f.paper, paperSummary({ members, state, status, btSummary: bt, madeAt: kst(now), cost, note, problems }));
  if (!running.length) {
    const note = '지금 도는 코인 모의 직원이 없어요 (꺼져 있거나 모의에서 탈락)';
    save(note);
    return { running: 0, message: note };
  }
  const surge = readJson(surgePath(dataDir), {}).signals || [];
  const warm = (m) => WARMUP_BARS * TIMEFRAME_MS[m.rules.timeframe];
  // 급증 전략은 시작 뒤 발견된 코인만 (없으면 빈 목록 = 아직 살 것이 없음)
  const coins = Object.fromEntries(running.map((m) => [m.id, usesSurge(m.rules)
    ? surgeCoins(surge, { startAt: state.members[m.id].startAt, maxHoldHours: m.rules.exit.maxHoldHours }).map((c) => ({ ...c, since: c.since - warm(m) }))
    : m.rules.coins.map((symbol) => ({ symbol }))]));
  const needs = needsList(running, (m) => state.members[m.id].startAt - warm(m), (m) => coins[m.id]);
  const newsLog = readJson(newsPath(dataDir), {});
  const { series, problems } = await loadSeries(needs, {
    dataDir, now, log, getUpbit: upbitSource({ now, dataDir, getJsonFn: getUpbitJson, sleepMs }), getJson: getBinance, getBuffer, budgetMs: 90_000,
    news: newsLog.signals || [], surge,
  });
  if (needs.length && !Object.keys(series).length) throw new Error('업비트 캔들을 하나도 못 받았어요 (인터넷·업비트 상태 확인). 예전 결과는 그대로 둡니다.');
  for (const m of running) {
    const s = state.members[m.id];
    const b = btOf(bt, m);
    const r = paperMember({ ...m.rules, coins: coins[m.id].map((c) => c.symbol) }, series[m.rules.timeframe] || {}, { startAt: s.startAt, now, cost: usesSurge(m.rules) ? SURGE_COST : cost, holdHours: b?.hold_h ?? null, blocks: newsLog.blocks || [], btOk: !(hasBacktest(m.rules) || surgeBacktestable(m.rules)) || b?.verdict?.verdict === '통과' });
    s.last = r;
    // 진 직원은 끈다 (성적은 남김). 자료를 못 받은 코인이 있고 거래가 적으면 다음에 다시 본다
    if (r.verdict.state === 'fail' && !m.control && (!r.missing.length || r.n >= PAPER_MIN_TRADES)) { s.ended = now; status[m.id] = 'ended'; log(`모의 탈락 → 끔: ${m.name}`); }
  }
  writeJson(f.paperState, state);
  save(running.some((m) => usesSurge(m.rules)) ? `최근 하루 급증 코인: ${surge.filter((s) => s.at > now - 86400e3).map((s) => `${s.coin} ${kst(s.at).slice(11)} (거래대금 ${s.x}배, 그때 오늘 ${s.day}%)`).slice(-20).join(', ') || '없음'}` : '', problems);
  const trades = running.reduce((n, m) => n + state.members[m.id].last.n, 0);
  const open = running.reduce((n, m) => n + state.members[m.id].last.open.length, 0);
  return { running: running.length, message: `모의 직원 ${running.length}명 · 끝난 거래 ${trades}번 · 보유 ${open}개${started.length ? ` · 새로 시작 ${started.length}명` : ''}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPaper()
    .then((r) => console.log(r.message))
    .catch((e) => { console.error('코인 모의 실패:', e.message); process.exit(1); });
}
