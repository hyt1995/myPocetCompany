// 토스증권 Open API (Node). day-trader-skill-kr(MIT) 의 krcommon/toss.py 를 그대로 옮겼다:
// OAuth2 client credentials 토큰(만료 5분 전 갱신, 파일 캐시), 그룹별 초당 호출 간격, 401 이면 토큰 다시, 429 면 기다렸다 다시.
// 주문(POST /api/v1/orders)은 사장님이 서명한 명령에서만 부른다 (index.js 의 runLiveOrder).

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const BASE = 'https://openapi.tossinvest.com';
const UA = 'mpc-stock/1.0 (personal trading program)';
// STOCK = 종목 정보·유의사항 (위험 점검)
const TPS = { MARKET_DATA_CHART: 16, AUTH: 4, STOCK: 4, MARKET_INFO: 2, MARKET_DATA: 12, ACCOUNT: 0.8, ASSET: 4, ORDER: 2, ORDER_HISTORY: 4, ORDER_INFO: 2, STOCK_TRADING_TREND: 2 };
const MAX_RETRY = 4;
const TOKEN_MARGIN_S = 300;

export class TossError extends Error {
  constructor(message, status = null, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errDoc = (text) => {
  try {
    return JSON.parse(text)?.error || {};
  } catch {
    return {};
  }
};
const errText = (text) => {
  const e = errDoc(text);
  return e.code || e.message ? `${e.code || ''} ${e.message || ''}`.trim() : String(text || '').slice(0, 200);
};

export function createToss({ clientId, clientSecret, tokenPath, fetchImpl = fetch, now = () => Date.now() / 1000, wait = sleep }) {
  let token = null;
  const last = {};
  let accountSeq = null;
  const barCache = { date: null, map: new Map() };

  function loadToken() {
    if (token && token.expires_at - now() > TOKEN_MARGIN_S) return token;
    if (tokenPath && existsSync(tokenPath)) {
      try {
        const t = JSON.parse(readFileSync(tokenPath, 'utf8'));
        if (t.access_token && t.expires_at - now() > TOKEN_MARGIN_S) return (token = t);
      } catch {
        /* 새로 받는다 */
      }
    }
    return null;
  }

  async function throttle(group) {
    const gap = 1000 / (TPS[group] || 4);
    const t = Date.now();
    if (last[group] && t - last[group] < gap) await wait(gap - (t - last[group]));
    last[group] = Date.now();
  }

  async function issueToken() {
    if (!clientId || !clientSecret) throw new TossError('토스증권 키(TOSS_CLIENT_ID, TOSS_CLIENT_SECRET)가 없어요.');
    await throttle('AUTH');
    const res = await fetchImpl(`${BASE}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': UA },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    if (res.status === 403) throw new TossError('토큰 발급이 막혔어요 (403). 토스증권 설정 > Open API > 허용 IP 에 이 노트북 공인 IP 를 등록했는지 확인하세요.', 403);
    if (res.status !== 200) throw new TossError(`토큰 발급 실패 (HTTP ${res.status}): ${errText(text)}`, res.status);
    const doc = JSON.parse(text);
    token = { access_token: doc.access_token, expires_at: now() + Number(doc.expires_in || 3600) };
    if (tokenPath) {
      try {
        mkdirSync(dirname(tokenPath), { recursive: true });
        writeFileSync(tokenPath, JSON.stringify(token));
        chmodSync(tokenPath, 0o600);
      } catch {
        /* 캐시 못 써도 괜찮다 */
      }
    }
    return token;
  }

  async function request(method, path, { params, body, group = 'MARKET_DATA', headers = {} } = {}) {
    const q = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString() : '';
    const url = `${BASE}${path}${q ? `?${q}` : ''}`;
    let refreshed = false;
    for (let attempt = 0; attempt <= MAX_RETRY; attempt += 1) {
      await throttle(group);
      const tok = loadToken() || (await issueToken());
      const res = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${tok.access_token}`,
          Accept: 'application/json',
          'User-Agent': UA,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      const text = await res.text();
      if (res.status === 200) {
        const doc = JSON.parse(text);
        return doc && typeof doc === 'object' && 'result' in doc ? doc.result : doc;
      }
      if (res.status === 401 && !refreshed) {
        token = null;
        await issueToken();
        refreshed = true;
        continue;
      }
      // 주문(POST)은 같은 요청을 다시 보내지 않는다 (중복 주문 방지). clientOrderId 가 있어도 조심.
      if (method === 'GET' && res.status === 429 && attempt < MAX_RETRY) {
        const ra = Number(res.headers.get('retry-after'));
        await wait(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2 ** attempt * 1000 + Math.random() * 500);
        continue;
      }
      if (method === 'GET' && res.status >= 500 && attempt < 2 && errDoc(text).code !== 'maintenance') {
        await wait(1000 * (attempt + 1));
        continue;
      }
      if (res.status === 403) throw new TossError(`토스증권이 호출을 막았어요 (403 ${errDoc(text).code || ''}). 허용 IP·권한을 확인하세요.`, 403, errDoc(text).code);
      throw new TossError(`토스증권 ${path} HTTP ${res.status}: ${errText(text)}`, res.status, errDoc(text).code);
    }
    throw new TossError(`토스증권 호출 한도 초과가 계속돼요 (${path}).`, 429);
  }

  const num = (x) => {
    const n = Number(String(x ?? '').replace(/,/g, ''));
    return Number.isFinite(n) && x !== null && x !== '' ? n : null;
  };

  async function account() {
    if (accountSeq != null) return accountSeq;
    const list = (await request('GET', '/api/v1/accounts', { group: 'ACCOUNT' })) || [];
    const acc = list.find((a) => a.accountType === 'BROKERAGE') || list[0];
    if (!acc) throw new TossError('토스증권 계좌를 찾지 못했어요 (종합매매 계좌가 있어야 해요).');
    accountSeq = acc.accountSeq;
    return accountSeq;
  }
  const accHeader = async () => ({ 'X-Tossinvest-Account': String(await account()) });

  return {
    // 현재가: Map(symbol → { price, base }) — base(전일 종가)는 응답에 있으면
    async prices(symbols) {
      const out = new Map();
      const list = [...new Set(symbols)];
      for (let i = 0; i < list.length; i += 200) {
        const rows = (await request('GET', '/api/v1/prices', { params: { symbols: list.slice(i, i + 200).join(',') } })) || [];
        for (const q of rows) {
          const price = num(q.lastPrice);
          const base = num(q.basePrice ?? q.previousClosePrice ?? q.prevClosePrice ?? q.referencePrice);
          if (q.symbol && price) out.set(String(q.symbol), { price, base, ts: q.timestamp || null });
        }
      }
      return out;
    },
    // 전일 종가: 일봉 중 오늘보다 앞선 가장 최근 봉의 종가 (현재가 응답에 전일 종가가 없을 때)
    async prevClose(symbol, todayDate) {
      const res = (await request('GET', '/api/v1/candles', { params: { symbol, interval: '1d', count: 3, adjusted: 'true' }, group: 'MARKET_DATA_CHART' })) || {};
      for (const c of res.candles || []) {
        const day = String(c.timestamp || '').slice(0, 10);
        if (day && day < todayDate) return num(c.closePrice);
      }
      return null;
    },
    // 오늘 1분봉 (시가 범위 돌파용): [{ t: 봉 시작 유닉스 초, o, h, l, c, v }] 오래된 것부터.
    // day-trader-skill-kr krcommon/bars.py 처럼 받은 봉은 메모리에 쌓고, 끝난 지 60초 지난 봉까지는 다시 받지 않는다
    // (5분마다 종목당 보통 1번 호출, 처음엔 최대 3쪽). 날이 바뀌면 비운다. 파일·Firestore 에는 안 쓴다.
    async minuteBars(symbol, dateStr, nowMs = Date.now()) {
      if (barCache.date !== dateStr) {
        barCache.date = dateStr;
        barCache.map = new Map();
      }
      let c = barCache.map.get(symbol);
      if (!c) barCache.map.set(symbol, (c = { rows: new Map(), settled: null }));
      const d0 = (Date.parse(`${dateStr}T00:00:00Z`) - 9 * 3600_000) / 1000;
      const keepFrom = d0 + (9 * 60 + 1) * 60; // 봉 끝 시각 09:01 ~ 15:20
      const keepTo = d0 + (15 * 60 + 20) * 60;
      const stop = c.settled ?? keepFrom;
      const gapMin = Math.ceil((Math.floor(nowMs / 1000) - stop) / 60) + 3;
      let before = null;
      for (let page = 0; page < 4; page += 1) {
        const res = (await request('GET', '/api/v1/candles', { params: { symbol, interval: '1m', count: Math.max(5, Math.min(200, gapMin)), before, adjusted: 'true' }, group: 'MARKET_DATA_CHART' })) || {};
        const list = res.candles || [];
        let oldest = null;
        for (const k of list) {
          const end = Date.parse(String(k.timestamp || '')) / 1000;
          const o = num(k.openPrice);
          const h = num(k.highPrice);
          const l = num(k.lowPrice);
          const cl = num(k.closePrice);
          if (!Number.isFinite(end) || !o || !h || !l || !cl) continue;
          oldest = oldest == null ? end : Math.min(oldest, end);
          if (end < keepFrom || end > keepTo) continue;
          c.rows.set(end, { t: end - 60, o, h, l, c: cl, v: num(k.volume) || 0 });
        }
        if (!list.length || !res.nextBefore || oldest == null || oldest <= stop) break;
        if (before && String(res.nextBefore) >= String(before)) break; // 커서가 과거로 안 가면 멈춤
        before = res.nextBefore;
      }
      const settledNow = Math.floor(nowMs / 1000) - 60;
      const ends = [...c.rows.keys()].filter((e) => e <= settledNow);
      if (ends.length) c.settled = Math.max(c.settled ?? 0, Math.max(...ends));
      return [...c.rows.keys()].sort((a, b) => a - b).map((e) => c.rows.get(e));
    },
    // 위험 점검용 (day-trader-skill-kr krcommon/toss.py 의 stocks()·warnings() 그대로): 종목 정보 Map(symbol → 토스 종목 정보)
    async stockInfo(symbols) {
      const out = new Map();
      const list = [...new Set(symbols)];
      for (let i = 0; i < list.length; i += 200) {
        const rows = (await request('GET', '/api/v1/stocks', { params: { symbols: list.slice(i, i + 200).join(',') }, group: 'STOCK' })) || [];
        for (const s of Array.isArray(rows) ? rows : []) if (s?.symbol) out.set(String(s.symbol), s);
      }
      return out;
    },
    // 종목별 투자자 매매동향 (2026-12-24): 오늘 잠정치의 외국인·기관 순매수 수량. 장중엔 이 둘만 채워진다(개인·세부는 null).
    // { date, updatedAt, foreignNet, instNet } | null (오늘 기록이 없으면 null)
    async investorToday(symbol, todayDate) {
      const res = (await request('GET', `/api/v1/stocks/${encodeURIComponent(symbol)}/investor-trading`, { params: { count: 1 }, group: 'STOCK_TRADING_TREND' })) || {};
      const r = (res.records || [])[0];
      if (!r || String(r.date || '').slice(0, 10) !== todayDate) return null;
      const n = (x) => (x == null || x === '' ? null : Number(x));
      return { date: todayDate, updatedAt: r.updatedAt || null, foreignNet: n(r.foreigner?.netBuyVolume), instNet: n(r.institution?.netBuyVolume) };
    },
    // 매수 유의사항 [{ warningType, startDate, endDate, exchange }] (투자경고·단기과열·VI 발동 중 등)
    async warnings(symbol) {
      const rows = await request('GET', `/api/v1/stocks/${encodeURIComponent(symbol)}/warnings`, { group: 'STOCK' });
      return Array.isArray(rows) ? rows : [];
    },
    // 오늘 장 운영 (토스 장 운영 정보). { date, open, startMin, endMin }
    async today(dateStr) {
      const res = (await request('GET', '/api/v1/market-calendar/KR', { params: { date: dateStr }, group: 'MARKET_INFO' })) || {};
      const days = ['previousBusinessDay', 'today', 'nextBusinessDay'].map((k) => res[k]).filter(Boolean);
      const day = days.find((d) => d.date === dateStr);
      const reg = day?.integrated?.regularMarket;
      if (!reg) {
        // 응답에 오늘이 없고 전·다음 영업일 사이면 휴장, 아니면 평일 기본값으로 본다
        const prev = res.previousBusinessDay?.date;
        const next = res.nextBusinessDay?.date;
        if (day || (prev && next && prev < dateStr && dateStr < next)) return { date: dateStr, open: false };
        return { date: dateStr, open: null };
      }
      const hm = (iso) => {
        const m = /T(\d\d):(\d\d)/.exec(iso || '');
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
      };
      return { date: dateStr, open: true, startMin: hm(reg.startTime), endMin: hm(reg.endTime) };
    },
    async placeOrder({ clientOrderId, symbol, side, orderType, quantity, price }) {
      const body = { clientOrderId, symbol, side: side.toUpperCase(), orderType, timeInForce: 'DAY', quantity };
      if (orderType === 'LIMIT') body.price = price;
      return request('POST', '/api/v1/orders', { body, group: 'ORDER', headers: await accHeader() });
    },
    async getOrder(orderId) {
      return request('GET', `/api/v1/orders/${encodeURIComponent(orderId)}`, { group: 'ORDER_HISTORY', headers: await accHeader() });
    },
    async cancelOrder(orderId) {
      return request('POST', `/api/v1/orders/${encodeURIComponent(orderId)}/cancel`, { body: {}, group: 'ORDER', headers: await accHeader() });
    },
    async holdings() {
      return request('GET', '/api/v1/holdings', { group: 'ASSET', headers: await accHeader() });
    },
    async buyingPower() {
      return request('GET', '/api/v1/buying-power', { params: { currency: 'KRW' }, group: 'ORDER_INFO', headers: await accHeader() });
    },
    async openOrders() {
      return request('GET', '/api/v1/orders', { params: { status: 'OPEN' }, group: 'ORDER_HISTORY', headers: await accHeader() });
    },
  };
}
