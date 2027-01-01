// 코인 모의매매 (노트북): npm run paper — 보통은 mpc-coin 이 15분마다 + 전략이 바뀌면 바로 자식 프로세스로 띄운다.
//   전략 사본(data/members.json) + 과거 시험 결과로 명부를 맞추고(paper.mjs syncRoster), 시작 시각 뒤 업비트 봉으로 계산한다.
//   결과: data/coinpaper/summary.json. 키·주문·Firestore·AI 없음.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COST, SURGE_COST } from '../../backtest.mjs';
import { BACKTEST_GATE, PAPER_MIN_TRADES, WARMUP_BARS, btOf, gateOf, paperMember, paperSummary, retireList, syncRoster, teamMonth } from '../../paper.mjs';
import { RETIRE } from '../../presets.mjs';
import { TIMEFRAME_MS, hasBacktest, surgeBacktestable, usesSurge } from '../../rules.mjs';
import { surgeCoins } from '../../surge.mjs';
import { pruneExits, watchItems } from '../../watch.mjs';
import { kst } from './backtest-cli.js';
import { getJson, upbitSource } from './candles.js';
import { httpBuffer, httpJson, loadSeries, needsList, readJson, writeJson } from './data.js';
import { loadMembers } from './members.js';
import { newsPath } from './news-cli.js';
import { DATA_DIR, files } from './paths.js';
import { surgePath } from './surge-cli.js';
import { watchPaths } from './watch.js';

