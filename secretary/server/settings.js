// 비서 지침·모델. mpc_sec_settings/main
//
// 처음 열 때 예전 비서(공용 직원 secretary-1)의 지침·모델·대화를 한 번 옮긴다.
//   - 지침: mpc_members/secretary-1.systemPrompt (+ 부서 공통 지침 mpc_departments/secretary 가 있으면 앞에 붙임)
//     사장님이 고친 적 없는 예전 기본 지침이면 새 기본 지침으로 바꾼다.
//   - 대화: mpc_members/secretary-1/messages (최근 200개) → 명령 기록(mpc_sec_commands, id = legacy-{메시지 id})
//   원본은 지우지 않는다. 문서 id 가 정해져 있어서 두 번 돌아도 같은 문서에 덮어쓴다.

import { doc, getDoc, setDoc, writeBatch } from 'firebase/firestore';
import { getDepartmentSettings, getMember, getMessages, httpError, requireDb } from '../core/server';
import { clean, pairLegacyMessages, SEC_COL, SETTINGS_DOC } from '../fields.js';
import { DEFAULT_PROMPT, LEGACY_DEFAULT_PROMPT } from '../prompts.js';

const LEGACY_MEMBER_ID = 'secretary-1';
const MAX_PROMPT_CHARS = 8000;
const MODEL_GRADES = ['cheap', 'smart'];

function toSettings(d = {}) {
  return {
    systemPrompt: typeof d.systemPrompt === 'string' ? d.systemPrompt : DEFAULT_PROMPT,
    model: MODEL_GRADES.includes(d.model) ? d.model : 'cheap',
    isDefaultPrompt: (d.systemPrompt ?? DEFAULT_PROMPT) === DEFAULT_PROMPT,
    migratedAt: d.migratedAt || null,
    migratedCount: d.migratedCount || 0,
    updatedAt: d.updatedAt || null,
  };
}

export async function getSettings() {
  const ref = doc(requireDb(), SEC_COL.settings, SETTINGS_DOC);
  const snap = await getDoc(ref);
  if (snap.exists()) return toSettings(snap.data());
  return toSettings(await migrateLegacy(ref));
}

async function migrateLegacy(ref) {
  const db = requireDb();
  let systemPrompt = DEFAULT_PROMPT;
  let model = 'cheap';
  let count = 0;
  try {
    const old = await getMember(LEGACY_MEMBER_ID);
    if (old) {
      const prompt = (old.systemPrompt || '').trim();
      if (prompt && prompt !== LEGACY_DEFAULT_PROMPT.trim()) systemPrompt = prompt;
      model = old.model;
      const { commonGuideline } = await getDepartmentSettings('secretary');
      if (commonGuideline && commonGuideline.trim()) systemPrompt = `${commonGuideline.trim()}\n\n${systemPrompt}`;

      const pairs = pairLegacyMessages(await getMessages(LEGACY_MEMBER_ID, 200));
      for (let i = 0; i < pairs.length; i += 400) {
        const batch = writeBatch(db);
        for (const p of pairs.slice(i, i + 400)) {
          batch.set(
            doc(db, SEC_COL.commands, `legacy-${p.legacyId}`),
            clean({
              text: p.text.slice(0, 4000),
              reply: p.reply,
              at: p.at,
              status: 'done',
              actions: [],
              costUsd: null,
              source: 'legacy',
              doneAt: p.at,
            }),
          );
        }
        await batch.commit();
      }
      count = pairs.length;
    }
  } catch (err) {
    // 옮기기에 실패해도 비서는 새 기본값으로 일한다. 다음에 열 때 다시 시도하도록 설정 문서를 만들지 않는다.
    console.error('[secretary] 예전 비서 옮기기 실패:', err.message);
    return { systemPrompt, model };
  }
  const data = { systemPrompt, model, migratedAt: Date.now(), migratedCount: count, updatedAt: Date.now() };
  await setDoc(ref, data, { merge: true });
  return data;
}

// 지침·모델 수정. resetPrompt: true 이면 기본 지침으로 되돌린다.
export async function updateSettings(fields = {}) {
  await getSettings(); // 옮기기가 먼저 끝나 있어야 한다
  const patch = {};
  if (typeof fields.systemPrompt === 'string') patch.systemPrompt = fields.systemPrompt.slice(0, MAX_PROMPT_CHARS);
  if (fields.resetPrompt === true) patch.systemPrompt = DEFAULT_PROMPT;
  if (MODEL_GRADES.includes(fields.model)) patch.model = fields.model;
  if (Object.keys(patch).length === 0) throw httpError(400, '바꿀 내용이 없어요.');
  patch.updatedAt = Date.now();
  await setDoc(doc(requireDb(), SEC_COL.settings, SETTINGS_DOC), patch, { merge: true });
  return getSettings();
}
