// 모듈을 가로지르는 통합 테스트 (모듈 경계 검사 밖, scripts/): 노트북 mpc-stock 이 쓴 파일 → mpc-improve 가 읽어 하루 분석.
// npm run test:improve 에 같이 돈다.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MIN_REPLAY_DAYS, describeRules, keepFrom, missedReport, readReview, replayFidelity, replayRules, reviewMembers, validateRules } from '../../improve/core/laptop.mjs';
import { planDaily } from '../../improve/daily.mjs';
import { PRESETS } from '../../stocktrade/protocol.mjs';
import { newDayRecord, recordTick, tickMs } from '../../stocktrade/replay.mjs';
import { appendFill, saveDayFile } from '../../stocktrade/review.mjs';

const KST = 9 * 3600_000;
const at = (d, hhmm) => Date.parse(`${d}T${hhmm}:00Z`) - KST;
const tools = { replay: replayRules, validate: validateRules, describe: describeRules, fidelity: replayFidelity, missed: missedReport, minDays: MIN_REPLAY_DAYS };

test('끝에서 끝까지: mpc-stock 이 쓴 파일 → readReview → planDaily (다시 돌려 보기·놓친 기회가 붙는다)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'imp-'));
  try {
    const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
    for (const day of days) {
      const rec = newDayRecord(day);
      for (let i = 0; i < 20; i += 1) {
        const nowMs = tickMs(day, i);
        const stock = { at: nowMs - 60_000, mood: { score: 60 }, candidates: [{ symbol: '111111', name: '가', changePct: 5 }] };
        recordTick(rec, { nowMs, market: { stock, brief: null }, quotes: new Map([['111111', { price: 10500 + i * 20, base: 10000 }]]), members: [] });
      }
      saveDayFile(dir, rec);
    }
    appendFill(dir, { id: 'f1', side: 'sell', mode: 'paper', memberId: 'stk-control', symbol: '111111', name: '가', pnl: -5000, pnlPct: -2.5, holdMin: 5, reason: '손절 2.5%', at: at('2026-12-18', '09:30'), entryContext: { stockMood: 60, stockAgeMin: 1, changePct: 5 } });
    const files = readReview(dir, keepFrom('2026-12-18', 14));
    assert.deepEqual(files.days.map((d) => d.day), [...days].reverse());
    assert.equal(files.trades.length, 1);
    const members = reviewMembers([{ id: 'stk-control', name: '대조군', active: true, rules: PRESETS[0].rules }], []);
    const r = planDaily({ review: { members, ...files }, settings: { stock: { moverNews: 8 } }, existing: [], now: at('2026-12-18', '15:40'), tools });
    assert.deepEqual(r.record.replayDays, days);
    assert.equal(r.record.tradesWeek, 1);
    const rp = r.record.members[0].replay;
    assert.equal(rp.days, 5, '장중 기록 5일로 다시 돌려 본 숫자');
    assert.ok(rp.missed, '놓친 기회도 계산');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
