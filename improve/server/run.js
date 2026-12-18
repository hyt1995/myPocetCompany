// 매일 개선 루프 — 사이트 쪽 (화면 데이터·카드 결정·노트북에 분석 요청).
// 계산은 노트북 mpc-improve(improve/agent)가 한다 (2026-12-18~): 원자료(14일)가 노트북 파일에 있어서.
// 사이트는 카드·요약 문서를 읽어 보여 주고, [승인] 때 규칙표·조사 설정 새 버전을 저장한다 (지금처럼).

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, where } from 'firebase/firestore';
import { setPath } from '../analyze.mjs';
import { CARD_OPEN_DAYS, COLLECTIONS } from '../protocol.mjs';
import { cleanSettings, getSettingsDoc, httpError, requireDb, saveRules, saveSettings } from '../core/server';

const DAY = 86400_000;
const clean = (v) => JSON.parse(JSON.stringify(v ?? null));

async function recentCards(days = 14) {
  const snap = await getDocs(query(collection(requireDb(), COLLECTIONS.cards), where('createdAt', '>=', Date.now() - days * DAY), orderBy('createdAt', 'desc'), limit(200)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// 노트북에 요청 (리스너로 받는다, 서명 없음 — 돈·코드와 무관한 계산 요청). action: run(지금 분석) | digest(디지스트만 새로)
export async function requestAgent(action) {
  if (!['run', 'digest'].includes(action)) throw httpError(400, '모르는 요청이에요.');
  await setDoc(doc(requireDb(), COLLECTIONS.status, 'request'), { action, at: Date.now() });
  return { requested: action, message: action === 'run' ? '노트북 mpc-improve 에 분석을 요청했어요. 1분쯤 뒤 새로고침하세요.' : '디지스트를 새로 만들도록 요청했어요.' };
}

// ---------------------------------------------------------------- 화면

export async function getOverview() {
  const db = requireDb();
  const [cards, runSnap, lock, agent] = await Promise.all([
    recentCards(30),
    getDocs(query(collection(db, COLLECTIONS.runs), orderBy('at', 'desc'), limit(1))),
    getDoc(doc(db, COLLECTIONS.status, 'run')),
    getDoc(doc(db, COLLECTIONS.status, 'agent')),
  ]);
  const now = Date.now();
  const isOpen = (c) => c.status === 'open' && now - c.createdAt <= CARD_OPEN_DAYS * DAY;
  return {
    open: cards.filter(isOpen),
    devApproved: cards.filter((c) => c.kind === 'dev' && c.status === 'approved'),
    decided: cards.filter((c) => !isOpen(c) && !(c.kind === 'dev' && c.status === 'approved')).slice(0, 20),
    lastRun: runSnap.docs[0]?.data() || null,
    lock: lock.exists() ? lock.data() : null,
    agent: agent.exists() ? agent.data() : null,
  };
}

// 결정: approve | reject | done(승인된 개발 카드를 다 만들었을 때)
export async function decideCard(id, decision, note = '') {
  const db = requireDb();
  const ref = doc(db, COLLECTIONS.cards, String(id || ''));
  const snap = await getDoc(ref);
  if (!snap.exists()) throw httpError(404, '카드를 찾지 못했어요.');
  const c = snap.data();
  const now = Date.now();
  const memo = String(note || '').slice(0, 300);

  if (decision === 'done') {
    if (!(c.kind === 'dev' && c.status === 'approved')) throw httpError(400, '승인된 개발 카드만 완료 처리할 수 있어요.');
    await setDoc(ref, { status: 'done', doneAt: now, note: memo }, { merge: true });
    await requestAgent('digest').catch(() => {});
    return { status: 'done' };
  }
  if (c.status !== 'open') throw httpError(409, '이미 결정된 카드예요.');
  if (now - c.createdAt > CARD_OPEN_DAYS * DAY) {
    await setDoc(ref, { status: 'expired', decidedAt: now }, { merge: true });
    throw httpError(409, `만든 지 ${CARD_OPEN_DAYS}일이 지나 만료됐어요. 다음 분석에서 숫자를 새로 계산해요.`);
  }
  if (decision === 'reject') {
    await setDoc(ref, { status: 'rejected', decidedAt: now, note: memo }, { merge: true });
    await requestAgent('digest').catch(() => {});
    return { status: 'rejected' };
  }
  if (decision !== 'approve') throw httpError(400, '승인·거절 중 하나를 골라 주세요.');

  let result = null;
  try {
    if (c.kind === 'strategy') {
      const r = await saveRules(c.memberId, c.newRules, `개선 제안 승인: ${c.title}`, { by: 'improve-card', expectVersion: c.baseVersion });
      result = { message: `${c.memberName} 규칙표 v${r.version} 저장. 노트북이 바로 받아 모의매매에 써요.`, version: r.version };
    } else if (c.kind === 'research') {
      const cur = await getSettingsDoc();
      let next = cur.settings;
      for (const x of c.patch) next = setPath(next, x.path, x.value);
      const { settings, problems } = cleanSettings(next);
      if (!settings) throw httpError(400, `조사 설정 검사 실패: ${problems.join(' ')}`);
      const r = await saveSettings(settings, { reason: `개선 제안 승인: ${c.title}`, by: 'improve-card' });
      result = { message: `조사 설정 v${r.version} 저장. 수집기가 다음 갱신부터 써요.`, version: r.version };
    } else {
      result = { message: '승인했어요. 다음 개발 세션(06:00·19:00)이 디지스트에서 보고 만들어요.' };
    }
  } catch (err) {
    if (err.status === 409 || /바뀐 내용이 없어요/.test(err.message)) {
      await setDoc(ref, { status: 'stale', decidedAt: now, error: err.message }, { merge: true });
    }
    throw err;
  }
  await setDoc(ref, clean({ status: 'approved', decidedAt: now, note: memo, result }), { merge: true });
  await requestAgent('digest').catch(() => {}); // 승인된 개발 카드가 다음 개발 세션 디지스트에 바로 보이게
  return { status: 'approved', result };
}
