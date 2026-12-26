// 코인 모의 직원 ('앞으로 시험') — 순수 로직. 실행은 노트북 worker/src/paper-cli.js (mpc-coin 이 매시간 + 전략이 바뀌면 바로).
//
// 직원 = 사이트에서 고치는 전략 1개 (Firestore mpc_coin_members → 노트북 data/members.json).
// 언제 시작하나:
//   과거 시험(지금 규칙표로 한 것) 판정이 '통과' 또는 '보류'(거래 100번이 안 됨) → 시작. '탈락' → 시작 안 함 (비교용은 시작).
//   뉴스를 쓰는 전략은 과거 자료가 없어 바로 시작.
//   한 번 시작하면 판정(거래 20번 또는 2주)까지 그대로 — 다음 날 과거 시험이 '탈락'으로 바뀌어도 안 멈춘다.
//   규칙표를 고치거나 껐다 켜면 처음부터 다시 (예전 성적과 섞지 않음). 모의에서 탈락하면 성적을 남기고 꺼진다 (비교용은 계속).
// 어떻게 사고파나: 과거 시험과 같은 함수(backtest.mjs simulate)를 시작 시각 뒤의 실제 업비트 봉에만 적용한다.
//   봉이 끝나면 확인 → 다음 봉 시가에 삼, 손절·익절은 봉 저가·고가, 같은 비용. 매번 시작 시각부터 다시 계산하므로 노트북이 꺼져 있던 동안도 따라잡는다.
// 돈: 실제 주문 없음. 한 번에 100만 원어치 샀다고 보고 원으로도 적는다 (%가 기준).

import { DEFAULT_COST, baselineRules, roundTripCostPct, simulate, summarizeTrades } from './backtest.mjs';
import { hasBacktest, rulesKeyOf } from './rules.mjs';

export const PAPER_MIN_TRADES = 20; // 모의 판정: 거래 20번 또는
export const PAPER_MIN_DAYS = 14; //    시작 뒤 2주 중 먼저 (주식 직원과 같은 기준)
export const WARMUP_BARS = 500; // 시작 시각 앞으로 지표 계산용 봉
export const PAPER_KRW_PER_TRADE = 1_000_000;
const DAY = 86400e3;

const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

// 이 직원의 '지금 규칙표'로 한 과거 시험 결과 (규칙표가 바뀌었으면 없음)
export function btOf(summary, m) {
  const s = summary?.kind === 'coin' ? summary.strategies?.[m.id] : null;
  return s && s.rules_key === rulesKeyOf(m.rules) ? s : null;
}
export const btVerdictOf = (summary, m) => btOf(summary, m)?.verdict?.verdict || null;
// 과거 시험을 새로 해야 하는 직원
export const staleMembers = (members, summary) => members.filter((m) => hasBacktest(m.rules) && !btOf(summary, m));

export const runKeyOf = (m) => `${rulesKeyOf(m.rules)}|${m.activatedAt || 0}`;

// 명부 맞추기. state.members[id] = { runKey, startAt, last(마지막 결과), ended }
// status: running 도는 중 · off 사장님이 끔 · ended 모의 탈락으로 꺼짐 · waiting 과거 시험 기다림 · rejected 과거 시험 탈락
export function syncRoster(state, members, btSummary, now = Date.now()) {
  const out = {};
  const status = {};
  const started = [];
  for (const m of members) {
    const old = state?.members?.[m.id];
    const same = old && old.runKey === runKeyOf(m);
    if (!m.active) { if (same) out[m.id] = old; status[m.id] = 'off'; continue; }
    if (same) { out[m.id] = old; status[m.id] = old.ended ? 'ended' : 'running'; continue; }
    const v = btVerdictOf(btSummary, m);
    if (hasBacktest(m.rules) && !v) { status[m.id] = 'waiting'; continue; }
    if (v === '탈락' && !m.control) { status[m.id] = 'rejected'; continue; }
    out[m.id] = { runKey: runKeyOf(m), startAt: now };
    status[m.id] = 'running';
    started.push(m.id);
  }
  return { state: { members: out }, status, started };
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
  const ready = byCount || (j.n > 0 && days >= PAPER_MIN_DAYS);
  if (!j.n) return { state: 'none', label: `거래 없음 (시작 뒤 ${days}일)`, days };
  if (!ready) return { state: 'pending', label: `판정 전 (거래 ${s.n}/${PAPER_MIN_TRADES} · ${days}/${PAPER_MIN_DAYS}일)`, days };
  if (j.first_half == null || j.second_half == null) return { state: 'pending', label: `판정 보류 — 앞·뒤 절반 중 한쪽에 거래 없음 (거래 ${s.n}/${PAPER_MIN_TRADES} · ${days}일)`, days };
  if (plus && baseMean != null && j.net_mean <= baseMean) return { state: 'plus', label: '플러스지만 아무 때나 산 대조군보다 못함 — 실전 후보 아님', days };
  if (plus && byCount && !btOk) return { state: 'plus', label: '모의는 플러스, 과거 시험 통과 전 — 실전 후보 아님', days };
  if (plus && byCount) return { state: 'pass', label: '통과 — 실전 후보 기준 충족 (사장님 승인 필요)', days };
  if (plus) return { state: 'plus', label: `플러스지만 거래 ${s.n}번 (${PAPER_MIN_TRADES}번 필요)`, days };
  return { state: 'fail', label: '탈락 — 비용 뺀 평균 또는 앞·뒤 절반이 0 이하', days };
}

// 직원 1명 계산. series: { BTC: 완성 봉[] } (시작 시각 앞 WARMUP_BARS 봉 포함)
export function paperMember(rules, series, { startAt, now = Date.now(), cost = DEFAULT_COST, holdHours = null, btOk = true }) {
  const trades = [];
  const open = [];
  const missing = [];
  const base = baselineRules(rules, holdHours); // 대조군 (보유시간은 과거 시험의 평균)
  const baseTrades = [];
  for (const sym of rules.coins) {
    const candles = series[sym];
    if (!candles?.length) { missing.push(`KRW-${sym}`); continue; }
    const r = simulate(rules, candles, { cost, symbol: sym, startAt });
    trades.push(...r.trades);
    if (r.open) open.push(r.open);
    if (base) {
      const b = simulate(base, candles, { cost, symbol: sym, startAt });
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
  return {
    ...s,
    won_sum: krw(s.sum),
    reasons,
    net_with_open: withOpen.net_mean,
    base_mean: baseMean,
    verdict: paperVerdict(s, { startAt, now, withOpen, baseMean, btOk }),
    missing,
    open: open.map((o) => ({ coin: `KRW-${o.symbol}`, entryAt: o.entryAt, entry: o.entry, last: o.last, net: r2(o.net) })),
    recent: [...trades].sort((a, b) => b.exitAt - a.exitAt).slice(0, 8)
      .map((t) => ({ coin: `KRW-${t.symbol}`, entryAt: t.entryAt, exitAt: t.exitAt, entry: t.entry, exit: t.exit, net: r2(t.net), reason: t.reason })),
  };
}

// 결과 파일 (data/coinpaper/summary.json → 디지스트 "0-4", 사이트 /coins)
export function paperSummary({ members, state, status, btSummary, madeAt, cost = DEFAULT_COST, note = '', problems = [] }) {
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
    status, // 모든 직원의 상태
  };
}
