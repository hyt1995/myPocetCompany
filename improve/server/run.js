// 매일 개선 분석 (05:30 한국 시간 크론 + 화면 [지금 분석]) 과 카드 결정.
// 읽기: 주식 직원·장부(몇 개) + 지난 14일 모의 체결(많아야 수백 개) + 장중 하루 기록(많아야 14개) + 최근 카드 + 조사 설정. 하루 한 번만 (잠금).
// 쓰기: 카드 최대 3장 + 하루 기록 1개 + 잠금 1개.

import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, where } from 'firebase/firestore';
import { devProposals, moodCheck, moodProposals, planCards, replayProposals, researchProposals, setPath, strategyProposals, summarize, tripsOf } from '../analyze.mjs';
import { CARD_OPEN_DAYS, COLLECTIONS, LOOKBACK_DAYS, STRATEGY_LOOKBACK_DAYS, kstDate } from '../protocol.mjs';
import {
  MIN_REPLAY_DAYS,
  cleanSettings,
  describeRules,
  getReviewData,
  getSettingsDoc,
  httpError,
  missedReport,
  replayFidelity,
  replayRules,
  requireDb,
  saveRules,
  saveSettings,
  validateRules,
} from '../core/server';

const DAY = 86400_000;
const clean = (v) => JSON.parse(JSON.stringify(v ?? null));

