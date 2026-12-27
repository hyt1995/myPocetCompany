// 개선 루프 원자료를 노트북 파일에 둔다 (2026-12-18~, 수정 지시서 #2). Firebase 를 쓰지 않는다 → stocktrade/test 에서 테스트.
//
// 노트북 mpc-stock 이 쓰고, 노트북 mpc-improve 가 읽는다 (공개 입구 stocktrade/laptop.mjs 로만).
//   <dir>/days/YYYY-MM-DD.json    장중 하루 기록 (replay.mjs 의 newDayRecord·recordTick 형식). 판단마다 통째로 다시 쓴다 (임시 파일 → 이름 바꾸기).
//   <dir>/fills/YYYY-MM-DD.jsonl  모의 체결 1건 = 1줄 (Firestore mpc_stk_trades 와 같은 내용 + id, 매수 context·매도 entryContext 포함)
//   <dir>/.backfilled             예전 Firestore 기록(mpc_stk_days·모의 체결)을 처음 한 번 옮겼다는 표시
// 날짜는 한국 날짜. 14일(KEEP_DAYS) 지난 파일은 지운다. 화면에 쓰이는 mpc_stk_trades·장부·보유는 Firestore 에 그대로 둔다.

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { kst, validateRules } from './protocol.mjs';

export const KEEP_DAYS = 14; // 개선 루프의 근거 기간(전략 제안 14일)과 같다
export const REVIEW_DIR = 'stocktrade/worker/data/review'; // 저장소 기준 (노트북). .gitignore 의 stocktrade/worker/data/ 안

const DAY_RE = /^(\d{4}-\d{2}-\d{2})\.(json|jsonl)$/;
const DAY_MS = 86400_000;

export const reviewDir = (repoDir) => resolve(repoDir, REVIEW_DIR);
const sub = (dir, name) => {
  const p = join(dir, name);
  mkdirSync(p, { recursive: true });
  return p;
};
const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
// 오늘 기준 남길 첫날 (오늘 포함 KEEP_DAYS 일. 예: 12/18 이면 12/05 부터)
export const keepFrom = (today, keep = KEEP_DAYS) => shiftDay(today, -(keep - 1));

function writeAtomic(path, text) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path); // 같은 폴더 안 이름 바꾸기는 한 번에 일어난다 → 중간에 꺼져도 반쯤 쓴 파일이 남지 않는다
}

// ---------------------------------------------------------------- 하루 기록

export function saveDayFile(dir, rec) {
  if (!rec?.day) return;
  writeAtomic(join(sub(dir, 'days'), `${rec.day}.json`), JSON.stringify({ ...rec, updatedAt: Date.now() }));
}

export function loadDayFile(dir, day) {
  const p = join(dir, 'days', `${day}.json`);
  if (!existsSync(p)) return null;
  try {
    const d = JSON.parse(readFileSync(p, 'utf8'));
    return d?.day === day && Array.isArray(d.tk) ? d : null;
  } catch {
    return null; // 깨진 파일은 없는 것으로 (새로 시작)
  }
}

// ---------------------------------------------------------------- 모의 체결

// 모의 체결 1건을 그날 파일에 한 줄 덧붙인다. 같은 id 가 이미 있으면 다시 쓰지 않는다 (처음 옮기기와 겹칠 때).
export function appendFill(dir, trade) {
  if (!trade || trade.mode === 'live' || !trade.at) return false;
  const day = kst(trade.at).date;
  const p = join(sub(dir, 'fills'), `${day}.jsonl`);
  if (trade.id && existsSync(p) && readFileSync(p, 'utf8').includes(`"id":${JSON.stringify(trade.id)}`)) return false;
  appendFileSync(p, `${JSON.stringify(trade)}\n`);
  return true;
}

function readFills(path) {
  const out = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // 마지막 줄이 쓰다 끊겼으면 건너뛴다
    }
  }
  return out;
}

const filesIn = (dir, name) => (existsSync(join(dir, name)) ? readdirSync(join(dir, name)).map((f) => f.match(DAY_RE)).filter(Boolean) : []);

// 개선 루프가 읽는 원자료: sinceDay(포함) 이후 하루 기록과 모의 체결. Firestore 를 읽지 않는다.
export function readReview(dir, sinceDay) {
  const days = filesIn(dir, 'days')
    .filter((m) => m[2] === 'json' && m[1] >= sinceDay)
    .map((m) => loadDayFile(dir, m[1]))
    .filter(Boolean)
    .sort((a, b) => (a.day < b.day ? 1 : -1));
  const trades = filesIn(dir, 'fills')
    .filter((m) => m[2] === 'jsonl' && m[1] >= sinceDay)
    .flatMap((m) => readFills(join(dir, 'fills', m[0])))
    .filter((t) => t.mode !== 'live')
    .sort((a, b) => b.at - a.at);
  return { days, trades };
}

// KEEP_DAYS 지난 파일 지우기. 지운 파일 수를 돌려준다.
export function pruneReview(dir, today, keep = KEEP_DAYS) {
  const from = keepFrom(today, keep);
  let n = 0;
  for (const name of ['days', 'fills']) {
    for (const m of filesIn(dir, name)) {
      if (m[1] < from) {
        unlinkSync(join(dir, name, m[0]));
        n += 1;
      }
    }
  }
  return n;
}

export const isBackfilled = (dir) => existsSync(join(dir, '.backfilled'));

// 예전 Firestore 기록을 처음 한 번 파일로 옮긴다 (노트북이 읽어서 넘겨 줌). 이미 있는 날 파일은 건드리지 않는다.
export function backfillReview(dir, { days = [], trades = [] }, today) {
  const from = keepFrom(today);
  let nDays = 0;
  let nFills = 0;
  for (const d of days) {
    if (!d?.day || d.day < from || !Array.isArray(d.tk) || loadDayFile(dir, d.day)) continue;
    saveDayFile(dir, d);
    nDays += 1;
  }
  for (const t of [...trades].sort((a, b) => a.at - b.at)) if (kst(t.at).date >= from && appendFill(dir, t)) nFills += 1;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.backfilled'), JSON.stringify({ at: Date.now(), days: nDays, fills: nFills }));
  return { days: nDays, fills: nFills };
}

// ---------------------------------------------------------------- 직원 요약 (개선 루프용)

// 직원 + 장부 문서 → 개선 루프가 쓰는 모양 (예전 사이트 getReviewData 와 같다)
export function reviewMembers(members = [], ledgers = []) {
  const L = new Map(ledgers.map((l) => [l.id || l.memberId, l]));
  return members.map((m) => {
    const v = validateRules(m.rules);
    const l = L.get(m.id) || null;
    return {
      id: m.id,
      name: m.name,
      active: Boolean(m.active),
      rules: v.ok ? v.rules : m.rules,
      rulesOk: v.ok,
      rulesVersion: m.rulesVersion || 1,
      twinOf: m.twinOf || null, // 쌍둥이 직원이면 원본 직원 id (개선 루프 '쌍둥이 vs 원본 같은 기간', 2026-12-28)
      createdAt: m.rosterAddedAt || m.createdAt || null,
      ledger: l && { returnPct: l.returnPct ?? null, equity: l.equity ?? null, realizedPnl: l.realizedPnl ?? 0, wins: l.wins || 0, losses: l.losses || 0, initialCash: l.initialCash, dayStats: l.dayStats || null },
    };
  });
}
