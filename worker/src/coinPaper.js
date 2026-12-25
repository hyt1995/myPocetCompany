// 코인 모의 직원 (업비트, '앞으로 시험') — 순수 로직, 외부 연결 없음. 실행은 coinpaper-cli.js (노트북, mpc-improve 가 매시간 띄움).
//
// 누가 직원이 되나 (DIRECTIVE §4 관문: [등록] → [과거 데이터 시험] → [모의]):
//   과거 시험(coin_summary.json) 판정이 '통과' 또는 '보류'(거래 100번이 안 됨)인 규칙표 + 과거 자료가 없는 뉴스형 + 비교용. 처음 본 시각이 시작 시각.
//   '탈락'은 시작하지 않는다 (이미 100번 넘게 져 본 것). 실전 후보는 과거 시험도 '통과'여야 한다 (뉴스형은 모의 성적만).
//   모의 판정이 '탈락'이면 그 성적을 남기고 자동으로 끈다 (비교용은 계속).
//   한 번 시작하면 판정(거래 20번 또는 시작 뒤 2주)까지 그대로 둔다 — 다음 날 과거 시험이 '탈락'으로 바뀌어도 멈추지 않고 표에 같이 적는다.
//   규칙표가 바뀌면(코드에서 숫자를 고치면) 새 버전으로 다시 시작한다 (예전 성적과 섞지 않음).
// 어떻게 사고파나: 과거 시험과 같은 함수(backtest.js simulate)를 시작 시각 뒤의 실제 업비트 봉에만 적용한다.
//   봉이 끝나면 확인 → 다음 봉 시가에 삼, 손절·익절은 봉 저가·고가, 같은 비용(수수료 0.05% + 체결 손해 0.05%, 한쪽).
//   시작 시각 앞의 봉은 지표 계산에만 쓴다. 미래 봉은 없으므로 과거 시험과 달리 '고를 수 없는' 숫자다.
//   계산은 매번 시작 시각부터 다시 하므로, 노트북이 꺼져 있던 동안의 봉도 켜면 같은 결과로 따라잡는다.
// 돈: 실제 주문 없음, 키 없음, Firestore·AI 안 씀. 한 번에 100만 원어치 샀다고 보고 원으로도 적는다 (%가 기준).

import { DEFAULT_COST, baselineRules, roundTripCostPct, simulate, summarizeTrades } from './backtest.js';
import { upbitMarketOf } from './coinPresets.js';
import { TIMEFRAME_MS } from './strategy.js';

export const PAPER_MIN_TRADES = 20; // 모의 판정: 거래 20번 또는
export const PAPER_MIN_DAYS = 14; //    시작 뒤 2주 중 먼저 (주식 직원과 같은 기준, improve/protocol.mjs VERDICT_MIN_*)
export const WARMUP_BARS = 500; // 시작 시각 앞으로 지표 계산용 봉 (EMA200 이 자리 잡게)
export const PAPER_KRW_PER_TRADE = 1_000_000;
const DAY = 86400e3;

const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

// 과거 시험 판정: '통과' | '보류' | '탈락' | null(결과 없음)
export const btVerdictOf = (coinSummary, id) => (coinSummary?.kind === 'coin' ? coinSummary.strategies?.[id]?.verdict?.verdict || null : null);

// 모의를 시작할 후보
export function eligiblePresets(presets, coinSummary) {
  return presets.filter((p) => p.noBacktest || ['통과', '보류'].includes(btVerdictOf(coinSummary, p.id)) || (p.control && btVerdictOf(coinSummary, p.id)));
}

// 과거 시험 요약 → 통과한 후보 규칙표만
export function passedPresets(presets, coinSummary) {
  if (!coinSummary || coinSummary.kind !== 'coin' || !coinSummary.strategies) return [];
  return presets.filter((p) => coinSummary.strategies[p.id]?.verdict?.verdict === '통과');
}

export const rulesKeyOf = (rules) => JSON.stringify(rules);

