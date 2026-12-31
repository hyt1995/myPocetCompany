// 팀장 세션용 업비트 미리 시험 (노트북 프로그램은 안 씀): node cointrade/worker/try-rules.mjs <후보.mjs> <빈 폴더>
// 후보.mjs: export default [{ id, rules }]. presets 에 넣기 전에 노트북과 같은 함수로 돌려 본다. 앞 기간 = 2023-12-20 전에 산 거래 (여기서 고르고 뒤 기간은 확인만).
// 키·주문·Firestore 없음, 업비트 공개 캔들만.
// SPLIT=2025-07-01 처럼 주면 앞·뒤 기간을 그 날로 나눈다 (기본 2023-12-20). 둘째 줄 = 100만 원씩 샀을 때 최근 12개월 월 손익(판 달 기준)·플러스 달·큰 거래 5번 몫.
// OVERLAP=<직원 id> 를 주면 그 직원(presets)과 '보유 코인·날' 겹침 비율도 (같은 베팅인지).
import { pathToFileURL } from 'node:url';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { backtestStrategy, summarizeTrades, DEFAULT_COST } = await import(`${R}/backtest.mjs`);
const { validateRules, daysOf } = await import(`${R}/rules.mjs`);
const { RULES_TRIED } = await import(`${R}/presets.mjs`);
const { getJson, upbitSource } = await import(`${R}/worker/src/candles.js`);
const { httpBuffer, httpJson, loadSeries, needsList } = await import(`${R}/worker/src/data.js`);

const cands = (await import(pathToFileURL(process.argv[2]).href)).default.map((c) => ({ ...c, rules: (() => { const v = validateRules(c.rules); if (!v.ok) throw new Error(`${c.id}: ${v.problems}`); return v.rules; })() }));
const dataDir = process.argv[3];
const now = Date.now(); const DAY = 86400e3; const SPLIT = process.env.SPLIT ? Date.parse(`${process.env.SPLIT}T00:00:00Z`) : Date.UTC(2023, 11, 20);
const { PRESETS } = await import(`${R}/presets.mjs`);
const ref = process.env.OVERLAP ? PRESETS.find((p) => p.id === process.env.OVERLAP) : null;
if (process.env.OVERLAP && !ref) throw new Error(`OVERLAP 직원 없음: ${process.env.OVERLAP}`);
if (ref) cands.push({ id: `(겹침 기준) ${ref.id}`, rules: validateRules(ref.rules).rules, ref: true });
const needs = needsList(cands, (m) => now - daysOf(m.rules) * DAY);
const { series, problems } = await loadSeries(needs, { dataDir, now, log: () => {}, getUpbit: upbitSource({ now, dataDir, getJsonFn: getJson, sleepMs: 120 }), getJson: httpJson, getBuffer: httpBuffer });
if (problems.length) console.log('자료 문제', problems);
const pc = (x) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x}`);
const won = (x) => `${x >= 0 ? '+' : ''}${Math.round(x / 1e4)}만`;
const heldDays = (trades) => { const set = new Set(); for (const t of trades) for (let d = Math.floor(t.entryAt / DAY); d <= Math.floor(Math.min(t.exitAt, now) / DAY); d += 1) set.add(`${t.symbol}:${d}`); return set; };
let refDays = null;
const out = [];
for (const c of [...cands].sort((a, b) => Number(Boolean(b.ref)) - Number(Boolean(a.ref)))) {
  const from = now - daysOf(c.rules) * DAY;
  const mine = Object.fromEntries(c.rules.coins.map((s) => [s, (series[c.rules.timeframe]?.[s] || []).filter((k) => k.time >= from)]));
  const r = backtestStrategy(c.rules, mine, { cost: DEFAULT_COST, tested: RULES_TRIED });
  const tAll = r.trades.map((t) => t.entryAt);
  const a = summarizeTrades(r.trades.filter((t) => t.entryAt < SPLIT), { from: Math.min(...tAll), to: SPLIT });
  const b = summarizeTrades(r.trades.filter((t) => t.entryAt >= SPLIT), { from: SPLIT, to: Math.max(...tAll) });
  const g = r.regimes;
  if (c.ref) { refDays = heldDays(r.trades); continue; }
  // 최근 12개월 월 손익 (100만 원씩, 판 달)
  const yearAgo = now - 365 * DAY; const recent = r.trades.filter((t) => t.exitAt >= yearAgo && t.exitAt <= now);
  const months = {}; for (const t of recent) { const k = new Date(t.exitAt + 9 * 3600e3).toISOString().slice(0, 7); months[k] = (months[k] || 0) + t.net * 1e4; }
  const total = recent.reduce((s2, t) => s2 + t.net * 1e4, 0);
  const top5 = [...recent].sort((p, q) => q.net - p.net).slice(0, 5).reduce((s2, t) => s2 + t.net * 1e4, 0);
  const mk = Object.keys(months).sort();
  const money = `  └ 최근12개월 ${recent.length}번 합 ${won(total)}원 · 월평균 ${won(total / 12)} · 플러스 달 ${mk.filter((k) => months[k] > 0).length}/12 · 큰 거래5번 ${won(top5)} | ${mk.map((k) => `${k.slice(2)} ${won(months[k])}`).join(' ')}`;
  let lap = '';
  if (refDays) { const mine = heldDays(r.trades); const same = [...mine].filter((k) => refDays.has(k)).length; lap = ` | 겹침 ${mine.size ? Math.round((same / mine.size) * 100) : 0}%`; }
  out.push(`${c.id}: 전체 ${r.n}번 ${pc(r.net_mean)}% (앞${pc(r.first_half)}/뒤${pc(r.second_half)}) 아무때나 ${pc(r.base_mean)} 최근1년 ${pc(r.recent_mean)}(${r.recent_n}) | 앞기간 ${a.n}번 ${pc(a.net_mean)} (${pc(a.first_half)}/${pc(a.second_half)}) | 뒤기간 ${b.n}번 ${pc(b.net_mean)} (${pc(b.first_half)}/${pc(b.second_half)}) | 21 ${pc(g.bull21.mean)}(${g.bull21.n}) 22 ${pc(g.bear22.mean)}(${g.bear22.n}) 23~ ${pc(g.after23.mean)}(${g.after23.n}) | 돈 ${r.hold?.rule_x} vs ${r.hold?.hold_x} 낙폭 ${r.hold?.rule_dd} | t ${r.luck?.t} | ${r.verdict.verdict} | 이유 ${JSON.stringify(r.reasons)}${lap}`, money);
}
console.log(out.join('\n'));
