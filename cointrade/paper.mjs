// 코인 모의 직원 ('앞으로 시험') — 순수 로직. 실행은 노트북 worker/src/paper-cli.js (mpc-coin 이 15분마다 + 전략이 바뀌면 바로).
//
// 직원 = 사이트에서 고치는 전략 1개 (Firestore mpc_coin_members → 노트북 data/members.json).
// 언제 시작하나:
//   과거 시험을 할 수 있는 전략은 지금 규칙표가 '통과'여야 산다 (사장님 결정 2026-12-28). 도중에 탈락하면 새로 안 사고 들고 있던 것만 규칙대로 판다.
//   과거 자료가 없는 전략(뉴스·급증)은 바로. 과거 시험 줄이 따로 생기면(급증) 탈락일 때만 멈춘다.
//   '실전 후보'가 되려면 모의와 과거 시험을 둘 다 통과해야 한다 (paperVerdict btOk).
//   규칙표를 고치거나 껐다 켜면 처음부터 다시 (예전 성적과 섞지 않음). 모의에서 탈락하면 성적을 남기고 꺼진다 (비교용은 계속).
// 어떻게 사고파나: 과거 시험과 같은 함수(backtest.mjs simulate)를 시작 시각 뒤의 실제 업비트 봉에만 적용한다.
//   봉이 끝나면 확인 → 다음 봉 시가에 삼, 손절·익절은 봉 저가·고가, 같은 비용. 매번 시작 시각부터 다시 계산하므로 노트북이 꺼져 있던 동안도 따라잡는다.
// 돈: 실제 주문 없음. 한 번에 100만 원어치 샀다고 보고 원으로도 적는다 (%가 기준).

import { DEFAULT_COST, baselineRules, roundTripCostPct, simulate, summarizeTrades } from './backtest.mjs';
import { hasBacktest, rulesKeyOf } from './rules.mjs';
import { watchStats } from './watch.mjs';

export const PAPER_MIN_TRADES = 20; // 모의 판정: 시작 뒤 2주가 지나야 판정 (사장님 2026-12-31 '2주는 봐야지' — 거래 20번만으로는 끄지 않음).
export const PAPER_MIN_DAYS = 14; //    2주 뒤 거래 20번 이상이면 판 거래로, 아니면 들고 있는 것까지 넣어 판정. 유일한 퇴사 기준
export const WARMUP_BARS = 500; // 시작 시각 앞으로 지표 계산용 봉
export const PAPER_KRW_PER_TRADE = 1_000_000;
export const TEAM_GOAL_KRW = 150_000; // 코인팀 한 달 목표 (사장님 2026-12-31: 월 15만 원부터). 성과 = 이 숫자, 직원 수·기능 개수가 아니다
// 한국 시간 이번 달 첫 순간 (ms)
export function kstMonthStart(now) { const d = new Date(now + 9 * 3600e3); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 9 * 3600e3; }
export const kstMonthOf = (now) => new Date(now + 9 * 3600e3).toISOString().slice(0, 7);
const DAY = 86400e3;

const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

// 과거 시험 기준이 바뀌면 올린다 → 예전 결과는 없는 것으로 보고 다시 시험. 2 = '그냥 보유'·'아무 때나' 이겨야 통과, 2021년부터
// 3 = 최근 1년도 플러스 (12번 이상), 2026-12-31
export const BT_VERSION = 3;
// 이 직원의 '지금 규칙표'로 한 과거 시험 결과 (규칙표가 바뀌었으면 없음)
export function btOf(summary, m) {
  const s = summary?.kind === 'coin' ? summary.strategies?.[m.id] : null;
  return s && s.rules_key === rulesKeyOf(m.rules) && (s.bt_v === BT_VERSION || !hasBacktest(m.rules)) ? s : null;
}
export const btVerdictOf = (summary, m) => btOf(summary, m)?.verdict?.verdict || null;
// 과거 시험을 새로 해야 하는 직원
export const staleMembers = (members, summary) => members.filter((m) => hasBacktest(m.rules) && !btOf(summary, m));

