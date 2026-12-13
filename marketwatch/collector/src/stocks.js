// 주식 자료: 파이썬(py/kr_snapshot.py, day-trader-skill-kr 의 토스·DART·KRX 코드)을 불러 JSON 을 받는다.

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { stockCandidates, stockMood, stockMoodInputs } from '../../compute.mjs';
import { config } from './config.js';

function runPython(args, timeoutMs = 180_000) {
  return new Promise((ok, fail) => {
    execFile(
      config.python,
      [resolve(config.root, 'py/kr_snapshot.py'), ...args],
      { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, env: process.env },
      (err, stdout, stderr) => {
        if (err) return fail(new Error(`파이썬 실행 실패: ${(stderr || err.message).slice(-400)}`));
        try {
          ok(JSON.parse(stdout.trim().split('\n').pop()));
        } catch {
          fail(new Error(`파이썬 결과를 읽지 못했어요: ${stdout.slice(-200)}`));
        }
      },
    );
  });
}

export async function collectStock(settings) {
  const s = settings.stock;
  const errors = [];
  let snap = null;
  try {
    snap = await runPython(['--top', String(s.topN), '--data-dir', config.dataDir]);
  } catch (err) {
    errors.push({ where: 'python', message: err.message });
  }
  errors.push(...(snap?.errors || []));
  const inputs = stockMoodInputs(snap);
  return {
    kind: 'stock',
    mood: stockMood(inputs),
    moodInputs: inputs,
    keys: snap?.keys || {},
    notes: snap?.notes || [],
    calendar: snap?.calendar || null,
    indices: snap?.indices || null,
    investors: snap?.investors || null,
    rankings: snap?.rankings
      ? {
          rankedAt: snap.rankings.rankedAt || null,
          amount: snap.rankings.amount.slice(0, s.topN),
          gainers: snap.rankings.gainers.slice(0, s.topN),
          losers: snap.rankings.losers.slice(0, 15),
        }
      : null,
    candidates: stockCandidates(snap?.rankings, snap?.warnings || {}, s.topN, 10),
    dart: snap?.dart || null,
    krx: snap?.krx || null,
    errors,
  };
}
