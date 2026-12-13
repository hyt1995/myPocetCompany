// 시장 현황판 읽기·쓰기 (사이트). 화면을 열 때만 읽는다 (문서 6개).

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { COLLECTIONS, COLLECTOR_ONLINE_MS, DEFAULT_SETTINGS, cleanSettings, diffSettings } from '../protocol.mjs';
import { httpError, requireDb } from '../core/server';
import { hasPerplexity } from './perplexity';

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
  const [coin, stock, brief, status, request, settings] = await Promise.all([
    read(COLLECTIONS.latest, 'coin'),
    read(COLLECTIONS.latest, 'stock'),
    read(COLLECTIONS.latest, 'brief'),
    read(COLLECTIONS.status, 'collector'),
    read(COLLECTIONS.status, 'request'),
    getSettingsDoc(),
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