// 직원 명부 맞추기. state = { members: { [presetId]: { startAt, rulesKey, version, passedAt, btMadeAt } } }
// 통과한 규칙표 중 아직 없는 것 → 지금 시작. 규칙표가 바뀐 것 → 새 버전으로 다시 시작. 이미 시작한 것은 통과가 풀려도 그대로.
export function syncRoster(state, { presets, passed, btMadeAt = null, now = Date.now() }) {
  const members = { ...(state?.members || {}) };
  const byId = new Map(presets.map((p) => [p.id, p]));
  const started = [];
  for (const p of passed) {
    const key = rulesKeyOf(p.rules);
    const m = members[p.id];
    if (m && m.rulesKey === key) continue;
    members[p.id] = { startAt: now, rulesKey: key, version: (m?.version || 0) + 1, passedAt: now, btMadeAt };
    started.push(p.id);
  }
  // 코드에서 사라진 후보는 계산하지 않는다 (기록만 남김)
  for (const [id, m] of Object.entries(members)) if (!byId.has(id)) members[id] = { ...m, gone: true };
  return { state: { ...(state || {}), members }, started };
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

// 직원 1명 계산. series: { 'BTCUSDT': 완성 봉[] } (시작 시각 앞 WARMUP_BARS 봉 포함)
export function paperMember(preset, series, { startAt, now = Date.now(), cost = DEFAULT_COST, holdHours = null, btOk = true }) {
  const trades = [];
  const open = [];
  const missing = [];
  const base = baselineRules(preset.rules, holdHours); // 대조군 (보유시간은 과거 시험의 평균)
  const baseTrades = [];
  for (const sym of preset.rules.symbols || []) {
    const candles = series[sym];
    if (!candles?.length) { missing.push(upbitMarketOf(sym)); continue; }
    const r = simulate(preset.rules, candles, { cost, symbol: sym, startAt });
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
    open: open.map((o) => ({ coin: upbitMarketOf(o.symbol), entryAt: o.entryAt, entry: o.entry, last: o.last, net: r2(o.net) })),
    recent: [...trades].sort((a, b) => b.exitAt - a.exitAt).slice(0, 8)
      .map((t) => ({ coin: upbitMarketOf(t.symbol), entryAt: t.entryAt, exitAt: t.exitAt, entry: t.entry, exit: t.exit, net: r2(t.net), reason: t.reason })),
  };
}

// 이 직원 계산에 필요한 봉: (봉, 종목) → 시작 시각 앞 WARMUP_BARS 봉부터
export function candleNeeds(presets, members) {
  const need = new Map(); // `${tf}|${sym}` → since
  for (const p of presets) {
    const m = members[p.id];
    if (!m || m.gone || m.ended) continue;
    const tf = p.rules.timeframe;
    const since = m.startAt - WARMUP_BARS * TIMEFRAME_MS[tf];
    for (const sym of p.rules.symbols) {
      const k = `${tf}|${sym}`;
      need.set(k, Math.min(need.get(k) ?? Infinity, since));
    }
  }
  return [...need].map(([k, since]) => { const [timeframe, symbol] = k.split('|'); return { timeframe, symbol, since }; });
}

// 결과 파일 (worker/data/coinpaper/summary.json → mpc-improve 디지스트 "0-4")
export function paperSummary({ presets, state, results, coinSummary, madeAt, cost = DEFAULT_COST, note = '' }) {
  const bt = coinSummary?.strategies || {};
  return {
    kind: 'coin_paper',
    made_at: madeAt,
    source: '업비트 원화 마켓 공개 캔들 (주문 없음)',
    bt_made_at: coinSummary?.made_at || null,
    cost_pct: Math.round(roundTripCostPct(cost) * 1000) / 1000,
    krw_per_trade: PAPER_KRW_PER_TRADE,
    min_trades: PAPER_MIN_TRADES, min_days: PAPER_MIN_DAYS,
    note,
    members: presets
      .filter((p) => state.members?.[p.id] && !state.members[p.id].gone)
      .map((p) => {
        const m = state.members[p.id];
        const r = results[p.id] || m.ended?.result || null;
        return {
          id: p.id, name: p.name, group: p.group || '추세', control: Boolean(p.control), ended_at: m.ended?.at || null, timeframe: p.rules.timeframe, version: m.version, start_at: m.startAt,
          bt_verdict: bt[p.id]?.verdict?.verdict || null,
          ...(r ? {
            n: r.n, win_pct: r.win_pct, net_mean: r.net_mean, first_half: r.first_half, second_half: r.second_half, sum: r.sum, won_sum: r.won_sum, max_dd: r.max_dd,
            net_with_open: r.net_with_open, base_mean: r.base_mean,
            reasons: r.reasons, verdict: r.verdict, missing: r.missing, open: r.open, recent: r.recent,
          } : { n: 0, verdict: { state: 'none', label: '아직 계산 못 함' } }),
        };
      }),
  };
}
