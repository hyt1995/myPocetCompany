// 업비트 REST 연결 (Node 내장 기능만). 규격: https://docs.upbit.com/kr/reference/auth · new-order · get-order
// 재전송을 하지 않는다. 키와 서명은 로그·오류 글에 넣지 않는다.

import { createHash, createHmac, randomUUID } from 'node:crypto';

const BASE = 'https://api.upbit.com/v1';
const b64 = (x) => Buffer.from(x).toString('base64url');

// 해시할 문자열: 보낸 순서 그대로 key=value&… (URL 인코딩 전)
export const queryString = (params) => Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&');

export function makeToken({ accessKey, secretKey }, params, nonce = randomUUID()) {
  const payload = { access_key: accessKey, nonce };
  if (params && Object.keys(params).length) {
    payload.query_hash = createHash('sha512').update(queryString(params), 'utf8').digest('hex');
    payload.query_hash_alg = 'SHA512';
  }
  const head = `${b64(JSON.stringify({ alg: 'HS512', typ: 'JWT' }))}.${b64(JSON.stringify(payload))}`;
  return `${head}.${createHmac('sha512', secretKey).update(head).digest('base64url')}`;
}

// uncertain: 업비트가 요청을 받았는지 모르는 오류 (끊김·시간 초과·5xx·깨진 응답)
export class UpbitError extends Error {
  constructor(message, { code = '', status = 0, uncertain = false } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.uncertain = uncertain;
  }
}

const HELP = [
  [/no_authorization_i_?p/, '이 노트북의 공인 IP 가 업비트 키에 등록돼 있지 않아요. 업비트 → Open API 관리에서 허용 IP 를 확인해 주세요.'],
  [/out_of_scope/, '업비트 키에 이 기능 권한이 없어요. 자산조회·주문조회·주문하기 권한을 확인해 주세요.'],
  [/invalid_access_key|jwt_verification/, '업비트 키가 맞지 않아요. 노트북 cointrade/worker/.env 의 UPBIT_ACCESS_KEY·UPBIT_SECRET_KEY 를 확인해 주세요.'],
  [/expired_access_key/, '업비트 키 기간이 끝났어요. 새로 발급해 주세요.'],
  [/insufficient_funds/, '업비트 잔고가 부족해요.'],
  [/under_min_total/, '업비트 최소 주문 금액보다 작아요.'],
];

export function createUpbit({ accessKey, secretKey, fetchFn = fetch, timeoutMs = 10_000 }) {
  async function call(method, path, params = {}, { auth = true } = {}) {
    const headers = { accept: 'application/json' };
    if (auth) headers.authorization = `Bearer ${makeToken({ accessKey, secretKey }, params)}`;
    let url = `${BASE}${path}`;
    const init = { method, headers, signal: AbortSignal.timeout(timeoutMs) };
    if (method === 'GET') {
      if (Object.keys(params).length) url += `?${new URLSearchParams(params)}`;
    } else {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(params);
    }
    let res;
    let body = null;
    try {
      res = await fetchFn(url, init);
      body = await res.json().catch(() => null);
    } catch {
      throw new UpbitError('업비트 연결이 끊겼거나 응답이 없어요.', { uncertain: true });
    }
    if (!res.ok) {
      const code = String(body?.error?.name || '');
      const help = HELP.find(([re]) => re.test(code))?.[1];
      throw new UpbitError(help || `업비트 오류 (HTTP ${res.status}${code ? `, ${code}` : ''})${body?.error?.message ? `: ${String(body.error.message).slice(0, 150)}` : ''}`, { code, status: res.status, uncertain: res.status >= 500 });
    }
    if (body == null) throw new UpbitError('업비트 응답을 읽지 못했어요.', { uncertain: true });
    return body;
  }
  return {
    accounts: () => call('GET', '/accounts'),
    chance: (market) => call('GET', '/orders/chance', { market }),
    placeOrder: (order) => call('POST', '/orders', order),
    orderByIdentifier: (identifier) => call('GET', '/order', { identifier }),
    markets: () => call('GET', '/market/all', {}, { auth: false }),
    async prices(markets) {
      if (!markets.length) return new Map();
      const rows = await call('GET', '/ticker', { markets: markets.join(',') }, { auth: false });
      return new Map(rows.map((r) => [r.market, Number(r.trade_price)]));
    },
  };
}