// 과거 시험으로 모의 매수를 막을지 (사장님 2026-12-31: '지금 장은 과거와 아주 다르다 — 과거 시험으로 거르지 마라').
// false 면 과거 시험은 참고로만 돌고(화면·디지스트에 그대로 보임) 모의는 모두 산다. 진 직원은 모의 판정(거래 20번 또는 2주)으로 꺼진다.
export const BACKTEST_GATE = false;
// 지금 새로 사도 되나: ok 됨 · wait 과거 시험 기다리는 중 · fail 통과 못 함
export function gateOf(summary, m, gate = BACKTEST_GATE) {
  if (!gate) return 'ok';
  const v = btVerdictOf(summary, m);
  if (!hasBacktest(m.rules)) return v === '탈락' ? 'fail' : 'ok';
  return v == null ? 'wait' : v === '통과' ? 'ok' : 'fail';
}

export const runKeyOf = (m) => `${rulesKeyOf(m.rules)}|${m.activatedAt || 0}`;

// 명부 맞추기. state.members[id] = { runKey, startAt, last(마지막 결과), ended, noBuy: [{ from, to }] 새로 안 사는 동안, settled 멈춘 뒤 다 팔았음 }
// gate(m) → gateOf 값. status: running 도는 중 · waiting 과거 시험 기다림(안 삼) · blocked 과거 시험 통과 못 함(안 사고 팔기만) · off 사장님이 끔 · ended 모의 탈락으로 꺼짐
export function syncRoster(state, members, now = Date.now(), gate = () => 'ok') {
  const out = {};
  const status = {};
  const started = [];
  for (const m of members) {
    const old = state?.members?.[m.id];
    const same = old && old.runKey === runKeyOf(m);
    if (!m.active) { if (same) out[m.id] = old; status[m.id] = 'off'; continue; }
    const g = gate(m);
    const stopped = g === 'fail' ? 'blocked' : 'waiting';
    if (same) {
      const { settled, ...s } = old;
      const noBuy = (s.noBuy || []).map((p) => ({ ...p }));
      const last = noBuy.at(-1);
      if (g !== 'ok' && !(last && last.to == null)) noBuy.push({ from: now, to: null });
      if (g === 'ok' && last && last.to == null) last.to = now;
      out[m.id] = { ...s, ...(noBuy.length ? { noBuy } : {}), ...(g !== 'ok' && settled ? { settled } : {}) };
      status[m.id] = s.ended ? 'ended' : g === 'ok' ? 'running' : stopped;
      continue;
    }
    if (g !== 'ok') { status[m.id] = stopped; continue; } // 통과하는 순간부터 시작
    out[m.id] = { runKey: runKeyOf(m), startAt: now };
    status[m.id] = 'running';
    started.push(m.id);
  }
  return { state: { members: out }, status, started };
}

// 내보낼 직원 (재직 상한·과거 시험 탈락, 2026-12-29). 들고 있는 것이 없을 때만 (있으면 규칙대로 다 판 뒤).
//   ① 과거 시험 '탈락'으로 새로 안 사는 직원 (보류는 아님) ② manual = presets.mjs RETIRE (팀장이 고른 직원)
//   켜져 있는 직원만. 노트북이 Firestore 에 한 번만 끈다 (사장님이 다시 켜면 그대로 둔다).
//   manual 의 ifPassed (2026-12-30): 그 새 직원이 켜져 있고 과거 시험을 '통과'했을 때만 내보낸다 (새 직원이 들어와 상한을 넘을 때만 자리를 비움)
export function retireList({ members, status, state, btSummary, manual = [] }) {
  const empty = (id) => !(state?.members?.[id]?.last?.open?.length);
  const passed = (id) => { const n = members.find((x) => x.id === id); return Boolean(n?.active) && btVerdictOf(btSummary, n) === '통과'; };
  const out = [];
  for (const m of members) {
    if (!m.active || !empty(m.id)) continue;
    const pick = manual.find((r) => r.id === m.id && (!r.ifPassed || passed(r.ifPassed)));
    if (pick) out.push({ id: m.id, name: m.name, why: pick.why });
    else if (status[m.id] === 'blocked' && btVerdictOf(btSummary, m) === '탈락') out.push({ id: m.id, name: m.name, why: `과거 시험 탈락: ${String(btOf(btSummary, m)?.verdict?.why || '').slice(0, 200)}` });
  }
  return out;
}

