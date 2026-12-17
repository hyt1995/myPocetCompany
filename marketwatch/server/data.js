// 시장 현황판 읽기·쓰기 (사이트). 화면을 열 때만 읽는다 (문서 6개).

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { COLLECTIONS, COLLECTOR_ONLINE_MS, DEFAULT_SETTINGS, cleanSettings, diffSettings } from '../protocol.mjs';
import { httpError, requireDb } from '../core/server';
import { hasPerplexity, PPLX_DOC } from './perplexity';

// 사장님이 2026-12-13 19:19 에 퍼플렉시티 크레딧 $10 을 샀다 (기록이 없으면 이것으로 시작)
const FIRST_CREDIT = { amountUsd: 10, at: Date.parse('2026-12-13T19:19:00+09:00'), note: '첫 충전' };

async function getPerplexityLedger() {
  const ref = doc(requireDb(), COLLECTIONS.status, PPLX_DOC);
  const snap = await getDoc(ref);
  let d = snap.exists() ? snap.data() : {};
  if (!Array.isArray(d.credits)) {
    d = { ...d, credits: [FIRST_CREDIT] };
    await setDoc(ref, { credits: d.credits }, { merge: true });
  }
  const credited = d.credits.reduce((s, c) => s + (Number(c.amountUsd) || 0), 0);
  const spent = Number(d.spentUsd || 0);
  return {
    credits: d.credits,
    creditedUsd: Math.round(credited * 1000) / 1000,
    spentUsd: Math.round(spent * 1000) / 1000,
    remainingUsd: Math.round((credited - spent) * 1000) / 1000,
    requests: d.requests || 0,
    queries: d.queries || 0,
    lastAt: d.lastAt || null,
  };
}

// 퍼플렉시티 충전 기록 추가 (사장님이 콘솔에서 크레딧을 산 뒤)
export async function addPerplexityCredit({ amountUsd, note = '' }) {
  const amount = Number(amountUsd);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000) throw httpError(400, '충전 금액은 0보다 크고 1,000달러 이하여야 해요.');
  const cur = await getPerplexityLedger();
  const credits = [...cur.credits, { amountUsd: Math.round(amount * 100) / 100, at: Date.now(), note: String(note).slice(0, 100) }];
  await setDoc(doc(requireDb(), COLLECTIONS.status, PPLX_DOC), { credits }, { merge: true });
  return getPerplexityLedger();
}

const read = async (col, id) => {
  const snap = await getDoc(doc(requireDb(), col, id));
  return snap.exists() ? snap.data() : null;
};

export async function getSettingsDoc() {
  const d = await read(COLLECTIONS.settings, 'current');
  if (!d) return { version: 0, settings: DEFAULT_SETTINGS, reason: '기본 설정', savedAt: null };
  const { settings } = cleanSettings(d.settings || {});
  return { ...d, settings: settings || DEFAULT_SETTINGS };
}

export async function getLatest(kind) {
  return read(COLLECTIONS.latest, kind);
}

export async function getOverview() {
  const [coin, stock, brief, status, request, settings, perplexity] = await Promise.all([
    read(COLLECTIONS.latest, 'coin'),
    read(COLLECTIONS.latest, 'stock'),
    read(COLLECTIONS.latest, 'brief'),
    read(COLLECTIONS.status, 'collector'),
    read(COLLECTIONS.status, 'request'),
    getSettingsDoc(),
    getPerplexityLedger(),
  ]);
  const online = Boolean(status?.lastSeenAt && Date.now() - status.lastSeenAt < COLLECTOR_ONLINE_MS);
  return {
    coin,
    stock,
    brief,
    settings,
    collector: status ? { ...status, online } : { online: false },
    request,
    siteKeys: { perplexity: hasPerplexity(), anthropic: Boolean(process.env.ANTHROPIC_API_KEY) },
    perplexity,
  };
}

// [지금 갱신]: 수집기가 리스너로 받아서 바로 모은다
export async function requestRefresh(kinds = ['coin', 'stock']) {
  const now = Date.now();
  const fields = {};
  for (const k of kinds) if (k === 'coin' || k === 'stock') fields[k] = now;
  if (!Object.keys(fields).length) throw httpError(400, '갱신할 종류가 없어요.');
  await setDoc(doc(requireDb(), COLLECTIONS.status, 'request'), fields, { merge: true });
  return { requestedAt: now, kinds: Object.keys(fields) };
}

// 조사 설정 저장 (새 버전). 사장님이 직접 고치거나, 시장조사 수정 제안을 승인할 때.
export async function saveSettings(input, { reason = '', by = 'owner' } = {}) {
  const { settings, problems } = cleanSettings(input);
  if (!settings) throw httpError(400, `설정을 저장하지 못했어요: ${problems.join(' ')}`);
  const current = await getSettingsDoc();
  const changes = diffSettings(current.settings, settings);
  if (!changes.length) throw httpError(400, '바뀐 내용이 없어요.');
  const version = (current.version || 0) + 1;
  const record = { version, settings, reason: String(reason).slice(0, 500), by, changes, savedAt: Date.now() };
  const db = requireDb();
  await setDoc(doc(db, COLLECTIONS.settings, `v${version}`), record);
  await setDoc(doc(db, COLLECTIONS.settings, 'current'), record);
  return record;
}

export async function listSnapshots(count = 48) {
  const snap = await getDocs(query(collection(requireDb(), COLLECTIONS.snapshots), orderBy('at', 'desc'), limit(count)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// 수집기 상태 (개선 루프 디지스트용: 연결·최근 오류만, 키 값은 없음)
export async function getCollectorStatus() {
  const s = await read(COLLECTIONS.status, 'collector');
  if (!s) return { online: false };
  return {
    online: Boolean(s.lastSeenAt && Date.now() - s.lastSeenAt < COLLECTOR_ONLINE_MS),
    lastSeenAt: s.lastSeenAt || null,
    lastRuns: s.lastRuns || {},
    newsBody: s.newsBody || null, // 언론사별 뉴스 본문 읽기 성공·실패 (오늘)
  };
}
