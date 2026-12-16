// 국내 주식 매매 (사이트): 화면 데이터, 직원(전략) 관리, 노트북 명령 만들기.
// 실제 주문 명령은 COMMAND_SIGNING_SECRET 으로 서명한다. 노트북은 서명·만료·실전 스위치·금액 한도를 다시 확인한다.

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, where, writeBatch } from 'firebase/firestore';
import { equityOf, newLedger } from '../engine.mjs';
import {
  CAPABILITIES,
  COLLECTIONS,
  COMMAND_TTL_MS,
  DEFAULT_PAPER_CASH,
  PRESETS,
  STARTER_PRESETS,
  WORKER_ONLINE_MS,
  checkLiveOrder,
  describeRules,
  kst,
  validateRules,
} from '../protocol.mjs';
import { sign, signingSecret } from '../signing.mjs';
import { httpError, requireDb } from '../core/server';

const all = async (col) => (await getDocs(collection(requireDb(), col))).docs.map((d) => ({ id: d.id, ...d.data() }));
const one = async (col, id) => {
  const s = await getDoc(doc(requireDb(), col, id));
  return s.exists() ? { id: s.id, ...s.data() } : null;
};

// 처음 열 때 기본 직원 3명(starter)을 만든다. 나머지 기본 전략(대조군 등)은 [+ 직원 추가]로 꺼진 채 시작
async function ensureMembers() {
  const list = await all(COLLECTIONS.members);
  if (list.length) return list;
  const db = requireDb();
  const batch = writeBatch(db);
  const now = Date.now();
  const made = STARTER_PRESETS.map((p) => ({ id: p.id, name: p.name, desc: p.desc, presetId: p.id, rules: p.rules, rulesVersion: 1, active: true, paperCash: DEFAULT_PAPER_CASH, createdAt: now }));
  for (const m of made) {
    const { id, ...data } = m;
    batch.set(doc(db, COLLECTIONS.members, id), data);
    batch.set(doc(db, COLLECTIONS.members, id, 'versions', 'v1'), { version: 1, rules: m.rules, reason: '기본 전략', savedAt: now });
  }
  await batch.commit();
  return made;
}

export async function getOverview() {
  const db = requireDb();
  const [members, ledgers, positions, tradesSnap, status, account, cmdSnap] = await Promise.all([
    ensureMembers(),
    all(COLLECTIONS.ledger),
    all(COLLECTIONS.positions),
    getDocs(query(collection(db, COLLECTIONS.trades), orderBy('at', 'desc'), limit(80))),
    one(COLLECTIONS.status, 'worker'),
    one(COLLECTIONS.account, 'live'),
    getDocs(query(collection(db, COLLECTIONS.commands), orderBy('createdAt', 'desc'), limit(12))),
  ]);
  const trades = tradesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const L = new Map(ledgers.map((l) => [l.id, l]));
  const out = members.map((m) => {
    const v = validateRules(m.rules);
    const held = positions.filter((p) => p.memberId === m.id);
    const ledger = L.get(m.id) || newLedger(m.paperCash || DEFAULT_PAPER_CASH);
    return {
      ...m,
      rulesOk: v.ok,
      rulesProblems: v.problems,
      describe: v.ok ? describeRules(v.rules) : [],
      ledger: { ...ledger, ...equityOf(ledger, held) },
      positions: held,
      trades: trades.filter((t) => t.memberId === m.id && t.mode === 'paper').slice(0, 15),
    };
  });
  out.sort((a, b) => (b.ledger.returnPct ?? 0) - (a.ledger.returnPct ?? 0));
  const online = Boolean(status?.lastSeenAt && Date.now() - status.lastSeenAt < WORKER_ONLINE_MS);
  return {
    members: out,
    worker: status ? { ...status, online } : { online: false },
    account,
    liveTrades: trades.filter((t) => t.mode === 'live').slice(0, 15),
    commands: cmdSnap.docs.map((d) => {
      const c = d.data();
      return { id: d.id, type: c.type, status: c.status, symbol: c.symbol, name: c.name, side: c.side, quantity: c.quantity, orderType: c.orderType, price: c.price, createdAt: c.createdAt, result: c.result || null, error: c.error || null };
    }),
    canSign: Boolean(signingSecret()),
    presets: PRESETS.map((p) => ({ id: p.id, name: p.name, desc: p.desc })),
    capabilities: CAPABILITIES,
  };
}

