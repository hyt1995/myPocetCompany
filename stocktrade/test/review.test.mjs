// 개선 루프 원자료 노트북 파일 테스트 (수정 지시서 #2 A): npm run test:stocktrade

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PRESETS } from '../protocol.mjs';
import { newDayRecord, recordTick, tickMs } from '../replay.mjs';
import { KEEP_DAYS, appendFill, backfillReview, isBackfilled, keepFrom, loadDayFile, pruneReview, readReview, reviewMembers, saveDayFile } from '../review.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'review-'));
const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const market = { stock: { at: 0, mood: { score: 60 }, candidates: [{ symbol: '111111', name: '가', changePct: 5 }] }, brief: null };
const quotes = (p) => new Map([['111111', { price: p, prevClose: 10000 }]]);

function tick(rec, i) {
  const nowMs = tickMs(rec.day, i);
  return recordTick(rec, { nowMs, market: { ...market, stock: { ...market.stock, at: nowMs - 60_000 } }, quotes: quotes(10500 + i * 10), members: [] });
}

test('하루 기록: 파일에 쓰고, 노트북을 다시 켜도 파일에서 읽어 이어서 쌓인다', () => {
  const dir = tmp();
  try {
    const day = '2026-12-18';
    // 켜져 있는 동안 3번 판단 → 판단마다 파일에 통째로 다시 씀
    let rec = newDayRecord(day);
    for (const i of [0, 1, 2]) {
      tick(rec, i);
      saveDayFile(dir, rec);
    }
    assert.deepEqual(loadDayFile(dir, day).tk, [0, 1, 2]);
    // 다시 켬 (노트북 재부팅): 메모리는 비고, 파일에서 읽어 이어 씀 — worker openDay() 와 같은 순서
    rec = null;
    const saved = loadDayFile(dir, day);
    rec = { ...newDayRecord(day), ...saved };
    for (const i of [3, 4]) {
      tick(rec, i);
      saveDayFile(dir, rec);
    }
    const back = loadDayFile(dir, day);
    assert.deepEqual(back.tk, [0, 1, 2, 3, 4]);
    assert.equal(back.syms['111111'].px.filter((x) => x != null).length, 5);
    // 임시 파일이 남지 않는다 (이름 바꾸기로 한 번에)
    assert.deepEqual(readdirSync(join(dir, 'days')), [`${day}.json`]);
    // 깨진 파일은 없는 것으로
    writeFileSync(join(dir, 'days', '2026-12-17.json'), '{"day":"2026-12-17","tk":[0,');
    assert.equal(loadDayFile(dir, '2026-12-17'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('모의 체결: 날짜별 한 줄씩, 같은 id 는 한 번만, 실전 체결은 안 씀, 읽을 때 기간·최신순', () => {
  const dir = tmp();
  try {
    const buy = { id: 'a1', side: 'buy', mode: 'paper', memberId: 'm', symbol: '111111', at: at('2026-12-17', '09:10'), context: { stockMood: 60 } };
    const sell = { id: 'a2', side: 'sell', mode: 'paper', memberId: 'm', symbol: '111111', at: at('2026-12-18', '10:00'), pnl: 1000, entryContext: { stockMood: 60 } };
    assert.ok(appendFill(dir, buy));
    assert.ok(appendFill(dir, sell));
    assert.ok(!appendFill(dir, sell), '같은 id 다시 안 씀');
    assert.ok(!appendFill(dir, { id: 'l1', mode: 'live', at: sell.at }), '실전 체결은 파일에 안 씀');
    // 쓰다 끊긴 마지막 줄은 건너뜀
    writeFileSync(join(dir, 'fills', '2026-12-18.jsonl'), `${readFileSync(join(dir, 'fills', '2026-12-18.jsonl'), 'utf8')}{"id":"broken`);
    const all = readReview(dir, '2026-12-01');
    assert.deepEqual(all.trades.map((t) => t.id), ['a2', 'a1']);
    assert.equal(all.trades[0].entryContext.stockMood, 60, '판단 근거(entryContext)가 같이 남는다');
    assert.deepEqual(readReview(dir, '2026-12-18').trades.map((t) => t.id), ['a2']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(`${KEEP_DAYS}일 지난 파일은 지운다 (오늘 포함 ${KEEP_DAYS}일 남김)`, () => {
  const dir = tmp();
  try {
    const today = '2026-12-18';
    assert.equal(keepFrom(today), '2026-12-05');
    for (const d of ['2026-12-01', '2026-12-04', '2026-12-05', '2026-12-18']) {
      saveDayFile(dir, { ...newDayRecord(d), tk: [0] });
      appendFill(dir, { id: d, mode: 'paper', at: at(d, '10:00') });
    }
    assert.equal(pruneReview(dir, today), 4); // 12/01·12/04 의 하루 기록·체결
    const left = readReview(dir, '2000-01-01');
    assert.deepEqual(left.days.map((x) => x.day), ['2026-12-18', '2026-12-05']);
    assert.deepEqual(left.trades.map((x) => x.id), ['2026-12-18', '2026-12-05']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('처음 한 번: 예전 Firestore 기록을 파일로 옮기고 표시, 이미 있는 날은 건드리지 않음', () => {
  const dir = tmp();
  try {
    const today = '2026-12-18';
    saveDayFile(dir, { ...newDayRecord('2026-12-17'), tk: [0, 1, 2] }); // 이미 파일로 쓴 날
    const old = {
      days: [
        { ...newDayRecord('2026-12-17'), tk: [0] },
        { ...newDayRecord('2026-12-16'), tk: [0, 1] },
        { ...newDayRecord('2026-11-20'), tk: [0] }, // 14일 밖
      ],
      trades: [
        { id: 'x1', mode: 'paper', side: 'sell', at: at('2026-12-16', '11:00') },
        { id: 'x2', mode: 'paper', side: 'buy', at: at('2026-12-16', '09:30') },
      ],
    };
    assert.ok(!isBackfilled(dir));
    assert.deepEqual(backfillReview(dir, old, today), { days: 1, fills: 2 });
    assert.ok(isBackfilled(dir));
    assert.deepEqual(loadDayFile(dir, '2026-12-17').tk, [0, 1, 2], '이미 있던 파일 그대로');
    assert.deepEqual(loadDayFile(dir, '2026-12-16').tk, [0, 1]);
    assert.equal(loadDayFile(dir, '2026-11-20'), null);
    // 두 번 해도 체결이 겹치지 않는다
    backfillReview(dir, old, today);
    assert.equal(readReview(dir, '2026-12-01').trades.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('직원 요약: 규칙표 검사·장부 숫자 (예전 사이트 getReviewData 와 같은 모양)', () => {
  const [m] = reviewMembers(
    [{ id: 'stk-theme-leader', name: '테마', active: true, rules: PRESETS[0].rules, rulesVersion: 3 }, { id: 'bad', name: '고장', rules: { x: 1 } }],
    [{ id: 'stk-theme-leader', returnPct: 1.2, equity: 10_120_000, wins: 2, losses: 1, dayStats: { day: '2026-12-18', ticks: 75 } }],
  );
  assert.equal(m.rulesOk, true);
  assert.equal(m.rulesVersion, 3);
  assert.equal(m.ledger.returnPct, 1.2);
  assert.equal(m.ledger.dayStats.ticks, 75);
  const bad = reviewMembers([{ id: 'bad', name: '고장', rules: { x: 1 } }], [])[0];
  assert.equal(bad.rulesOk, false);
  assert.equal(bad.ledger, null);
});

test('노트북 mpc-stock 은 하루 기록을 Firestore 에 더 쓰지 않는다 (mpc_stk_days 는 처음 옮길 때 읽기만)', () => {
  const src = (f) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
  const store = src('../worker/src/store.js');
  const index = src('../worker/src/index.js');
  assert.ok(!/setDoc\(doc\(db, COLLECTIONS\.days/.test(store), 'store.js 에 mpc_stk_days 쓰기가 없어야 함');
  assert.ok(!/saveDay\b|loadDay\b/.test(index), 'index.js 가 Firestore 하루 기록 함수를 부르지 않음');
  assert.ok(/saveDayFile\(reviewDir, dayRec\)/.test(index));
  assert.ok(/appendFill\(reviewDir/.test(index));
  assert.ok(existsSync(fileURLToPath(new URL('../laptop.mjs', import.meta.url))));
});