export async function runPaper({ now = Date.now(), dataDir = DATA_DIR, cost = DEFAULT_COST, log = console.log, getUpbitJson = getJson, getBinance = httpJson, getBuffer = httpBuffer, sleepMs = 120 } = {}) {
  const f = files(dataDir);
  const members = loadMembers(dataDir);
  const bt = readJson(f.backtest, null);
  const { state, status, started } = syncRoster(readJson(f.paperState, {}), members, now, (m) => gateOf(bt, m));
  writeJson(f.paperState, state); // 시작 시각을 먼저 남긴다 (아래에서 시세를 못 받아도)
  for (const id of started) log(`모의 시작: ${members.find((m) => m.id === id).name}`);
  const stopped = (m) => ['blocked', 'waiting'].includes(status[m.id]);
  // 멈춘 직원도 들고 있던 것을 다 팔 때까지는 계산한다
  const running = members.filter((m) => status[m.id] === 'running' || (stopped(m) && state.members[m.id] && !state.members[m.id].settled));
  const blockedNote = members.some(stopped) ? `과거 시험을 통과 못 해 새로 안 사는 직원 ${members.filter((m) => status[m.id] === 'blocked').length}명${members.some((m) => status[m.id] === 'waiting') ? ` · 과거 시험 기다리는 직원 ${members.filter((m) => status[m.id] === 'waiting').length}명` : ''}` : '';
  // 재직 = 켜져 있는 직원 (디지스트 0-4 표에는 꺼진 직원의 예전 성적도 남아 있어 인원을 따로 적는다, 상한 15명)
  const headNote = `재직(켜짐) ${members.filter((m) => m.active).length}명 · 지금 새로 사는 직원 ${members.filter((m) => status[m.id] === 'running').length}명`;
  // 팀 성과 한 줄 (디지스트 0-4 메모 맨 앞·/coins 맨 위): 이번 달 판 거래 손익 vs 목표
  const teamNote = () => { const t = teamMonth(members.map((m) => ({ id: m.id, name: m.name, last: state.members[m.id]?.last })), now); return `코인팀 ${t.month} 모의 손익 ${t.won >= 0 ? '+' : ''}${t.won.toLocaleString('ko-KR')}원 / 목표 ${t.goal.toLocaleString('ko-KR')}원 (판 거래 ${t.n}번, 보유 ${t.open}개)`; };
  const save = (note = '', problems = []) => writeJson(f.paper, paperSummary({ members, state, status, btSummary: bt, madeAt: kst(now), madeAtMs: now, cost, note: [teamNote(), headNote, note].filter(Boolean).join(' · '), problems, retire: retireList({ members, status, state, btSummary: bt, manual: RETIRE }) }));
  const wp = watchPaths(dataDir);
  if (!running.length) {
    const note = ['지금 도는 코인 모의 직원이 없어요', blockedNote].filter(Boolean).join(' · ');
    writeJson(wp.items, { at: now, items: [] });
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
  // 1분 확인 기록 (mpc-coin watch.js): 이 직원의 지금 규칙표 것만
  const exits = pruneExits(readJson(wp.exits, {}).events, now);
  const items = [];
  let watched = 0; let gapSum = 0; let gapN = 0;
  for (const m of running) {
    const s = state.members[m.id];
    const b = btOf(bt, m);
    const mine = exits.filter((e) => e.id === m.id && e.runKey === s.runKey);
    const r = paperMember({ ...m.rules, coins: coins[m.id].map((c) => c.symbol) }, series[m.rules.timeframe] || {}, { startAt: s.startAt, now, cost: usesSurge(m.rules) ? SURGE_COST : cost, holdHours: b?.hold_h ?? null, blocks: newsLog.blocks || [], noBuy: s.noBuy || [], exits: mine, btOk: !BACKTEST_GATE || !(hasBacktest(m.rules) || surgeBacktestable(m.rules)) || b?.verdict?.verdict === '통과' }); // 관문을 끄면 과거 시험은 실전 후보 판단에도 안 씀 (12/31)
    items.push(...watchItems({ id: m.id, runKey: s.runKey, rules: m.rules, open: r.watch.open, pending: r.watch.pending }));
    watched += r.watch.n;
    if (r.watch.gap_pct != null) { gapSum += r.watch.gap_pct * r.watch.n; gapN += r.watch.n; }
    s.last = r;
    if (stopped(m) && !r.open.length && !r.missing.length) s.settled = true; // 다 팔았으니 더 계산할 것이 없다
    // 진 직원은 끈다 (성적은 남김). 자료를 못 받은 코인이 있고 거래가 적으면 다음에 다시 본다
    if (r.verdict.state === 'fail' && !m.control && (!r.missing.length || r.n >= PAPER_MIN_TRADES)) { s.ended = now; status[m.id] = 'ended'; log(`모의 탈락 → 끔: ${m.name}`); }
  }
  writeJson(f.paperState, state);
  writeJson(wp.items, { at: now, items }); // 1분 확인할 것 (들고 있는 것 + 지금 봉 시가에 산 것)
  const watchNote = watched ? `1분 확인으로 판 거래 ${watched}번 (계획한 손절·익절가보다 평균 ${gapN ? `${gapSum / gapN >= 0 ? '+' : ''}${Math.round((gapSum / gapN) * 100) / 100}%` : '-'})` : '';
  const surgeNote = running.some((m) => usesSurge(m.rules)) ? `최근 하루 급증 코인: ${surge.filter((s) => s.at > now - 86400e3).map((s) => `${s.coin} ${kst(s.at).slice(11)} (거래대금 ${s.x}배, 그때 오늘 ${s.day}%)`).slice(-20).join(', ') || '없음'}` : '';
  save([blockedNote, watchNote, surgeNote].filter(Boolean).join(' · '), problems);
  const trades = running.reduce((n, m) => n + state.members[m.id].last.n, 0);
  const open = running.reduce((n, m) => n + state.members[m.id].last.open.length, 0);
  const buying = running.filter((m) => !stopped(m)).length;
  return { running: buying, message: `모의 직원 ${buying}명 · 끝난 거래 ${trades}번 · 보유 ${open}개${started.length ? ` · 새로 시작 ${started.length}명` : ''}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPaper()
    .then((r) => console.log(r.message))
    .catch((e) => { console.error('코인 모의 실패:', e.message); process.exit(1); });
}
