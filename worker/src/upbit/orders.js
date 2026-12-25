// 업비트 실제 주문 1건 처리 (Firebase 없음, 테스트 가능). 아래를 모두 통과해야 주문이 나간다:
//   1. 노트북 .env UPBIT_LIVE_ENABLED=true + 키 + 서명키   2. 서명 일치   3. 명령 뒤 5분 안   4. 처음 보는 명령 (노트북 장부)
//   5. 매수: 1번 한도·하루 한도 (.env, 장부로 합계)   6. 확인창에서 본 가격과 2% 안   7. 업비트 잔고·최소 주문 금액
// 한 번만 보낸다. 응답을 못 받으면 다시 보내지 않고 명령 id(identifier)로 조회만 한다. 업비트는 같은 identifier 를 두 번 받지 않는다.

import { COMMAND_TTL_MS, MAX_PRICE_MOVE_PCT, checkOrder } from '../../../cointrade/protocol.mjs';
import { verify } from '../../../cointrade/signing.mjs';
import { kstDay } from './journal.js';

const won = (x) => `${Math.round(x).toLocaleString('ko-KR')}원`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const identifierOf = (id) => `mpc-${id}`;

// 소수점 8자리 수량 문자열의 N% (내림). 실수 계산으로 잔고보다 커지는 일을 막는다. 100% 는 잔고 그대로.
export function volumePart(balance, percent) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(balance));
  if (!m) throw new Error('업비트 잔고 숫자를 읽지 못했어요.');
  if (percent === 100) return String(balance);
  const units = (BigInt(m[1] + (m[2] || '').padEnd(8, '0').slice(0, 8)) * BigInt(percent)) / 100n;
  const s = units.toString().padStart(9, '0');
  return `${s.slice(0, -8)}.${s.slice(-8)}`;
}

// 업비트 주문 조회 → 체결 숫자
export function fillOf(order) {
  const trades = Array.isArray(order?.trades) ? order.trades : [];
  const volume = Number(order?.executed_volume || 0);
  const funds = trades.reduce((s, t) => s + Number(t.funds || 0), 0);
  return { state: order?.state || '', volume, funds, fee: Number(order?.paid_fee || 0), price: volume > 0 && funds > 0 ? funds / volume : null };
}

export function resultOf(entry, fill) {
  const name = `${entry.market.slice(4)} ${entry.side === 'buy' ? '매수' : '매도'}`;
  if (fill.volume > 0) {
    const open = ['wait', 'watch'].includes(fill.state) ? ' · 나머지는 아직 체결 중' : '';
    return { filled: true, ...fill, message: `${name} 체결: ${fill.volume}개 · ${won(fill.funds)} (수수료 ${won(fill.fee)})${open}` };
  }
  if (fill.state === 'cancel') return { filled: false, ...fill, message: `${name} 주문이 체결 없이 취소됐어요.` };
  return { filled: false, ...fill, message: `${name} 주문은 들어갔지만 아직 체결이 안 보여요. 업비트 앱에서 확인해 주세요.` };
}

// 주문 상태를 명령 id 로 조회. 끝났거나(done·cancel) 횟수를 다 쓰면 마지막 상태. 업비트에 없으면 null
async function track(upbit, id, { tries, pauseMs }) {
  let last = null;
  let notFound = 0;
  let error = null;
  for (let i = 0; i < tries; i += 1) {
    if (i) await wait(pauseMs);
    try {
      last = await upbit.orderByIdentifier(identifierOf(id));
      if (['done', 'cancel'].includes(last.state)) return { order: last };
    } catch (e) {
      if (e.status === 404) notFound += 1;
      else error = e;
    }
  }
  if (last) return { order: last };
  return { order: null, missing: notFound === tries, error };
}

const UNKNOWN = '주문이 들어갔는지 확인하지 못했어요. 다시 누르지 말고 업비트 앱의 주문 내역을 먼저 확인해 주세요.';

