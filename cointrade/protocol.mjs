// 업비트 코인 실제 매매 — 사이트와 노트북(mpc-worker, worker/src/upbit/)이 같이 쓰는 약속.
// 화면에서도 읽으므로 node 전용 기능(crypto 등)을 넣지 않는다. 서명은 signing.mjs.
//
// 사장님이 /coins 에서 누른 시장가 매수·매도만 있다. 자동 매매·지정가·출금 기능은 없다.

export const COLLECTIONS = {
  commands: 'mpc_coin_commands', // 사이트 → 노트북
  trades: 'mpc_coin_trades', // 실제 체결 기록 (문서 id = 명령 id)
  status: 'mpc_coin_status', // 노트북 → 사이트 ('worker' 연결·설정, 'account' 잔고, 'paper' 모의 직원 성적)
};

export const COMMAND_TTL_MS = 5 * 60_000; // 5분 안에 처리되지 않은 명령은 무효
export const WORKER_ONLINE_MS = 12 * 60_000; // 5분마다 신호
export const MIN_ORDER_KRW = 5000; // 업비트 원화 마켓 최소 주문 (노트북이 주문 직전에 업비트 값으로 다시 확인)
export const MAX_PRICE_MOVE_PCT = 2; // 확인창에서 본 가격보다 이만큼 넘게 움직였으면 주문하지 않는다

export const QUICK_COINS = ['BTC', 'ETH', 'XRP', 'SOL', 'DOGE', 'ADA', 'AVAX', 'LINK'];

// 'btc' · 'KRW-BTC' → 'KRW-BTC'. 이상하면 null
export function marketOf(input) {
  const s = String(input || '').trim().toUpperCase().replace(/^KRW-/, '');
  return /^[A-Z0-9]{1,15}$/.test(s) && s !== 'KRW' ? `KRW-${s}` : null;
}

// 주문 검사 (화면·사이트·노트북 셋 다). 문제 목록, 없으면 []
export function checkOrder(o) {
  const out = [];
  if (!['buy', 'sell'].includes(o?.type)) out.push('매수·매도가 아니에요.');
  if (!o?.market || marketOf(o.market) !== o.market) out.push('코인 이름이 올바르지 않아요 (예: BTC).');
  if (!(Number.isFinite(o?.refPrice) && o.refPrice > 0)) out.push('확인한 현재가가 없어요.');
  if (o?.type === 'buy') {
    if (!Number.isSafeInteger(o.krw) || o.krw < MIN_ORDER_KRW) out.push(`매수 금액은 ${MIN_ORDER_KRW.toLocaleString('ko-KR')}원 이상 정수여야 해요.`);
    if (o.percent != null) out.push('매수에 매도 비율이 들어 있어요.');
  }
  if (o?.type === 'sell') {
    if (!Number.isInteger(o.percent) || o.percent < 1 || o.percent > 100) out.push('매도 비율은 1~100% 여야 해요.');
    if (o.krw != null) out.push('매도에 매수 금액이 들어 있어요.');
  }
  return out;
}

// 모의 직원 결과 파일(worker/data/coinpaper/summary.json) → 화면용. 필요한 칸만, 도는 직원 먼저·성적 순.
export function paperView(doc) {
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const members = (Array.isArray(doc?.members) ? doc.members : []).slice(0, 60).map((m) => ({
    id: String(m.id), name: String(m.name || m.id), group: String(m.group || ''), control: Boolean(m.control), ended: Boolean(m.ended_at),
    startAt: num(m.start_at), n: num(m.n) ?? 0, win: num(m.win_pct), avg: num(m.net_mean), withOpen: num(m.net_with_open), base: num(m.base_mean), won: num(m.won_sum),
    bt: m.bt_verdict ? String(m.bt_verdict) : null, verdict: String(m.verdict?.label || ''), pass: m.verdict?.state === 'pass',
    open: (Array.isArray(m.open) ? m.open : []).slice(0, 16).map((o) => ({ coin: String(o.coin || '').replace('KRW-', ''), net: num(o.net) })),
  }));
  members.sort((a, b) => Number(a.ended) - Number(b.ended) || (b.won ?? -Infinity) - (a.won ?? -Infinity));
  return { madeAt: String(doc?.made_at || ''), krwPerTrade: num(doc?.krw_per_trade), note: String(doc?.note || ''), problems: (doc?.problems || []).map(String).slice(0, 8), members };
}

// 서명할 문자열. 앞의 'upbit' 로 토스·바이낸스 명령 서명과 섞어 쓰지 못하게 한다.
export function canonicalString(c, id) {
  return ['upbit', id, c.type, c.market, c.krw ?? '', c.percent ?? '', c.refPrice, c.createdAt, c.expiresAt].join('|');
}