// 다시 켤 직원: 팀장이 끈 적 있고(retiredAt) 아직 다시 켠 적 없는 것만. 사장님이 끈 직원(retiredAt 없음)·모의 판정으로 꺼진 직원은 안 건드린다
//   revive 에 { id: '*' } 가 있으면 팀장이 끈 직원 전부 (12/31 사장님: 과거 시험 탈락으로 꺼진 직원도 끄지 마라)
export function reviveList(list, revive) {
  const all = revive.find((r) => r.id === '*');
  const want = (m) => all || revive.find((r) => r.id === m.id);
  return list.flatMap((m) => { const r = want(m); return r && !m.active && m.retiredAt && !m.revivedAt ? [{ id: m.id, name: m.name, why: revive.find((x) => x.id === m.id)?.why || r.why }] : []; });
}

// 모의 판정 (improve/analyze.mjs verdictOf 와 같은 말). 기간은 시작 시각부터 센다.
//   withOpen: 보유 중인 것을 지금 종가에 판 셈 친 요약. 거래 20번이 안 됐는데 2주가 지나 판정할 때는 이것으로 본다 —
//     추세 규칙은 진 거래를 먼저 팔고 이긴 거래는 들고 있어서, 판 거래만 보면 나쁘게 나온다.
//   baseMean: 같은 기간 '아무 때나' 산 대조군 평균. 이보다 못하면 플러스여도 실전 후보로 치지 않는다.
export function paperVerdict(s, { startAt, now, withOpen = s, baseMean = null, btOk = true }) {
  const days = Math.max(0, Math.floor((now - startAt) / DAY));
  const byCount = s.n >= PAPER_MIN_TRADES;
  const j = byCount ? s : withOpen;
  const plus = j.net_mean > 0 && j.first_half > 0 && j.second_half > 0;
  const ready = j.n > 0 && days >= PAPER_MIN_DAYS; // 2주는 본다 (12/31)
  if (!j.n) return { state: 'none', label: `거래 없음 (시작 뒤 ${days}일)`, days };
  if (!ready) return { state: 'pending', label: `판정 전 (${days}/${PAPER_MIN_DAYS}일 · 거래 ${s.n}번)`, days };
  if (j.first_half == null || j.second_half == null) return { state: 'pending', label: `판정 보류 — 앞·뒤 절반 중 한쪽에 거래 없음 (거래 ${s.n}/${PAPER_MIN_TRADES} · ${days}일)`, days };
  if (plus && baseMean != null && j.net_mean <= baseMean) return { state: 'plus', label: '플러스지만 아무 때나 산 대조군보다 못함 — 실전 후보 아님', days };
  if (plus && byCount && !btOk) return { state: 'plus', label: '모의는 플러스, 과거 시험 통과 전 — 실전 후보 아님', days };
  if (plus && byCount) return { state: 'pass', label: '통과 — 실전 후보 기준 충족 (사장님 승인 필요)', days };
  if (plus) return { state: 'plus', label: `플러스지만 거래 ${s.n}번 (${PAPER_MIN_TRADES}번 필요)`, days };
  return { state: 'fail', label: '탈락 — 비용 뺀 평균 또는 앞·뒤 절반이 0 이하', days };
}

