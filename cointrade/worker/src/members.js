// 전략(직원) 사본 읽기. 원본은 사이트에서 고치는 Firestore mpc_coin_members, mpc-coin 이 data/members.json 에 옮겨 적는다.
// Firestore 규칙이 열려 있으므로 여기서 다시 엄격하게 검사한다: 검사에 떨어진 전략은 실행하지 않는다.

import { PRESETS, missingMembers } from '../../presets.mjs';
import { validateRules } from '../../rules.mjs';
import { readJson, writeJson } from './data.js';
import { DATA_DIR, files } from './paths.js';

export function checkMembers(list) {
  const ok = [];
  const bad = {};
  for (const m of list || []) {
    const v = validateRules(m.rules);
    if (!v.ok || !/^[\w-]{1,60}$/.test(m.id || '')) { bad[m.id] = v.problems.slice(0, 3).join(' ') || '이름표가 이상해요'; continue; }
    ok.push({ id: m.id, name: String(m.name || m.id).slice(0, 60), group: String(m.group || '').slice(0, 20), control: Boolean(m.control), active: Boolean(m.active), activatedAt: Number(m.activatedAt) || 0, rulesVersion: Number(m.rulesVersion) || 1, rules: v.rules });
  }
  const order = new Map(PRESETS.map((p, i) => [p.id, i]));
  ok.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999) || a.name.localeCompare(b.name));
  return { ok, bad };
}

export const saveMembers = (list, dataDir = DATA_DIR) => writeJson(files(dataDir).members, list);
// 사본이 아직 없으면(손으로 돌릴 때) 기본 전략으로
export const loadMembers = (dataDir = DATA_DIR) => checkMembers(readJson(files(dataDir).members, null) || missingMembers([], 0)).ok;