// ---------------------------------------------------------------- 직원

// by: 'owner'(화면에서 직접) | 'improve-card'(개선 제안 카드 승인). expectVersion 이 있으면 그 버전일 때만 저장 (카드를 만든 뒤 전략이 바뀌었으면 거절)
export async function saveRules(memberId, rules, reason = '', { by = 'owner', expectVersion = null } = {}) {
  const m = await one(COLLECTIONS.members, memberId);
  if (!m) throw httpError(404, '직원을 찾지 못했어요.');
  if (expectVersion != null && (m.rulesVersion || 1) !== expectVersion) throw httpError(409, `전략이 그 사이 v${m.rulesVersion || 1} 로 바뀌어서 이 제안(v${expectVersion} 기준)은 적용하지 않았어요.`);
  const v = validateRules(rules);
  if (!v.ok) throw httpError(400, `규칙표 검사 실패: ${v.problems.join(' ')}`);
  if (JSON.stringify(v.rules) === JSON.stringify(validateRules(m.rules).rules)) throw httpError(400, '바뀐 내용이 없어요.');
  const version = (m.rulesVersion || 1) + 1;
  const db = requireDb();
  const now = Date.now();
  await setDoc(doc(db, COLLECTIONS.members, memberId, 'versions', `v${version}`), { version, rules: v.rules, reason: String(reason).slice(0, 500), savedAt: now, by });
  await setDoc(doc(db, COLLECTIONS.members, memberId), { rules: v.rules, rulesVersion: version, updatedAt: now }, { merge: true });
  return { version, describe: describeRules(v.rules) };
}

export async function setActive(memberId, active) {
  const m = await one(COLLECTIONS.members, memberId);
  if (!m) throw httpError(404, '직원을 찾지 못했어요.');
  await setDoc(doc(requireDb(), COLLECTIONS.members, memberId), { active: Boolean(active), updatedAt: Date.now() }, { merge: true });
  return { active: Boolean(active) };
}

export async function addMember({ presetId, name }) {
  const p = PRESETS.find((x) => x.id === presetId);
  if (!p) throw httpError(400, '기본 전략을 골라 주세요.');
  const nm = String(name || '').trim().slice(0, 30) || `${p.name} 2`;
  const id = `stk-${Date.now().toString(36)}`;
  const now = Date.now();
  const db = requireDb();
  await setDoc(doc(db, COLLECTIONS.members, id), { name: nm, desc: p.desc, presetId, rules: p.rules, rulesVersion: 1, active: false, paperCash: DEFAULT_PAPER_CASH, createdAt: now });
  await setDoc(doc(db, COLLECTIONS.members, id, 'versions', 'v1'), { version: 1, rules: p.rules, reason: `${p.name} 복사`, savedAt: now });
  return { id };
}

// ---------------------------------------------------------------- 노트북 명령

async function createCommand(fields, { signed = false } = {}) {
  const db = requireDb();
  const ref = doc(collection(db, COLLECTIONS.commands));
  const now = Date.now();
  const c = { ...fields, status: 'pending', createdAt: now, expiresAt: now + COMMAND_TTL_MS };
  if (signed) {
    const secret = signingSecret();
    if (!secret) throw httpError(400, '실제 주문 서명키(COMMAND_SIGNING_SECRET)가 Vercel 에 없어서 실제 주문을 보낼 수 없어요.');
    c.signature = sign(c, ref.id, secret);
  }
  await setDoc(ref, c);
  return { commandId: ref.id };
}

