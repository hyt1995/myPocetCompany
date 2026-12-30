// 팀장 세션용 업비트 미리 시험 (노트북 프로그램은 안 씀): node cointrade/worker/try-rules.mjs <후보.mjs> <빈 폴더>
// 후보.mjs: export default [{ id, rules }]. presets 에 넣기 전에 노트북과 같은 함수로 돌려 본다. 앞 기간 = 2023-12-20 전에 산 거래 (여기서 고르고 뒤 기간은 확인만).
// 키·주문·Firestore 없음, 업비트 공개 캔들만.
import { pathToFileURL } from 'node:url';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { backtestStrategy, summarizeTrades, DEFAULT_COST } = await import(`${R}/backtest.mjs`);
const { validateRules, daysOf } = await import(`${R}/rules.mjs`);
const { RULES_TRIED } = await import(`${R}/presets.mjs`);
const { getJson, upbitSource } = await import(`${R}/worker/src/candles.js`);
const { httpBuffer, httpJson, loadSeries, needsList } = await import(`${R}/worker/src/data.js`);

const cands = (await import(pathToFileURL(process.argv[2]).href)).default.map((c) => ({ ...c, rules: (() => { const v = validateRules(c.rules); if (!v.ok) throw new Error(`${c.id}: ${v.problems}`); return v.rules; })() }));
const dataDir = process.argv[3];
const now = Date.now(); const DAY = 86400e3; const SPLIT = Date.UTC(2023, 11, 20);
const needs = needsList(cands, (m) => now - daysOf(m.rules) * DAY);
const { series, problems } = await loadSeries(needs, { dataDir, now, log: () => {}, getUpbit: upbitSource({ now, dataDir, getJsonFn: getJson, sleepMs: 120 }), getJson: httpJson, getBuffer: httpBuffer });
if (problems.length) console.log('자료 문제', problems);
const pc = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}`);
for (const c of cands) {
  const from = now - daysOf(c.rules) * DAY;
  const mine = Object.fromEntries(c.rules.coins.map((s) => [s, (series[c.rules.timeframe]?.[s] || []).filter((k) => k.time >= from)]));
  const r = backtestStrategy(c.rules, mine, { cost: DEFAULT_COST, tested: RULES_TRIED });
  const tAll = r.trades.map((t) => t.entryAt);
  const a = summarizeTrades(r.trades.filter((t) => t.entryAt < SPLIT), { from: Math.min(...tAll), to: SPLIT });
  const b = summarizeTrades(r.trades.filter((t) => t.entryAt >= SPLIT), { from: SPLIT, to: Math.max(...tAll) });
  const g = r.regimes;
  console.log(`${c.id}: 전체 ${r.n}번 ${pc(r.net_mean)}% (앞${pc(r.first_half)}/뒤${pc(r.second_half)}) 아무때나 ${pc(r.base_mean)} 최근1년 ${pc(r.recent_mean)}(${r.recent_n}) | 앞기간 ${a.n}번 ${pc(a.net_mean)} (${pc(a.first_half)}/${pc(a.second_half)}) | 뒤기간 ${b.n}번 ${pc(b.net_mean)} (${pc(b.first_half)}/${pc(b.second_half)}) | 21 ${pc(g.bull21.mean)}(${g.bull21.n}) 22 ${pc(g.bear22.mean)}(${g.bear22.n}) 23~ ${pc(g.after23.mean)}(${g.after23.n}) | 돈 ${r.hold?.rule_x} vs ${r.hold?.hold_x} 낙폭 ${r.hold?.rule_dd} | t ${r.luck?.t} | ${r.verdict.verdict} | 이유 ${JSON.stringify(r.reasons)}`);
}
