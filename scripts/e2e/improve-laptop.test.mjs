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

test('끝에서 끝까지: mpc-stock 이 하루 동안 수혜주 반응을 기록(react 칸) → 파일 → readReview → planDaily 0-D 숫자 (2026-12-27)', async () => {
  const { reactionReport, reactNeed, recordReact } = await import('../../stocktrade/react.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'imp-react-'));
  try {
    const day = '2026-12-28';
    const brief = { id: `${day}_0850`, at: at(day, '08:50'), stock: { themes: [{ name: '원전', leader: { symbol: '400000', name: '대장' }, followers: [{ symbol: '400001', name: '수혜1' }, { symbol: '400002', name: '수혜2' }] }], watch: [], avoid: [] } };
    const market = { stock: null, brief, news: null, themeBook: null };
    const rec = newDayRecord(day);
    // 대장: 09:05 +2% 에서 5분마다 +0.5%p → 09:35 +5% 에 닿음. 수혜1 은 그 뒤 5분마다 +0.3%, 수혜2 는 −0.2%
    for (let i = 0; i < 75; i += 1) {
      const nowMs = tickMs(day, i);
      const quotes = new Map([['400000', { price: 10200 + i * 50, base: 10000 }]]);
      recordTick(rec, { nowMs, market, quotes, members: [] });
      const need = reactNeed(rec, market, nowMs, quotes);
      const rq = new Map([...quotes].filter(([s]) => need.has(s)));
      if (need.has('400001')) rq.set('400001', { price: 10100 + i * 30, base: 10000 });
      if (need.has('400002')) rq.set('400002', { price: Math.max(9000, 10000 - i * 20), base: 10000 });
      recordReact(rec, { nowMs, market, quotes: rq });
    }
    assert.equal(rec.react.th['원전'].i, 6, '09:35 에 닿음');
    saveDayFile(dir, rec);
    const review = readReview(dir, keepFrom(day, 14));
    const members = reviewMembers([], []);
    const r = planDaily({ review: { members, trades: [], days: review.days }, settings: { stock: {} }, existing: [], now: at(day, '15:40'), trigger: 'laptop', tools: { ...tools, reaction: reactionReport } });
    const x = r.record.reaction;
    assert.deepEqual([x.days, x.themeDays, x.samples], [1, 1, 2]);
    assert.ok(x.horizons[0].follower.n === 2 && x.horizons[2].follower.n === 2);
    assert.equal(x.sim.n, 2, '둘 다 그때 +2.8%·−1.2% → 수혜주 A 범위 안');
    assert.ok(Object.keys(rec.syms).every((s) => s === '400000'), '하루 기록 syms 에는 수혜주가 안 들어감');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