export async function liveOrder(body) {
  const order = {
    type: 'live_order',
    symbol: String(body.symbol || '').trim(),
    name: String(body.name || '').slice(0, 40),
    side: body.side,
    quantity: Number(body.quantity),
    orderType: body.orderType,
    price: body.orderType === 'LIMIT' ? Number(body.price) : null,
  };
  const problems = checkLiveOrder(order);
  if (problems.length) throw httpError(400, problems.join(' '));
  if (body.confirmed !== true) throw httpError(400, '확인창에서 [확인]을 눌러야 보낼 수 있어요.');
  return createCommand(order, { signed: true });
}

export async function cancelOrder(orderId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(orderId || ''))) throw httpError(400, '주문번호가 이상해요.');
  return createCommand({ type: 'cancel_order', orderId: String(orderId) }, { signed: true });
}

export const refreshAccount = () => createCommand({ type: 'refresh_account' });
export const tickNow = () => createCommand({ type: 'tick_now' });

export async function resetPaper(memberId) {
  const m = await one(COLLECTIONS.members, memberId);
  if (!m) throw httpError(404, '직원을 찾지 못했어요.');
  return createCommand({ type: 'reset_paper', memberId });
}

export async function getCommand(id) {
  const c = await one(COLLECTIONS.commands, id);
  if (!c) throw httpError(404, '명령을 찾지 못했어요.');
  return { id: c.id, type: c.type, status: c.status, result: c.result || null, error: c.error || null };
}

// ---------------------------------------------------------------- 개선 루프(improve/)가 읽는 자료 (공개 입구 index.js 로만 나간다)

// 노트북 연결 상태만 (디지스트용, 문서 1개)
export async function getWorkerStatus() {
  const s = await one(COLLECTIONS.status, 'worker');
  if (!s) return { online: false };
  return { online: Boolean(s.lastSeenAt && Date.now() - s.lastSeenAt < WORKER_ONLINE_MS), lastSeenAt: s.lastSeenAt || null, lastTick: s.lastTick || null, session: s.session || null, errors: (s.errors || []).slice(0, 8) };
}

// 직원 + 장부 + 지난 sinceMs 이후 모의 체결 + 장중 하루 기록. 하루 한 번 개선 분석 때만 읽는다 (문서 수십~수백 개).
export async function getReviewData(sinceMs) {
  const db = requireDb();
  const [members, ledgers, tradesSnap, daysSnap] = await Promise.all([
    all(COLLECTIONS.members),
    all(COLLECTIONS.ledger),
    getDocs(query(collection(db, COLLECTIONS.trades), where('at', '>=', sinceMs), orderBy('at', 'desc'), limit(1000))),
    // 장중 하루 기록 (다시 돌려 보기·놓친 기회). 하루 1개 문서라 14일이면 많아야 14개
    getDocs(query(collection(db, COLLECTIONS.days), where('day', '>=', kst(sinceMs).date), orderBy('day', 'desc'), limit(20))),
  ]);
  const L = new Map(ledgers.map((l) => [l.id, l]));
  return {
    members: members.map((m) => {
      const v = validateRules(m.rules);
      const l = L.get(m.id) || null;
      return {
        id: m.id,
        name: m.name,
        active: Boolean(m.active),
        rules: v.ok ? v.rules : m.rules,
        rulesOk: v.ok,
        rulesVersion: m.rulesVersion || 1,
        ledger: l && { returnPct: l.returnPct ?? null, equity: l.equity ?? null, realizedPnl: l.realizedPnl ?? 0, wins: l.wins || 0, losses: l.losses || 0, initialCash: l.initialCash, dayStats: l.dayStats || null },
      };
    }),
    trades: tradesSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => t.mode === 'paper'),
    days: daysSnap.docs.map((d) => d.data()),
  };
}
