// 업비트 공개 캔들 (키 없음). 받은 것은 data/candles/ 에 저장해 두고 다음엔 모자란 것만 받는다.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { TIMEFRAME_MS } from '../../rules.mjs';

// 업비트 캔들 주소 (봉 → 경로)
const UPBIT_PATH = { '1m': 'minutes/1', '5m': 'minutes/5', '15m': 'minutes/15', '1h': 'minutes/60', '4h': 'minutes/240', '1d': 'days' };

// 업비트 응답(최신이 앞) → 시간순 봉
//   withValue: 거래대금(원)도 (급증 과거 시험). 다른 저장 파일은 커지지 않게 기본은 뺀다
export function upbitRowsToCandles(rows, withValue = false) {
  return (rows || [])
    .map((r) => ({
      time: Date.parse(`${r.candle_date_time_utc}Z`),
      open: Number(r.opening_price), high: Number(r.high_price), low: Number(r.low_price), close: Number(r.trade_price),
      volume: Number(r.candle_acc_trade_volume),
      ...(withValue ? { value: Number(r.candle_acc_trade_price) || 0 } : {}),
    }))
    .filter((c) => Number.isFinite(c.time) && c.open > 0 && c.close > 0)
    .sort((a, b) => a.time - b.time);
}

// 기간만큼 거꾸로 200개씩 받는다. getJson(url) 은 주입 (테스트는 가짜).
export async function fetchUpbitCandles(market, timeframe, { since, until = Date.now(), getJson, have = [], sleepMs = 120, withValue = false }) {
  const path = UPBIT_PATH[timeframe];
  if (!path) throw new Error(`업비트에 없는 봉: ${timeframe}`);
  const byTime = new Map(have.map((c) => [c.time, c]));
  // 이미 있는 것의 가장 최근 뒤부터 지금까지 + 가장 오래된 앞부터 since 까지
  const ranges = [];
  if (!have.length) ranges.push([since, until]);
  else {
    const first = have[0].time; const last = have.at(-1).time;
    if (last + TIMEFRAME_MS[timeframe] < until) ranges.push([last, until]);
    if (first > since + 12 * TIMEFRAME_MS[timeframe]) ranges.push([since, first]);
  }
  for (const [from, to] of ranges) {
    let cursor = to;
    for (let guard = 0; guard < 2000; guard += 1) {
      const url = `https://api.upbit.com/v1/candles/${path}?market=${encodeURIComponent(market)}&count=200&to=${encodeURIComponent(new Date(cursor).toISOString().slice(0, 19) + 'Z')}`;
      const part = upbitRowsToCandles(await getJson(url), withValue);
      if (!part.length) break;
      for (const c of part) byTime.set(c.time, c);
      const oldest = part[0].time;
      if (oldest <= from || oldest >= cursor) break;
      cursor = oldest;
      if (sleepMs) await new Promise((r) => setTimeout(r, sleepMs)); // 업비트 캔들 요청 한도(초당 10번) 아래로
    }
  }
  return [...byTime.values()].filter((c) => c.time >= since).sort((a, b) => a.time - b.time);
}

// 아직 안 끝난 마지막 봉은 뺀다 (지표는 완성된 봉만)
export function dropOpenCandle(candles, timeframe, now = Date.now()) {
  const last = candles.at(-1);
  return last && last.time + TIMEFRAME_MS[timeframe] > now ? candles.slice(0, -1) : candles;
}

export async function getJson(url) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error(`업비트 HTTP ${res.status}`);
    return res.json();
  }
  throw new Error('업비트 요청이 너무 많다고 해요 (429) — 잠시 뒤 다시');
}

// 업비트 봉 (저장 파일 + 모자란 것만). 끝난 봉만 돌려준다. 같은 실행 안에서는 한 번만 받는다. 저장 파일은 줄이지 않는다.
export function upbitSource({ now, dataDir, getJsonFn = getJson, sleepMs = 120 }) {
  const memo = new Map();
  return async (symbol, timeframe, since, until = Infinity) => { // until: 이 뒤의 시세는 필요 없음 (지난 급증 코인)
    const key = `${symbol}|${timeframe}`;
    const old = memo.get(key);
    if (old && old.since <= since && old.until >= until) return old.all.filter((c) => c.time >= since);
    const file = resolve(dataDir, 'candles', `KRW-${symbol}_${timeframe}.json`);
    const cached = loadCache(file);
    const have = cached.filter((c) => c.time >= since);
    const fresh = await fetchUpbitCandles(`KRW-${symbol}`, timeframe, { since, until: Math.min(now, until), getJson: getJsonFn, have, sleepMs });
    const m = new Map([...cached, ...fresh].map((c) => [c.time, c]));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify([...m.values()].sort((x, y) => x.time - y.time)));
    const all = dropOpenCandle(fresh, timeframe, now);
    memo.set(key, { since, until, all });
    return all;
  };
}

function loadCache(path) {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []; } catch { return []; }
}
