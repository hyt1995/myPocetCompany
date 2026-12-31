// 코인 전략용 자료 받기 (노트북). 업비트 봉 + 필요한 것만: 바이낸스 시장가 매수·펀딩비·큰손/개미 비율, 업비트 테더(김프), 비트코인 일봉.
// 전부 공개 자료, 키 없음. 받은 것은 cointrade/worker/data/ 에 두고 다음엔 모자란 것만. 바이낸스를 못 받으면 그 자료를 쓰는 직원만 안 산다.
//
// 큰손·개미: 바이낸스 API 는 최근 30일만 준다 → 지난 날은 공개 파일(data.binance.vision, 하루 1개 zip), 그 뒤는 API.

import { resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { addFeatures } from '../../features.mjs';
import { TIMEFRAME_MS, needsOf } from '../../rules.mjs';
import { loadMoney } from './money-data.js';
import { readJson, writeJson } from './store-json.js';

const H = 3600e3;
const DAY = 86400e3;
const SPOT = 'https://api.binance.com';
const FUT = 'https://fapi.binance.com';
const FILES = 'https://data.binance.vision/data/futures/um/daily/metrics';

export { readJson, writeJson };

// 파일 1개짜리 zip 풀기 (바이낸스 공개 파일)
export function unzipOne(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e -= 1;
  if (e < 0) throw new Error('zip 형식이 아니에요');
  const cd = buf.readUInt32LE(e + 16);
  const method = buf.readUInt16LE(cd + 10);
  const size = buf.readUInt32LE(cd + 20);
  const lh = buf.readUInt32LE(cd + 42);
  const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
  const body = buf.subarray(start, start + size);
  return (method === 0 ? body : inflateRawSync(body)).toString('utf8');
}

// 하루 파일 → 1시간마다 1줄 [알 수 있는 시각, 큰손 비율, 개미 비율, 미결제약정]. 5분 늦게 안다고 본다.
export function parseMetrics(csv) {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines[0].split(',');
  const at = (k) => head.indexOf(k);
  const [t, top, all, oi] = ['create_time', 'sum_toptrader_long_short_ratio', 'count_long_short_ratio', 'sum_open_interest'].map(at);
  if ([t, top, all, oi].some((i) => i < 0)) throw new Error('바이낸스 파일 칸 이름이 달라요');
  const rows = lines.slice(1).map((l) => l.split(',')).map((r) => [Date.parse(`${r[t].trim().replace(' ', 'T')}Z`), Number(r[top]) || null, Number(r[all]) || null, Number(r[oi]) || null]).filter((r) => Number.isFinite(r[0]));
  const byHour = new Map();
  for (const r of rows.sort((a, b) => a[0] - b[0])) { const h = Math.floor(r[0] / H); if (!byHour.has(h)) byHour.set(h, r); }
  return [...byHour.values()].map(([ms, ...v]) => [ms + 5 * 60e3, ...v]);
}

export async function httpJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (res.status === 429 || res.status === 418) throw new Error('바이낸스가 요청이 많다고 해요');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
export async function httpBuffer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// 시장가 매수: [봉 시각, 종가, 거래대금, 시장가 매수 대금]. 끝난 봉만 저장
export async function fetchFlow(symbol, timeframe, { since, now, have = [], getJson = httpJson }) {
  const tf = TIMEFRAME_MS[timeframe];
  const rows = new Map(have.map((r) => [r[0], r]));
  const pull = async (from, to) => {
    for (let t = from, guard = 0; t < to && guard < 400; guard += 1) {
      const part = await getJson(`${SPOT}/api/v3/klines?symbol=${symbol}&interval=${timeframe}&startTime=${t}&limit=1000`);
      if (!part.length) break;
      for (const k of part) if (k[6] < now) rows.set(k[0], [k[0], Number(k[4]), Number(k[7]), Number(k[10])]);
      if (part.length < 1000) break;
      t = part.at(-1)[0] + tf;
    }
  };
  const first = have[0]?.[0] ?? Infinity;
  if (first > since + tf) await pull(since, Math.min(first, now));
  if (have.length) { const last = have.at(-1)[0] + tf; if (last + tf <= now) await pull(last, now); }
  return [...rows.values()].sort((a, b) => a[0] - b[0]);
}

export async function fetchFunding(symbol, { since, now, have = [], getJson = httpJson }) {
  const rows = new Map(have.map((r) => [r[0], r]));
  const from = have.length && have[0][0] <= since + 2 * DAY ? have.at(-1)[0] + 1 : since;
  if (now - (have.at(-1)?.[0] ?? 0) < H && from > since) return have;
  for (let t = from, guard = 0; t < now && guard < 50; guard += 1) {
    const part = await getJson(`${FUT}/fapi/v1/fundingRate?symbol=${symbol}&startTime=${t}&limit=1000`);
    for (const r of part) rows.set(r.fundingTime, [r.fundingTime, Number(r.fundingRate)]);
    if (part.length < 1000) break;
    t = part.at(-1).fundingTime + 1;
  }
  return [...rows.values()].sort((a, b) => a[0] - b[0]);
}

// 큰손·개미. store = { days: { '2026-01-01': 1|0 }, rows: [...], api: [...] }. deadline 이 지나면 그만두고 다음에 이어 받는다.
export async function fetchDerivs(symbol, { since, now, store = {}, getJson = httpJson, getBuffer = httpBuffer, deadline = Infinity, parallel = 8, clock = Date.now }) {
  const days = { ...(store.days || {}) };
  const rows = [...(store.rows || [])];
  const want = [];
  for (let t = Math.floor(now / DAY) * DAY - DAY; t >= since; t -= DAY) { const d = new Date(t).toISOString().slice(0, 10); if (days[d] == null) want.push(d); }
  let failed = 0;
  for (let i = 0; i < want.length && clock() < deadline && failed < 10; i += parallel) {
    await Promise.all(want.slice(i, i + parallel).map(async (d) => {
      try {
        const buf = await getBuffer(`${FILES}/${symbol}/${symbol}-metrics-${d}.zip`);
        if (buf) { rows.push(...parseMetrics(unzipOne(buf))); days[d] = 1; }
        else if (now - Date.parse(`${d}T00:00:00Z`) > 4 * DAY) days[d] = 0; // 아직 안 올라온 최근 날은 다음에 다시
      } catch { failed += 1; }
    }));
  }
  rows.sort((a, b) => a[0] - b[0]);
  let api = store.api || [];
  let apiError = '';
  if (now - (api.at(-1)?.[0] ?? 0) >= H) try {
    const get = (path) => getJson(`${FUT}/futures/data/${path}?symbol=${symbol}&period=1h&limit=500`);
    const [top, all, oi] = await Promise.all([get('topLongShortPositionRatio'), get('globalLongShortAccountRatio'), get('openInterestHist')]);
    const m = new Map();
    const put = (list, i, key) => list.forEach((r) => { const t = Number(r.timestamp); if (!m.has(t)) m.set(t, [t + H, null, null, null]); m.get(t)[i] = Number(r[key]) || null; });
    put(top, 1, 'longShortRatio'); put(all, 2, 'longShortRatio'); put(oi, 3, 'sumOpenInterest');
    api = [...m.values()].filter((r) => r[0] <= now + H).sort((a, b) => a[0] - b[0]); // 시각이 구간 시작인지 끝인지 몰라 1시간 늦게 안다고 본다
  } catch (e) { apiError = e.message; } // 지난 파일로 받은 것은 살린다
  // 최근 4일 파일은 바이낸스가 아직 안 올렸을 수 있다 → 그 사이는 API(최근 500시간)로 채우므로 '남음'으로 세지 않는다 (12/31: 매번 '1일치 남음'이 자료 문제로 뜨던 것)
  return { days, rows, api, missing: want.filter((d) => days[d] == null && now - Date.parse(`${d}T00:00:00Z`) > 4 * DAY).length, failed, apiError };
}
export function derivRows(store) {
  const last = store.rows?.at(-1)?.[0] ?? -Infinity;
  return [...(store.rows || []), ...(store.api || []).filter((r) => r[0] > last)].map(([at, top, all, oi]) => ({ at, top, all, oi }));
}

// 한꺼번에: needs = [{ timeframe, symbol, since, uses: { flow: 언제부터, ... } }] → { timeframe: { symbol: 자료 붙은 봉 } }
//   getUpbit(symbol, timeframe, since) → 끝난 업비트 봉. news = 뉴스 기록.
export async function loadSeries(needs, { dataDir, now, getUpbit, getJson = httpJson, getBuffer = httpBuffer, news = [], surge = [], budgetMs = 8 * 60e3, log = console.log }) {
  const dir = resolve(dataDir, 'binance');
  const deadline = Date.now() + budgetMs;
  const out = {};
  const problems = new Map(); // 같은 종류 오류는 한 줄로
  const attempt = async (what, sym, fn, dflt) => {
    try { return await fn(); } catch (e) { const k = `${what}: ${e.message}`; problems.set(k, [...(problems.get(k) || []), sym]); return dflt; }
  };
  const from = (list, u) => Math.min(...list.map((n) => n.uses[u] ?? Infinity)); // 안 쓰면 Infinity
  const btcFrom = from(needs, 'btc');
  const btc = Number.isFinite(btcFrom) ? await attempt('비트코인 일봉', 'BTC', () => getUpbit('BTC', '1d', btcFrom - 210 * DAY), null) : null;
  let money = {};
  if (needs.some((n) => n.uses.etf != null || n.uses.stable != null)) {
    money = await loadMoney({ dataDir, now, getJson });
    for (const p of money.problems) problems.set(p, ['BTC']);
  }
  const usdt = {};
  for (const tf of new Set(needs.filter((n) => n.uses.kimchi).map((n) => n.timeframe))) {
    const since = from(needs.filter((n) => n.timeframe === tf), 'kimchi');
    const c = await attempt('테더 원화', 'USDT', () => getUpbit('USDT', tf, since), []);
    usdt[tf] = new Map(c.map((k) => [k.time, k.close]));
  }
  const perSym = {};
  for (const sym of new Set(needs.map((n) => n.symbol))) {
    const mine = needs.filter((n) => n.symbol === sym);
    const s = (perSym[sym] = {});
    const fundingFrom = from(mine, 'funding');
    if (Number.isFinite(fundingFrom)) {
      const p = resolve(dir, `${sym}USDT_funding.json`);
      const have = readJson(p, []);
      const rows = await attempt('펀딩비', sym, () => fetchFunding(`${sym}USDT`, { since: fundingFrom, now, have, getJson }), have);
      if (rows !== have) writeJson(p, rows);
      s.funding = rows.map(([at, rate]) => ({ at, rate }));
    }
    const derivsFrom = from(mine, 'derivs');
    if (Number.isFinite(derivsFrom)) {
      const p = resolve(dir, `${sym}USDT_derivs.json`);
      const have = readJson(p, {});
      const st = await attempt('큰손·개미', sym, () => fetchDerivs(`${sym}USDT`, { since: derivsFrom, now, store: have, getJson, getBuffer, deadline }), have);
      if (st !== have) writeJson(p, { days: st.days, rows: st.rows, api: st.api });
      if (st.apiError) problems.set(`큰손·개미 최근: ${st.apiError}`, [...(problems.get(`큰손·개미 최근: ${st.apiError}`) || []), sym]);
      if (st.missing) problems.set(`큰손·개미 지난 파일 ${st.missing}일치 남음 (다음에 이어 받음)`, [...(problems.get(`큰손·개미 지난 파일 ${st.missing}일치 남음 (다음에 이어 받음)`) || []), sym]);
      s.derivs = derivRows(st);
    }
  }
  for (const { timeframe: tf, symbol: sym, since, until, uses: u } of needs) {
    const candles = await attempt(`업비트 ${tf} 봉`, sym, () => getUpbit(sym, tf, since, until), null);
    if (!candles?.length) continue;
    let flow = null;
    const flowFrom = Math.min(u.flow ?? Infinity, u.kimchi ?? Infinity);
    if (Number.isFinite(flowFrom)) {
      const p = resolve(dir, `${sym}USDT_${tf}.json`);
      const have = readJson(p, []);
      const rows = await attempt(`시장가 매수 ${tf}`, sym, () => fetchFlow(`${sym}USDT`, tf, { since: flowFrom, now, have, getJson }), have);
      if (rows.length !== have.length) writeJson(p, rows);
      flow = new Map(rows.map(([t, close, qv, tbq]) => [t, { close, qv, tbq }]));
    }
    const mineNews = u.news ? news.filter((n) => n.coin === sym || n.coin === 'ALL') : null;
    (out[tf] ||= {})[sym] = addFeatures(candles, tf, { flow, derivs: perSym[sym].derivs, funding: perSym[sym].funding, usdt: usdt[tf], btc, news: mineNews, surge: u.surge != null ? surge.filter((s) => s.coin === sym) : null, etf: u.etf != null ? money.etf : null, stable: u.stable != null ? money.stable : null });
  }
  for (const [k, syms] of problems) log(`자료 문제 — ${k} (${syms.length > 6 ? `${syms.length}개 코인` : syms.join(', ')})`);
  return { series: out, problems: [...problems].map(([k, s]) => `${k} (${s.length}개)`) };
}

// 규칙표들 → 필요한 자료 목록 (봉·코인마다 하나로 합침). sinceOf(직원) 은 그 직원에게 필요한 가장 이른 시각
// coinsOf(직원) → [{ symbol, since?, until? }]: 코인마다 필요한 기간이 다르면 (급증 코인)
export function needsList(list, sinceOf, coinsOf = (p) => p.rules.coins.map((symbol) => ({ symbol }))) {
  const m = new Map();
  for (const p of list) for (const { symbol, since: from = -Infinity, until = Infinity } of coinsOf(p)) {
    const k = `${p.rules.timeframe}|${symbol}`;
    const n = m.get(k) || { timeframe: p.rules.timeframe, symbol, since: Infinity, until: -Infinity, uses: {} };
    const since = Math.max(sinceOf(p), from);
    n.until = Math.max(n.until, until);
    n.since = Math.min(n.since, since);
    for (const u of needsOf(p.rules)) n.uses[u] = Math.min(n.uses[u] ?? Infinity, since); // 자료마다 그걸 쓰는 직원의 기간만
    m.set(k, n);
  }
  return [...m.values()];
}
