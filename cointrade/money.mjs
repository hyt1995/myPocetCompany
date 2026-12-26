// 시장에 들어오는 돈: 비트코인 ETF 순유입, 스테이블코인 발행량. 순수 로직 (받기는 worker/src/money-data.js).
// 미래를 안 본다: at = 그 숫자를 알 수 있었던 시각 (넉넉히 늦게 잡음).
//   ETF: TFTC 공개 기록(원자료 SoSoValue·Farside). 미국 거래일 숫자가 다음 날 UTC 02:00·10:00 에 올라옴 → 다음 날 UTC 13:00 부터 안다고 본다.
//   스테이블코인: DefiLlama 하루 1개 → 26시간 뒤부터 안다고 본다.

const H = 3600e3;
export const ETF_URL = 'https://www.tftc.io/bitcoin-etf-flows/data.json';
export const STABLE_URL = 'https://stablecoins.llama.fi/stablecoincharts/all';

// → [{ at, date, v: 최근 거래일 5일 순유입 합(백만 달러) }]
export function etfRows(json) {
  const days = (json?.days || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d?.date) && typeof d.netFlowUsd === 'number' && Number.isFinite(d.netFlowUsd)).sort((a, b) => a.date.localeCompare(b.date));
  const out = [];
  for (let i = 4; i < days.length; i += 1) out.push({ at: Date.parse(`${days[i].date}T00:00:00Z`) + 37 * H, date: days[i].date, v: days.slice(i - 4, i + 1).reduce((s, d) => s + d.netFlowUsd, 0) / 1e6 });
  return out;
}

// → [{ at, date, v: 7일 동안 발행량 변화(%) }]
export function stableRows(json) {
  const days = (Array.isArray(json) ? json : []).map((d) => [Number(d?.date) * 1000, Number(d?.totalCirculatingUSD?.peggedUSD)]).filter(([t, v]) => t > 0 && v > 0).sort((a, b) => a[0] - b[0]);
  const by = new Map(days.map(([t, v]) => [Math.floor(t / (24 * H)), v]));
  return days.map(([t, v]) => { const b = by.get(Math.floor(t / (24 * H)) - 7); return b ? { at: t + 26 * H, date: new Date(t).toISOString().slice(0, 10), v: (v / b - 1) * 100 } : null; }).filter(Boolean);
}
