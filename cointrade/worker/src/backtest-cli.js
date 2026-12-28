// 코인 전략 과거 시험 (노트북): npm run backtest — 보통은 mpc-coin 이 매일 05:20 + 전략이 바뀌면 바로 자식 프로세스로 띄운다.
//   --stale  지금 규칙표로 시험한 적 없는 직원만 (나머지 결과는 그대로 둠)
// 업비트 공개 캔들 + 공개 자료, 키·주문·Firestore·AI 없음. 결과: data/backtest/coin_summary.json

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COST, REGIMES, backtestStrategy, roundTripCostPct } from '../../backtest.mjs';
import { BT_VERSION, btOf, staleMembers } from '../../paper.mjs';
import { RULES_TRIED } from '../../presets.mjs';
import { daysOf, hasBacktest, rulesKeyOf, usesSurge } from '../../rules.mjs';
import { getJson, upbitSource } from './candles.js';
import { httpBuffer, httpJson, loadSeries, needsList, readJson, writeJson } from './data.js';
import { loadMembers } from './members.js';
import { DATA_DIR, files } from './paths.js';

const DAY = 86400e3;
export const kst = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

const pc = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}%`);
// 숫자 옆에 붙는 설명 한 줄 (디지스트 판정 칸·/coins)
export function detailOf(r) {
  const h = r.hold;
  return [
    ...(h ? [`돈 ${h.rule_x}배(최대 낙폭 ${Math.round(h.rule_dd)}%) vs 그냥 보유 ${h.hold_x}배(${Math.round(h.hold_dd)}%)`] : []),
    ...(r.regimes ? [REGIMES.map(([k, name]) => `${name} ${pc(r.regimes[k].mean)}(${r.regimes[k].n}번)`).join(' · ')] : []),
    ...(r.luck?.t != null ? [r.luck.ok ? `운으로 보기 어려움 (t ${r.luck.t} ≥ ${r.luck.need})` : `운일 수 있음 (t ${r.luck.t}, 필요 ${r.luck.need})`] : []),
  ].join(' · ');
}

function rowOf(m, r) {
  return {
    bt_v: BT_VERSION, regimes: r.regimes, hold: r.hold, luck: r.luck,
    name: m.name, group: m.group || '', control: Boolean(m.control), timeframe: m.rules.timeframe, version: m.rulesVersion || 1, rules_key: rulesKeyOf(m.rules),
    days: r.days, n: r.n, win_pct: r.win_pct, net_mean: r.net_mean, first_half: r.first_half, second_half: r.second_half, first_n: r.first_n, second_n: r.second_n,
    max_dd: r.max_dd, sum: r.sum, hold_h: r.hold_h, base_mean: r.base_mean, base_n: r.base_n, recent_mean: r.recent_mean, recent_n: r.recent_n,
    reasons: r.reasons, verdict: { ...r.verdict, why: `${r.verdict.why} · ${detailOf(r)}` },
    per_coin: Object.fromEntries(Object.entries(r.perSymbol).map(([c, x]) => [`KRW-${c}`, x.missing ? { n: 0, missing: true } : { n: x.n, net_mean: x.net_mean, win_pct: x.win_pct }])),
  };
}

// 예전 결과 중 남길 것: 지금 있는 직원 것만. 급증 전략 결과(surge-backtest-cli.js 가 씀)도 그대로 둔다
export function keptRows(old, members) {
  const out = {};
  for (const m of members) if (old?.strategies?.[m.id] && (hasBacktest(m.rules) || usesSurge(m.rules))) out[m.id] = old.strategies[m.id];
  return out;
}

export async function runBacktests({ stale = false, now = Date.now(), dataDir = DATA_DIR, cost = DEFAULT_COST, log = console.log, getUpbitJson = getJson, getBinance = httpJson, getBuffer = httpBuffer, sleepMs = 120 } = {}) {
  const f = files(dataDir);
  const members = loadMembers(dataDir);
  const old = readJson(f.backtest, null);
  const all = members.filter((m) => hasBacktest(m.rules));
  const todo = stale ? staleMembers(members, old) : all;
  if (!todo.length) return { n: 0, message: '새로 시험할 전략이 없어요' };
  const needs = needsList(todo, (m) => now - daysOf(m.rules) * DAY);
  const { series, problems } = await loadSeries(needs, { dataDir, now, log, getUpbit: upbitSource({ now, dataDir, getJsonFn: getUpbitJson, sleepMs }), getJson: getBinance, getBuffer });
  if (!Object.keys(series).length) throw new Error('업비트 캔들을 하나도 못 받았어요 (인터넷·업비트 상태 확인). 예전 결과는 그대로 둡니다.');
  const strategies = keptRows(old, members);
  for (const m of todo) {
    const from = now - daysOf(m.rules) * DAY;
    const mine = Object.fromEntries(m.rules.coins.map((c) => [c, (series[m.rules.timeframe]?.[c] || []).filter((k) => k.time >= from)]));
    const r = backtestStrategy(m.rules, mine, { cost, tested: RULES_TRIED });
    if (!r.days && btOf(old, m)) { log(`- ${m.name}: 이번에 자료를 못 받아 예전 결과를 그대로 둠`); continue; }
    strategies[m.id] = rowOf(m, r);
    log(`- ${m.name} v${m.rulesVersion || 1}: 거래 ${r.n} · 비용 뺀 평균 ${r.net_mean ?? '-'}% · 최근 1년 ${r.recent_mean ?? '-'}% · 아무 때나 ${r.base_mean ?? '-'}% → ${r.verdict.verdict}`);
  }
  writeJson(f.backtest, {
    kind: 'coin', made_at: kst(now), full_at: stale ? old?.full_at || 0 : now, source: '업비트 원화 마켓 공개 캔들',
    period_days: Math.max(...all.map((m) => daysOf(m.rules))), coins: [...new Set(all.flatMap((m) => m.rules.coins))].map((c) => `KRW-${c}`),
    fee_pct: cost.feePct, slip_pct: cost.slipPct, cost: Math.round(roundTripCostPct(cost) * 1000) / 1000, problems, strategies,
    survivor_bias: '지금 업비트에 있는 코인으로만 시험함 (그동안 상장 폐지된 코인이 빠져 실제보다 좋게 나옴)',
    ...(old?.surge ? { surge: old.surge } : {}),
  });
  return { n: todo.length, message: `전략 ${todo.length}개 시험 끝${problems.length ? ` · 자료 문제 ${problems.length}가지` : ''}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBacktests({ stale: process.argv.includes('--stale') })
    .then((r) => console.log(r.message))
    .catch((e) => { console.error('과거 시험 실패:', e.message); process.exit(1); });
}