export async function executeOrder(id, c, { upbit, journal, live, now = Date.now, tries = 8, pauseMs = 1000 }) {
  if (!live.enabled) throw new Error('노트북 worker/.env 의 UPBIT_LIVE_ENABLED 가 false 라서 실제 주문을 막았어요.');
  if (!live.hasKeys) throw new Error('노트북 worker/.env 에 업비트 키가 없어요.');
  if (!verify(c, id, live.secret)) throw new Error('서명이 맞지 않아요 (Vercel 과 노트북의 COMMAND_SIGNING_SECRET 이 같은지 확인).');
  const fresh = () => now() <= c.expiresAt && now() - c.createdAt <= COMMAND_TTL_MS;
  if (!fresh()) throw new Error('명령이 만료됐어요 (5분). 주문은 나가지 않았어요.');
  const problems = checkOrder(c);
  if (problems.length) throw new Error(problems.join(' '));
  if (journal.get(id)) throw new Error('이미 처리한 명령이에요. 다시 주문하지 않았어요.');

  const day = kstDay(now());
  if (c.type === 'buy') {
    if (c.krw > live.maxOrderKrw) throw new Error(`1번 매수 한도 ${won(live.maxOrderKrw)}을 넘어요 (노트북 .env UPBIT_LIVE_MAX_ORDER_KRW).`);
    const used = journal.boughtOn(day);
    if (used + c.krw > live.maxDailyKrw) throw new Error(`하루 매수 한도 ${won(live.maxDailyKrw)}을 넘어요 (오늘 ${won(used)} 씀, 노트북 .env UPBIT_LIVE_MAX_DAILY_KRW).`);
  }

  const price = (await upbit.prices([c.market])).get(c.market);
  if (!(price > 0)) throw new Error('현재가를 확인하지 못해서 주문하지 않았어요.');
  const move = (price / c.refPrice - 1) * 100;
  if (Math.abs(move) > MAX_PRICE_MOVE_PCT) throw new Error(`확인한 가격에서 ${move > 0 ? '+' : ''}${move.toFixed(1)}% 움직여서 주문하지 않았어요. 가격을 다시 확인해 주세요.`);

  const ch = await upbit.chance(c.market);
  const order = { market: c.market, side: c.type === 'buy' ? 'bid' : 'ask' };
  if (c.type === 'buy') {
    const min = Number(ch.market?.bid?.min_total || 0);
    if (c.krw < min) throw new Error(`업비트 최소 주문 금액 ${won(min)}보다 작아요.`);
    const need = c.krw * (1 + Number(ch.bid_fee || 0));
    if (!(Number(ch.bid_account?.balance) >= need)) throw new Error(`원화가 부족해요 (수수료 포함 ${won(need)} 필요, 주문 가능 ${won(Number(ch.bid_account?.balance || 0))}).`);
    Object.assign(order, { price: String(c.krw), ord_type: 'price' }); // 시장가 매수 = 총액
  } else {
    const volume = volumePart(ch.ask_account?.balance ?? '0', c.percent);
    if (!(Number(volume) > 0)) throw new Error('팔 수 있는 수량이 없어요.');
    const min = Number(ch.market?.ask?.min_total || 0);
    if (Number(volume) * price < min) throw new Error(`팔 금액이 업비트 최소 주문 금액 ${won(min)}보다 작아요.`);
    Object.assign(order, { volume, ord_type: 'market' }); // 시장가 매도 = 수량
  }
  order.identifier = identifierOf(id);
  if (!fresh()) throw new Error('확인하는 동안 명령이 만료됐어요. 주문은 나가지 않았어요.');

  const entry = journal.put(id, { at: now(), side: c.type, market: c.market, krw: c.krw ?? 0, state: 'sending', reported: false });
  let lost = false;
  try {
    await upbit.placeOrder(order);
  } catch (e) {
    if (!e.uncertain) {
      journal.put(id, { state: 'failed' });
      throw e;
    }
    lost = true;
  }
  const t = await track(upbit, id, { tries, pauseMs });
  if (!t.order) {
    // 접수 응답을 받았는데 조회만 안 되는 경우도, 응답이 끊긴 경우도 '모름'. 한도에는 쓴 것으로 센다.
    journal.put(id, { state: 'unknown' });
    throw new Error(lost ? UNKNOWN : `주문은 접수됐는데 체결을 확인하지 못했어요. 업비트 앱에서 확인해 주세요.`);
  }
  const result = resultOf(entry, fillOf(t.order));
  journal.put(id, { state: 'done', result });
  return result;
}

// 켤 때: 결과를 사이트에 못 알린 주문(중간에 꺼짐)을 조회해서 마무리한다. 새 주문은 절대 내지 않는다.
export async function recoverOrder(id, entry, { upbit, journal, tries = 3, pauseMs = 1000 }) {
  if (entry.state === 'done') return { status: 'done', result: entry.result };
  if (entry.state === 'failed') return { status: 'failed', error: '업비트가 주문을 거절했어요.' };
  const t = await track(upbit, id, { tries, pauseMs });
  if (t.order) {
    const result = resultOf(entry, fillOf(t.order));
    journal.put(id, { state: 'done', result });
    return { status: 'done', result };
  }
  journal.put(id, { state: 'unknown' });
  return { status: 'failed', error: UNKNOWN };
}

// 잔고 → 화면용. 원화 마켓에 없는 코인은 값 없이 이름만.
export async function readAccount(upbit) {
  const rows = await upbit.accounts();
  const names = new Map((await upbit.markets()).filter((m) => m.market.startsWith('KRW-')).map((m) => [m.market, m.korean_name]));
  const coins = rows.filter((r) => r.currency !== 'KRW' && Number(r.balance) + Number(r.locked) > 0);
  const listed = coins.map((r) => `KRW-${r.currency}`).filter((m) => names.has(m));
  const prices = await upbit.prices(listed);
  const holdings = listed.map((market) => {
    const r = coins.find((x) => `KRW-${x.currency}` === market);
    const p = prices.get(market) ?? null;
    const avg = r.unit_currency === 'KRW' ? Number(r.avg_buy_price) || null : null;
    const volume = Number(r.balance);
    const locked = Number(r.locked);
    return { market, name: names.get(market), volume, locked, avgPrice: avg, price: p, value: p ? (volume + locked) * p : null, pnlPct: p && avg ? (p / avg - 1) * 100 : null };
  }).sort((a, b) => (b.value || 0) - (a.value || 0));
  const krw = rows.find((r) => r.currency === 'KRW');
  return { krw: Number(krw?.balance || 0), krwLocked: Number(krw?.locked || 0), coinValue: holdings.reduce((s, h) => s + (h.value || 0), 0), holdings, others: coins.map((r) => r.currency).filter((x) => !names.has(`KRW-${x}`)), error: null };
}
