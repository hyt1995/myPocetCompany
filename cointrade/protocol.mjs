// 코인 매매 — 사이트(/coins)와 노트북 프로그램(mpc-coin, cointrade/worker/)이 같이 쓰는 약속. 전략(규칙표) 형식은 rules.mjs.
// 화면에서도 읽으므로 node 전용 기능(crypto 등)을 넣지 않는다. 서명은 signing.mjs.
//
// 사이트가 하는 일: 전략 고치기·켜고 끄기, 실제 매수·매도 버튼(서명). 나머지(시세·뉴스·과거 시험·모의매매·주문 실행)는 전부 노트북.
// 실제 주문은 사장님이 누른 시장가 매수·매도만. 자동 매매·지정가·출금 기능은 없다.

export const COLLECTIONS = {
  why: 'mpc_coin_why', // '왜 올랐나' AI 답 (문서 id = 날짜_코인)
  members: 'mpc_coin_members', // 전략(직원). 사이트가 고치고 노트북이 리스너로 받음. 하위 versions/v{n} = 고친 기록
  commands: 'mpc_coin_commands', // 사이트 → 노트북
  trades: 'mpc_coin_trades', // 실제 체결 기록 (문서 id = 명령 id)
  status: 'mpc_coin_status', // 노트북 → 사이트 ('worker' 연결·설정, 'account' 잔고, 'strategies' 과거 시험·모의 성적, 'movers' 오늘 오른 코인)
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

// 노트북 결과 파일들 → 사이트 화면용 문서 1개 (mpc_coin_status/strategies). 필요한 칸만.
//   members[id] = { status, why, bt: 과거 시험, paper: 모의 성적 }
export function strategyView({ backtest, paper, bad = {}, runs = {}, feeds = {}, news = [], blocks = [], money = null, read = [], surges = [] }) {
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const members = {};
  for (const [id, status] of Object.entries(paper?.status || {})) members[id] = { status };
  for (const [id, s] of Object.entries(backtest?.strategies || {})) {
    (members[id] ||= { status: 'waiting' }).bt = {
      version: num(s.version), days: num(s.days), n: num(s.n), win: num(s.win_pct), avg: num(s.net_mean), base: num(s.base_mean), recent: num(s.recent_mean),
      first: num(s.first_half), second: num(s.second_half), dd: num(s.max_dd), verdict: String(s.verdict?.verdict || ''), why: String(s.verdict?.why || ''),
    };
  }
  for (const m of paper?.members || []) {
    (members[m.id] ||= { status: m.status }).paper = {
      version: num(m.version), activatedAt: num(m.activated_at) ?? 0, startAt: num(m.start_at), endedAt: num(m.ended_at), n: num(m.n) ?? 0, win: num(m.win_pct), avg: num(m.net_mean), base: num(m.base_mean), won: num(m.won_sum),
      verdict: String(m.verdict?.label || ''), state: String(m.verdict?.state || ''),
      open: (m.open || []).slice(0, 30).map((o) => ({ coin: String(o.coin).replace('KRW-', ''), net: num(o.net) })),
      recent: (m.recent || []).slice(0, 8).map((t) => ({ coin: String(t.coin).replace('KRW-', ''), at: num(t.exitAt), net: num(t.net), reason: String(t.reason || '') })),
    };
  }
  for (const [id, why] of Object.entries(bad)) members[id] = { status: 'bad', why: String(why).slice(0, 300) };
  const articles = new Map();
  for (const s of [...(news || [])].slice(-60).reverse()) {
    const a = articles.get(s.url) || { at: num(s.at), coins: [], good: Boolean(s.good), weak: Boolean(s.weak), title: String(s.title || '').slice(0, 200), source: String(s.source || ''), url: /^https?:\/\//.test(s.url) ? s.url : '' };
    a.coins.unshift(String(s.coin));
    articles.set(s.url, a);
  }
  const job = (r) => (r ? { at: num(r.at), ok: Boolean(r.ok), message: String(r.message || '').slice(0, 300) } : null);
  return {
    backtestAt: String(backtest?.made_at || ''), paperAt: String(paper?.made_at || ''), krwPerTrade: num(paper?.krw_per_trade),
    team: paper?.team ? { month: String(paper.team.month || ''), goal: num(paper.team.goal), won: num(paper.team.won), n: num(paper.team.n), open: num(paper.team.open),
      top: (paper.team.top || []).slice(0, 5).map((t) => ({ name: String(t.name || '').slice(0, 60), won: num(t.won), n: num(t.n) })) } : null,
    problems: [...new Set([...(backtest?.problems || []), ...(paper?.problems || [])])].map(String).slice(0, 8),
    jobs: { backtest: job(runs.backtest), paper: job(runs.paper), news: job(runs.news), movers: job(runs.movers), surge: job(runs.surge) && { ...job(runs.surge), at: null, message: runs.surge.ok ? '' : job(runs.surge).message } }, // 5분마다라 시각을 넣으면 매번 새로 쓰게 된다
    surges: [...(surges || [])].slice(-20).reverse().map((s) => ({ coin: String(s.coin), at: num(s.at), x: num(s.x), up: num(s.up), day: num(s.day) })),
    feeds: Object.fromEntries(Object.entries(feeds || {}).map(([k, f]) => [k, Boolean(f?.ok)])),
    blocked: blocks.slice(0, 100).map((b) => ({ coin: String(b.coin), why: b.why === 'binance' ? '바이낸스 상장폐지' : '업비트 유의종목' })),
    money: money ? { etf: num(money.etf?.v), etfDate: String(money.etf?.date || ''), stable: num(money.stable?.v), stableDate: String(money.stable?.date || '') } : null,
    read: [...read].reverse().filter((r) => r.why).slice(0, 20).map((r) => ({ published: num(r.published), title: String(r.title).slice(0, 200), source: String(r.source || ''), url: /^https?:\/\//.test(r.url) ? r.url : '', why: String(r.why) })),
    feedErrors: Object.fromEntries(Object.entries(feeds || {}).filter(([, f]) => f?.ok === false).map(([k, f]) => [k, String(f.error || '').slice(0, 120)])),
    news: [...articles.values()].slice(0, 15),
    members,
  };
}

// 서명할 문자열. 앞의 'upbit' 로 토스·바이낸스 명령 서명과 섞어 쓰지 못하게 한다.
export function canonicalString(c, id) {
  return ['upbit', id, c.type, c.market, c.krw ?? '', c.percent ?? '', c.refPrice, c.createdAt, c.expiresAt].join('|');
}