async function recentCards(days = 14) {
  const snap = await getDocs(query(collection(requireDb(), COLLECTIONS.cards), where('createdAt', '>=', Date.now() - days * DAY), orderBy('createdAt', 'desc'), limit(200)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// 전략 제안의 새 규칙표를 만들어 검사한다 (주식 규칙표 검사를 통과해야 카드가 된다)
function withRules(p, member) {
  let rules = member.rules;
  for (const x of p.patch) rules = setPath(rules, x.path, x.value);
  const v = validateRules(rules);
  if (!v.ok) return null;
  return { ...p, newRules: v.rules, describe: describeRules(v.rules) };
}

export async function runDaily({ trigger = 'cron' } = {}) {
  const db = requireDb();
  const now = Date.now();
  const day = kstDate(now);
  const lockRef = doc(db, COLLECTIONS.status, 'run');
  const lock = await getDoc(lockRef);
  if (trigger !== 'button' && lock.exists() && lock.data().day === day) return { skipped: `오늘(${day}) 분석은 이미 했어요.` };
  await setDoc(lockRef, { day, at: now, trigger }, { merge: true });

  const [review, settingsDoc, existing] = await Promise.all([getReviewData(now - STRATEGY_LOOKBACK_DAYS * DAY), getSettingsDoc(), recentCards()]);
  const allTrips = tripsOf(review.trades);
  const weekTrips = allTrips.filter((t) => t.at >= now - LOOKBACK_DAYS * DAY);

  const summaries = review.members.map((m) => summarize(weekTrips.filter((t) => t.memberId === m.id), m));
  const records = (review.days || []).filter((r) => r?.tk?.length);
  const tools = { replay: replayRules, validate: validateRules, fidelity: replayFidelity, minDays: MIN_REPLAY_DAYS };
  const proposals = [];
  const replayInfo = [];
  for (const m of review.members) {
    // 전략 수정: 실제 거래에서 빼 보기(거래 20번 이상) / 장중 기록으로 다시 돌려 보기(기록 5일 이상) 중 더 많이 좋아지는 한 장
    const mine = [
      ...strategyProposals(allTrips.filter((t) => t.memberId === m.id), m, { days: STRATEGY_LOOKBACK_DAYS }),
      ...(m.active ? replayProposals(records, m, tools) : []),
      ...(m.active ? moodProposals(records, m, tools) : []),
    ]
      .map((p) => withRules(p, m))
      .filter(Boolean)
      .sort((a, b) => (b.numbers?.gain || 0) - (a.numbers?.gain || 0));
    if (mine[0]) proposals.push(mine[0]);
    if (m.rulesOk && records.length) {
      const base = replayRules(m.rules, records);
      replayInfo.push({
        memberId: m.id,
        days: base.days.length,
        trades: base.trades,
        pnl: base.pnl,
        winRate: base.winRate,
        fidelity: replayFidelity(m.id, m.rulesVersion, m.rules, records),
        missed: missedReport(m.id, m.rules, records),
        mood: moodCheck(records, m, tools), // 분위기 기준이 지켰는지·막았는지 (기준 없는 대조군·금액 조절과 같은 기록으로 비교)
      });
    }
  }
  proposals.push(...researchProposals(allTrips, settingsDoc.settings, { days: STRATEGY_LOOKBACK_DAYS }));
  const dayStats = review.members.map((m) => m.ledger?.dayStats).filter(Boolean);
  proposals.push(...devProposals(summaries, dayStats, { replayDays: records.length, minDays: MIN_REPLAY_DAYS }));

  const { cards, expire } = planCards(proposals, existing, now);
  for (const id of expire) await setDoc(doc(db, COLLECTIONS.cards, id), { status: 'expired', decidedAt: now }, { merge: true });
  const made = [];
  for (const c of cards) {
    const ref = doc(collection(db, COLLECTIONS.cards));
    await setDoc(ref, clean({ ...c, status: 'open', createdAt: now, day, trigger }));
    made.push({ id: ref.id, kind: c.kind, title: c.title });
  }

  // 하루 못 산 이유 상위 (직원별, 장부의 dayStats — 마지막 장 운영일)
  const blockers = review.members
    .filter((m) => m.ledger?.dayStats)
    .map((m) => {
      const d = m.ledger.dayStats;
      const top = (obj) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => ({ k, n }));
      return { memberId: m.id, name: m.name, day: d.day, ticks: d.ticks, notes: top(d.notes), skipped: top(d.skipped) };
    });

  const record = {
    day,
    at: now,
    trigger,
    tradesWeek: weekTrips.length,
    tradesStrategyWindow: allTrips.length,
    replayDays: records.map((r) => r.day).sort(),
    members: summaries.map((s) => {
      const m = review.members.find((x) => x.id === s.memberId);
      const rp = replayInfo.find((x) => x.memberId === s.memberId) || null;
      return { ...s, returnPct: m?.ledger?.returnPct ?? null, equity: m?.ledger?.equity ?? null, replay: rp };
    }),
    blockers,
    cards: made,
    expired: expire.length,
  };
  await setDoc(doc(db, COLLECTIONS.runs, day), clean(record));
  return { run: record };
}

// ---------------------------------------------------------------- 화면

export async function getOverview() {
  const db = requireDb();
  const [cards, runSnap, lock] = await Promise.all([
    recentCards(30),
    getDocs(query(collection(db, COLLECTIONS.runs), orderBy('at', 'desc'), limit(1))),
    getDoc(doc(db, COLLECTIONS.status, 'run')),
  ]);
  const now = Date.now();
  const isOpen = (c) => c.status === 'open' && now - c.createdAt <= CARD_OPEN_DAYS * DAY;
  return {
    open: cards.filter(isOpen),
    devApproved: cards.filter((c) => c.kind === 'dev' && c.status === 'approved'),
    decided: cards.filter((c) => !isOpen(c) && !(c.kind === 'dev' && c.status === 'approved')).slice(0, 20),
    lastRun: runSnap.docs[0]?.data() || null,
    lock: lock.exists() ? lock.data() : null,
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
    return { status: 'done' };
  }
  if (c.status !== 'open') throw httpError(409, '이미 결정된 카드예요.');
  if (now - c.createdAt > CARD_OPEN_DAYS * DAY) {
    await setDoc(ref, { status: 'expired', decidedAt: now }, { merge: true });
    throw httpError(409, `만든 지 ${CARD_OPEN_DAYS}일이 지나 만료됐어요. 다음 분석에서 숫자를 새로 계산해요.`);
  }
  if (decision === 'reject') {
    await setDoc(ref, { status: 'rejected', decidedAt: now, note: memo }, { merge: true });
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
      result = { message: '승인했어요. 다음 06:00 개발 세션이 디지스트에서 보고 만들어요.' };
    }
  } catch (err) {
    if (err.status === 409 || /바뀐 내용이 없어요/.test(err.message)) {
      await setDoc(ref, { status: 'stale', decidedAt: now, error: err.message }, { merge: true });
    }
    throw err;
  }
  await setDoc(ref, clean({ status: 'approved', decidedAt: now, note: memo, result }), { merge: true });
  return { status: 'approved', result };
}
