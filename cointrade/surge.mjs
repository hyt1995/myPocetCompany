// 거래대금이 갑자기 늘어난 코인 찾기 (업비트 원화 코인 전체). 순수 로직. 실행은 worker/src/surge-cli.js (5분마다).
// 현재가 한 번에 전체가 오므로 요청은 1개. 약 10분 전에 받아 둔 것과 비교한다.
// 발견한 시각(at)을 남기고, 모의매매는 그 시각 뒤에만 산다 (지표 surge_min) → 나중에 오른 것을 알고 산 셈이 되지 않는다.

const MIN = 60e3; const H = 3600e3; const DAY = 24 * H;
export const SURGE_X = 5; // 앞 하루 평균의 몇 배
export const SURGE_VALUE_KRW = 2e8; // 10분에 2억 원 이상 거래 (우리가 사고팔 만큼은 거래되는 것)
export const SURGE_UP_PCT = 1; // 그동안 값도 1% 넘게 오름 (떨어지며 거래가 터진 것은 뺌)
export const COOL_MS = 6 * H; // 계속 급증 중이면 새 신호로 치지 않는다
const BASE_AGE = [4 * MIN, 17 * MIN]; // 비교할 앞 시세의 나이. 노트북이 꺼졌다 켜지면 새로 모은다
const KEEP_MS = 60 * DAY;
export const SKIP = ['USDT', 'USDC', 'RLUSD', 'USD1', 'USDS', 'USDE'];
const r1 = (x) => Math.round(x * 10) / 10;

export function scanSurge(log, tickers, now) {
  const rows = (Array.isArray(tickers) ? tickers : []).filter((t) => /^KRW-/.test(t?.market) && t.trade_price > 0 && Number.isFinite(t.acc_trade_price) && Number.isFinite(t.acc_trade_price_24h));
  if (!rows.length) throw new Error('업비트 현재가 형식이 달라요');
  const snaps = (log.snaps || []).filter((s) => now - s.at <= BASE_AGE[1] && s.at < now);
  const base = snaps.filter((s) => now - s.at >= BASE_AGE[0]).sort((a, b) => Math.abs(now - a.at - 10 * MIN) - Math.abs(now - b.at - 10 * MIN))[0];
  const last = Object.fromEntries(Object.entries(log.last || {}).filter(([, at]) => now - at < COOL_MS));
  const fresh = [];
  // 하루 누적은 한국 09:00 에 0 으로 돌아간다 → 앞 시세가 09:00 전후 것이면 '09:00 부터 쌓인 것'으로 잰다 (09시 급등을 놓치지 않게)
  const day0 = Math.floor(now / DAY) * DAY;
  const fromOpen = base && base.at < day0 + MIN;
  const mins = base ? (now - (fromOpen ? day0 : base.at)) / MIN : 0;
  if (base && mins >= 4) {
    for (const t of rows) {
      const coin = t.market.slice(4);
      const b = base.v[coin];
      if (!b || SKIP.includes(coin)) continue;
      if (fromOpen && !(t.trade_timestamp >= day0)) continue; // 09:00 뒤 거래가 없어 아직 어제 누적
      const won = fromOpen ? t.acc_trade_price : t.acc_trade_price - b[0];
      const up = (t.trade_price / b[1] - 1) * 100;
      const usual = Math.max(t.acc_trade_price_24h - won, 0) / (1440 - mins); // 1분 평균
      const x = usual > 0 ? won / mins / usual : 999;
      if (won * (10 / mins) < SURGE_VALUE_KRW || up < SURGE_UP_PCT || x < SURGE_X) continue;
      if (!last[coin]) fresh.push({ at: now, coin, x: r1(Math.min(x, 999)), up: r1(up), won: Math.round(won), day: Number.isFinite(t.signed_change_rate) ? r1(t.signed_change_rate * 100) : null });
      last[coin] = now;
    }
  }
  snaps.push({ at: now, v: Object.fromEntries(rows.map((t) => [t.market.slice(4), [Math.round(t.acc_trade_price), t.trade_price]])) });
  return { log: { at: now, snaps, last, signals: [...(log.signals || []).filter((s) => now - s.at < KEEP_MS), ...fresh] }, fresh, total: rows.length, compared: Boolean(base) };
}

// 급증 전략이 볼 코인: 시작 뒤 발견된 것만. since = 첫 발견, until = 마지막 발견 + 살 수 있는 하루 + 최대 보유 + 여유 하루 (그 뒤 시세는 더 안 받는다)
export function surgeCoins(signals, { startAt, maxHoldHours }) {
  const m = new Map();
  for (const s of signals || []) {
    if (s.at < startAt) continue;
    const o = m.get(s.coin) || { symbol: s.coin, since: s.at, until: 0 };
    o.since = Math.min(o.since, s.at);
    o.until = Math.max(o.until, s.at + 2 * DAY + maxHoldHours * H);
    m.set(s.coin, o);
  }
  return [...m.values()];
}
