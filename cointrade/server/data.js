// /coins 화면 데이터와 노트북 명령. 업비트 키는 쓰지 않는다 (주문은 허용 IP 가 등록된 노트북에서만).

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { httpError, requireDb } from '../core/server';
import { COLLECTIONS, COMMAND_TTL_MS, WORKER_ONLINE_MS, checkOrder, marketOf } from '../protocol.mjs';
import { sign } from '../signing.mjs';

const secretOf = () => process.env.COMMAND_SIGNING_SECRET || '';

async function one(col, id) {
  const snap = await getDoc(doc(requireDb(), col, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}
const recent = async (col, field, n) =>
  (await getDocs(query(collection(requireDb(), col), orderBy(field, 'desc'), limit(n)))).docs.map((d) => ({ id: d.id, ...d.data() }));

const publicCommand = (c) => ({
  id: c.id, type: c.type, market: c.market || null, krw: c.krw ?? null, percent: c.percent ?? null,
  status: c.status, createdAt: c.createdAt, expiresAt: c.expiresAt, result: c.result || null, error: c.error || null,
});

export async function getOverview() {
  const [worker, account, paper, trades, commands] = await Promise.all([
    one(COLLECTIONS.status, 'worker'),
    one(COLLECTIONS.status, 'account'),
    one(COLLECTIONS.status, 'paper'),
    recent(COLLECTIONS.trades, 'at', 15),
    recent(COLLECTIONS.commands, 'createdAt', 12),
  ]);
  const online = Boolean(worker?.lastSeenAt && Date.now() - worker.lastSeenAt < WORKER_ONLINE_MS);
  return { worker: { ...(worker || {}), online }, account, paper, trades, commands: commands.map(publicCommand), canSign: Boolean(secretOf()) };
}

async function upbitPublic(path) {
  let res;
  try {
    res = await fetch(`https://api.upbit.com/v1/${path}`, { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
  } catch {
    throw httpError(502, '업비트 시세를 못 받았어요. 잠시 뒤 다시 눌러 주세요.');
  }
  if (res.status === 404) throw httpError(404, '업비트 원화 마켓에 없는 코인이에요.');
  if (!res.ok) throw httpError(502, `업비트 시세를 못 받았어요 (HTTP ${res.status}).`);
  return res.json();
}

// 확인창에 보여 줄 현재가·이름·유의 표시
export async function getQuote(input) {
  const market = marketOf(input);
  if (!market) throw httpError(400, '코인 이름이 올바르지 않아요 (예: BTC).');
  const [ticker, list] = await Promise.all([upbitPublic(`ticker?markets=${market}`), upbitPublic('market/all?is_details=true').catch(() => null)]);
  const price = Number(ticker?.[0]?.trade_price);
  if (!(price > 0)) throw httpError(502, '업비트 현재가를 읽지 못했어요.');
  const info = Array.isArray(list) ? list.find((m) => m.market === market) : null;
  const ev = info?.market_event;
  const caution = Boolean(ev?.warning || Object.values(ev?.caution || {}).some(Boolean));
  return { market, price, name: info?.korean_name || market.slice(4), caution };
}

async function createCommand(fields, signed) {
  const ref = doc(collection(requireDb(), COLLECTIONS.commands));
  const now = Date.now();
  const c = { ...fields, status: 'pending', createdAt: now, expiresAt: now + COMMAND_TTL_MS };
  if (signed) {
    if (!secretOf()) throw httpError(400, '실제 주문 서명키(COMMAND_SIGNING_SECRET)가 Vercel 에 없어서 주문을 보낼 수 없어요.');
    c.signature = sign(c, ref.id, secretOf());
  }
  await setDoc(ref, c);
  return { commandId: ref.id };
}

export async function order(body) {
  const type = body.action;
  const o = { type, market: marketOf(body.market), refPrice: Number(body.refPrice), ...(type === 'buy' ? { krw: Number(body.krw) } : { percent: Number(body.percent) }) };
  const problems = checkOrder(o);
  if (problems.length) throw httpError(400, problems.join(' '));
  if (body.confirmed !== true) throw httpError(400, '확인창에서 [확인]을 눌러야 보낼 수 있어요.');
  return createCommand(o, true);
}

export const refreshAccount = () => createCommand({ type: 'refresh_account' }, false);

export async function getCommand(id) {
  const c = await one(COLLECTIONS.commands, id);
  if (!c) throw httpError(404, '명령을 찾지 못했어요.');
  return publicCommand(c);
}
