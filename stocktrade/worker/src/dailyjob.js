// 하루봉 과거 시험 자동 실행 (2026-12-30). 장 운영일 16:30 뒤 하루 한 번:
//   python3 -m stocklab marketdaily  (전 종목 일봉 이어받기, 토스 시세만 — 이 프로그램과 같은 토스 키를 환경 변수로 넘김)
//   python3 -m stocklab marketevents (DART 시장 전체 공시 이어받기, 키는 stocklab/.env — 없으면 건너뜀, 실패해도 다음 단계로)
//   python3 -m stocklab dailybt      (stocklab/specs/daily/*.json 규칙표 전부 → stocklab/data/report/dailybt_summary.json)
// 결과·실패는 노트북 파일 data/dailybt/run.json + 상태 문서 dailybt 칸(5분 신호에 같이, 쓰기 늘지 않음) → 디지스트.
// 주문 없음. Firestore 읽기 없음. 실패해도 매매 판단에는 영향 없음 (다른 프로세스).

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAILYBT_STEPS, dailyJobDue, errorLine, tailLines } from '../../daywork.mjs';
import { kst } from '../../protocol.mjs';

const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function runStep(step, env) {
  return new Promise((done) => {
    const t0 = Date.now();
    let out = '';
    let killed = false;
    const child = spawn('python3', step.args, { cwd: REPO_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (b) => {
      out = (out + b.toString('utf8')).slice(-8000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGTERM');
    }, step.timeoutMs);
    const finish = (code, err) => {
      clearTimeout(timer);
      const ok = !err && !killed && code === 0;
      const why = err ? String(err.message) : errorLine(out);
      done({ name: step.name, ok, code: code ?? null, sec: Math.round((Date.now() - t0) / 1000), tail: tailLines(err ? String(err.message) : out, ok ? 3 : 8), ...(why && !ok ? { why } : {}), ...(killed ? { timeout: true } : {}) });
    };
    child.on('error', (err) => finish(null, err));
    child.on('close', (code) => finish(code));
  });
}

export function startDailyJob({ config, log, noteError, isOpenToday }) {
  const dir = resolve(config.dataDir, 'dailybt');
  const file = resolve(dir, 'run.json');
  let last = {};
  try {
    if (existsSync(file)) last = JSON.parse(readFileSync(file, 'utf8')) || {};
  } catch (err) {
    noteError('하루봉 시험 기록 읽기', err);
  }
  let running = false;
  const save = () => {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(last, null, 1));
      renameSync(`${file}.tmp`, file);
    } catch (err) {
      noteError('하루봉 시험 기록 저장', err);
    }
  };
  // 이 프로그램의 토스 키를 stocklab 이 찾는 이름으로 (stocklab/sources/toss.py find_credentials). 값은 로그·상태에 안 남긴다.
  const env = { ...process.env, TOSS_CLIENT_ID: config.toss.clientId, TOSS_CLIENT_SECRET: config.toss.clientSecret, PYTHONUNBUFFERED: '1' };

  async function run() {
    running = true;
    const startedAt = Date.now();
    last = { ...last, tryAt: startedAt, running: true };
    save();
    log('[하루봉 시험] 시작: 전 종목 일봉 받기 → 과거 시험');
    const steps = [];
    for (const step of DAILYBT_STEPS) {
      const r = await runStep(step, env);
      steps.push(r);
      log(`[하루봉 시험] ${step.name} ${r.ok ? '성공' : '실패'} (${r.sec}초)`);
      if (!r.ok && step.optional) {
        r.optional = true; // 공시 이력 실패는 과거 시험을 막지 않는다 ('공시' 규칙표만 자료가 모자람)
        noteError(`하루봉 시험 ${step.name}`, r.why || (r.tail || []).slice(-1)[0] || '실패');
        continue;
      }
      if (!r.ok) break;
    }
    const ok = steps.length === DAILYBT_STEPS.length && steps.every((s) => s.ok || s.optional);
    const bad = steps.find((s) => !s.ok && !s.optional);
    last = {
      ...last,
      running: false,
      at: Date.now(),
      ok,
      sec: Math.round((Date.now() - startedAt) / 1000),
      steps,
      ...(ok ? { date: kst(startedAt).date } : {}),
      message: ok ? null : `${bad?.name || '?'} 실패${bad?.timeout ? ' (시간 초과)' : ''}: ${bad?.why || (bad?.tail || []).slice(-2).join(' / ')}`.slice(0, 300),
    };
    save();
    if (!ok) noteError('하루봉 과거 시험 자동 실행', last.message);
    running = false;
  }

  const timer = setInterval(() => {
    if (!dailyJobDue({ nowMs: Date.now(), last, open: isOpenToday(), running })) return;
    run().catch((err) => {
      running = false;
      noteError('하루봉 과거 시험 자동 실행', err);
    });
  }, 60_000);
  timer.unref?.();

  return {
    status: () => ({ running, date: last.date || null, tryAt: last.tryAt || null, at: last.at || null, ok: last.ok ?? null, sec: last.sec ?? null, message: last.message || null, steps: (last.steps || []).map((s) => ({ name: s.name, ok: s.ok, sec: s.sec })) }),
  };
}