// 직원 1명 계산. series: { BTC: 완성 봉[] } (시작 시각 앞 WARMUP_BARS 봉 포함)
//   exits: 노트북 1분 확인 기록 (watch.mjs, 이 직원의 지금 규칙표 것만). 그 보유분은 봉 저가·고가 대신 그 값으로 판다. 대조군에는 안 씀.
export function paperMember(rules, series, { startAt, now = Date.now(), cost = DEFAULT_COST, holdHours = null, btOk = true, blocks = [], noBuy = [], exits = [] }) {
  const trades = [];
  const open = [];
  const pending = [];
  const missing = [];
  const base = baselineRules(rules, holdHours); // 대조군 (보유시간은 과거 시험의 평균)
  const baseTrades = [];
  for (const sym of rules.coins) {
    const candles = series[sym];
    if (!candles?.length) { missing.push(`KRW-${sym}`); continue; }
    const r = simulate(rules, candles, { cost, symbol: sym, startAt, blocks, noBuy, exits: exits.filter((e) => e.symbol === sym) });
    trades.push(...r.trades);
    if (r.open) open.push(r.open);
    if (r.pending) pending.push(r.pending);
    if (base) {
      const b = simulate(base, candles, { cost, symbol: sym, startAt, blocks, noBuy });
      baseTrades.push(...b.trades, ...(b.open ? [b.open] : []));
    }
  }
  const span = { from: startAt, to: now };
  const s = summarizeTrades(trades, span);
  const withOpen = summarizeTrades([...trades, ...open], span);
  const baseMean = summarizeTrades(baseTrades, span).net_mean;
  const reasons = {};
  for (const t of trades) reasons[t.reason] = (reasons[t.reason] || 0) + 1;
  const krw = (x) => (x == null ? null : Math.round((x / 100) * PAPER_KRW_PER_TRADE));
  const monthFrom = kstMonthStart(now);
  const thisMonth = trades.filter((t) => t.exitAt >= monthFrom);
  return {
    ...s,
    won_sum: krw(s.sum),
    month: kstMonthOf(now), month_n: thisMonth.length, won_month: krw(thisMonth.reduce((a, t) => a + t.net, 0)), // 이번 달(한국 시간)에 판 거래 손익
    reasons,
    net_with_open: withOpen.net_mean,
    base_mean: baseMean,
    verdict: paperVerdict(s, { startAt, now, withOpen, baseMean, btOk }),
    missing,
    open: open.map((o) => ({ coin: `KRW-${o.symbol}`, entryAt: o.entryAt, entry: o.entry, last: o.last, net: r2(o.net) })),
    watch: { ...watchStats(trades, exits), open: open.map(({ symbol, entryAt, entry, high, lastAt }) => ({ symbol, entryAt, entry, high, lastAt })), pending },
    recent: [...trades].sort((a, b) => b.exitAt - a.exitAt).slice(0, 8)
      .map((t) => ({ coin: `KRW-${t.symbol}`, entryAt: t.entryAt, exitAt: t.exitAt, entry: t.entry, exit: t.exit, net: r2(t.net), reason: t.reason })),
  };
}

// 결과 파일 (data/coinpaper/summary.json → 디지스트 "0-4", 사이트 /coins)
// 코인팀 이번 달 모의 손익 (꺼진 직원이 판 것도 팀 돈이라 같이 셈). 판 거래만, 들고 있는 것은 따로 개수
export function teamMonth(list, now) {
  const month = kstMonthOf(now);
  const rows = list.filter((x) => x.last && x.last.month === month);
  const won = rows.reduce((a, x) => a + (x.last.won_month || 0), 0);
  return {
    month, goal: TEAM_GOAL_KRW, won, n: rows.reduce((a, x) => a + (x.last.month_n || 0), 0),
    open: list.reduce((a, x) => a + (x.last?.open?.length || 0), 0),
    top: rows.filter((x) => x.last.month_n).sort((a, b) => b.last.won_month - a.last.won_month).map((x) => ({ id: x.id, name: x.name, won: x.last.won_month, n: x.last.month_n })),
  };
}

export function paperSummary({ members, state, status, btSummary, madeAt, madeAtMs = Date.now(), cost = DEFAULT_COST, note = '', problems = [], retire = [] }) {
  const one = (m) => {
    const r = state.members[m.id]?.last || null;
    return {
      id: m.id, name: m.name, group: m.group || '', control: Boolean(m.control), timeframe: m.rules.timeframe, version: m.rulesVersion || 1, activated_at: m.activatedAt || 0, status: status[m.id],
      start_at: state.members[m.id]?.startAt || null, ended_at: state.members[m.id]?.ended || null,
      bt_verdict: btVerdictOf(btSummary, m),
      ...(r || { n: 0, verdict: { state: 'none', label: '아직 계산 전' } }),
    };
  };
  return {
    kind: 'coin_paper',
    made_at: madeAt,
    source: '업비트 원화 마켓 공개 캔들 (주문 없음)',
    bt_made_at: btSummary?.made_at || null,
    cost_pct: Math.round(roundTripCostPct(cost) * 1000) / 1000,
    krw_per_trade: PAPER_KRW_PER_TRADE,
    min_trades: PAPER_MIN_TRADES, min_days: PAPER_MIN_DAYS,
    note, problems,
    members: members.filter((m) => state.members[m.id]).map(one), // 한 번이라도 시작한 직원
    team: teamMonth(members.map((m) => ({ id: m.id, name: m.name, last: state.members[m.id]?.last })), madeAtMs),
    status, // 모든 직원의 상태
    retire, // 내보낼 직원 (mpc-coin 이 끔)
  };
}
