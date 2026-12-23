// 노트북 관리 모듈 테스트. 진짜 git 저장소 두 개(GitHub 역할 + 노트북 역할)와 가짜 pm2·npm 으로 버튼 동작을 확인한다.
// 실행: npm run test:ops

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRunner } from '../agent/src/actions.js';
import { run } from '../agent/src/exec.js';
import { changedApps, managedApps, needsInstall, parseApps, secretValues, selfChanged, summarizePm2 } from '../agent/src/plan.js';
import { ACTIONS, canonicalString, checkRequest, clip, maskSecrets } from '../protocol.mjs';
import { sign, signingSecret, verify } from '../signing.mjs';

test('정해진 버튼만, 정해진 값만 받는다', () => {
  assert.equal(checkRequest('update', {}), null);
  assert.equal(checkRequest('restart', { app: 'mpc-worker' }), null);
  assert.match(checkRequest('shell', { cmd: 'rm -rf /' }), /알 수 없는 버튼/);
  assert.match(checkRequest('update', { cmd: 'ls' }), /모르는 값/);
  assert.match(checkRequest('restart', { app: 'a; rm -rf /' }), /올바르지 않아요/);
  assert.match(checkRequest('restart', {}), /올바르지 않아요/);
  assert.ok(Object.keys(ACTIONS).every((a) => !/exec|shell|cmd/.test(a)));
});

test('서명: 같은 키면 통과, 값이 하나라도 바뀌면 실패', () => {
  const c = { action: 'restart', args: { app: 'mpc-worker' }, createdAt: 1, expiresAt: 2 };
  c.signature = sign(c, 'id1', 'secret-xyz');
  assert.ok(verify(c, 'id1', 'secret-xyz'));
  assert.ok(!verify(c, 'id2', 'secret-xyz'));
  assert.ok(!verify({ ...c, action: 'stop' }, 'id1', 'secret-xyz'));
  assert.ok(!verify(c, 'id1', 'other'));
  assert.ok(!verify({ ...c, signature: undefined }, 'id1', 'secret-xyz'));
  assert.equal(canonicalString(c, 'id1'), 'id1|restart|mpc-worker|1|2');
  assert.equal(signingSecret({ COMMAND_SIGNING_SECRET: 'a' }), 'a');
  assert.equal(signingSecret({ OPS_SIGNING_SECRET: 'b', COMMAND_SIGNING_SECRET: 'a' }), 'b');
});

test('로그에서 비밀 값을 가린다', () => {
  const text = 'BINANCE_API_SECRET=abcd1234efgh\nconnect key: zzzyyyxxx\nhash 0123456789abcdef0123456789abcdef01\nmy-real-secret-value appears';
  const out = maskSecrets(text, ['my-real-secret-value']);
  assert.ok(!out.includes('abcd1234efgh'));
  assert.ok(!out.includes('zzzyyyxxx'));
  assert.ok(!out.includes('0123456789abcdef0123456789abcdef01'));
  assert.ok(!out.includes('my-real-secret-value'));
  assert.deepEqual(secretValues('A=short\nB="long-secret-1"\nC=true\nD=12345678\n# x=y'), ['long-secret-1']);
  assert.ok(clip('x'.repeat(20000)).length < 13000);
});

test('무엇을 재시작·설치할지', () => {
  const apps = parseApps('mpc-worker:worker, stock:stockbot, bad name:x, evil:../etc');
  assert.deepEqual(apps.map((a) => a.name), ['mpc-worker', 'stock']);
  const files = ['worker/src/a.js', 'worker/package.json', 'lib/x.js', 'ops/agent/src/index.js'];
  assert.deepEqual(changedApps(files, apps).map((a) => a.name), ['mpc-worker']);
  assert.ok(needsInstall(files, 'worker'));
  assert.ok(!needsInstall(files, 'stockbot'));
  assert.ok(selfChanged(files));
  // 모듈 안 프로그램은 모듈 맨 위 공용 파일이 바뀌어도 재시작
  const mods = managedApps('extra:tools/x, mpc-worker:other');
  assert.deepEqual(mods.map((a) => a.name), ['mpc-worker', 'mpc-market', 'mpc-stock', 'mpc-improve', 'extra']);
  assert.equal(mods[0].dir, 'worker');
  assert.deepEqual(changedApps(['marketwatch/compute.mjs'], mods).map((a) => a.name), ['mpc-market']);
  // stocktrade/engine.mjs 는 mpc-improve 도 쓴다 (stocktrade/laptop.mjs → replay.mjs → engine.mjs)
  assert.deepEqual(changedApps(['stocktrade/engine.mjs', 'stocktrade/ui/StocksConsole.jsx'], mods).map((a) => a.name), ['mpc-stock', 'mpc-improve']);
  assert.deepEqual(changedApps(['stocktrade/signing.mjs'], mods).map((a) => a.name), ['mpc-stock']);
  // mpc-improve: 자기 폴더, improve 맨 위 파일, 연결선 core/laptop.mjs, 다른 모듈의 노트북 공개 입구와 그 안 파일
  assert.deepEqual(changedApps(['improve/analyze.mjs'], mods).map((a) => a.name), ['mpc-improve']);
  assert.deepEqual(changedApps(['improve/core/laptop.mjs'], mods).map((a) => a.name), ['mpc-improve']);
  assert.deepEqual(changedApps(['improve/ui/ImproveConsole.jsx', 'improve/server/run.js', 'improve/core/server.js'], mods), []);
  assert.deepEqual(changedApps(['marketwatch/laptop.mjs'], mods).map((a) => a.name), ['mpc-market', 'mpc-improve']);
  assert.deepEqual(changedApps(['marketwatch/ui/MarketConsole.jsx', 'marketwatch/server/data.js'], mods), []);
  assert.deepEqual(changedApps(['marketwatch/collector/py/kr_snapshot.py'], mods).map((a) => a.name), ['mpc-market']);
  assert.ok(!selfChanged(['worker/src/a.js', 'ops/ui/OpsPanel.jsx']));
  const s = summarizePm2([{ name: 'mpc-worker', pm2_env: { status: 'online', restart_time: 3 }, monit: { memory: 50 * 1024 * 1024 } }], ['mpc-worker', 'x']);
  assert.deepEqual(s, [
    { name: 'mpc-worker', status: 'online', restarts: 3, memoryMb: 50, uptimeSince: null },
    { name: 'x', status: 'not_found' },
  ]);
});

// ---------------------------------------------------------------- 진짜 git 으로 시험

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function setup(opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ops-test-'));
  const origin = join(root, 'origin.git');
  const seed = join(root, 'seed');
  const laptop = join(root, 'laptop');
  execFileSync('git', ['init', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, seed]);
  for (const d of [seed]) {
    git(d, 'config', 'user.email', 't@t');
    git(d, 'config', 'user.name', 't');
  }
  fs.mkdirSync(join(seed, 'worker/src'), { recursive: true });
  fs.mkdirSync(join(seed, 'ops/agent/src'), { recursive: true });
  writeFileSync(join(seed, 'worker/src/index.js'), 'console.log(1)\n');
  writeFileSync(join(seed, 'worker/package.json'), '{"name":"w"}\n');
  writeFileSync(join(seed, 'worker/package-lock.json'), '{"lockfileVersion":3}\n');
  writeFileSync(join(seed, 'ops/agent/src/index.js'), 'console.log("agent")\n');
  writeFileSync(join(seed, 'README.md'), 'v1\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'v1');
  git(seed, 'push', '-q', 'origin', 'main');
  execFileSync('git', ['clone', '-q', origin, laptop]);

  // 가짜 pm2 / npm: 불린 내용을 calls.log 에 적고, jlist 는 상태 JSON 을 돌려준다
  const bin = join(root, 'bin');
  fs.mkdirSync(bin);
  const calls = join(root, 'calls.log');
  const errLog = join(root, 'worker-err.log');
  writeFileSync(errLog, Array.from({ length: 150 }, (_, i) => `err line ${i} BINANCE_API_KEY=supersecretkey123`).join('\n') + '\n');
  writeFileSync(
    join(bin, 'pm2'),
    `#!/bin/sh\necho "pm2 $*" >> ${calls}\nif [ "$1" = "jlist" ]; then\n  STATUS=$(cat ${root}/status 2>/dev/null || echo online)\n  echo '[{"name":"mpc-worker","pm2_env":{"status":"'$STATUS'","restart_time":1,"pm_err_log_path":"${errLog}","pm_out_log_path":"${errLog}"},"monit":{"memory":1048576}},{"name":"mpc-ops","pm2_env":{"status":"online"},"monit":{}}]'\nfi\nif [ "$1" = "stop" ]; then echo stopped > ${root}/status; fi\nif [ "$1" = "start" ] || [ "$1" = "restart" ]; then echo online > ${root}/status; fi\n`,
  );
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "npm $* @ $(pwd)" >> ${calls}\n[ -f package-lock.json ] && echo '{"lockfileVersion":3,"rewritten":true}' > package-lock.json\necho installed\n`);
  fs.chmodSync(join(bin, 'pm2'), 0o755);
  fs.chmodSync(join(bin, 'npm'), 0o755);

  const config = {
    repoDir: laptop,
    agentDir: join(laptop, 'ops/agent'),
    apps: parseApps(opts.apps || 'mpc-worker:worker'),
    selfName: 'mpc-ops',
    bins: { git: 'git', npm: join(bin, 'npm'), pm2: join(bin, 'pm2'), node: process.execPath },
    statePath: join(root, 'state.json'),
  };
  const runner = createRunner({ config, exec: run, fs, sleep: async () => {} });
  const push = (files, msg) => {
    git(seed, 'pull', '-q', 'origin', 'main');
    for (const [f, body] of Object.entries(files)) {
      fs.mkdirSync(join(seed, f, '..'), { recursive: true });
      writeFileSync(join(seed, f), body);
    }
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', msg);
    git(seed, 'push', '-q', 'origin', 'main');
  };
  const readCalls = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '');
  const clearCalls = () => fs.existsSync(calls) && fs.unlinkSync(calls);
  return { root, seed, laptop, runner, push, readCalls, clearCalls };
}

test('업데이트: git pull → 패키지 바뀐 프로그램만 npm install → 재시작, 되돌리기', async () => {
  const t = setup();
  let r = await t.runner.run('update');
  assert.equal(r.ok, true);
  assert.match(r.summary, /이미 최신/);

  t.push({ 'worker/src/index.js': 'console.log(2)\n', 'worker/package.json': '{"name":"w","v":2}\n' }, 'v2 worker');
  const before = git(t.laptop, 'rev-parse', 'HEAD');
  r = await t.runner.run('update');
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /v2 worker/);
  assert.match(t.readCalls(), /npm install --omit=dev .* @ .*\/laptop\/worker/);
  assert.match(t.readCalls(), /pm2 restart mpc-worker\n/);
  assert.ok(!t.readCalls().includes('--update-env'), '관리 프로그램 환경변수를 매매 프로그램에 넘기면 안 된다');
  assert.equal(r.selfRestart, false);

  // 매매 프로그램과 상관없는 변경 → 재시작 안 함
  t.clearCalls();
  t.push({ 'README.md': 'v3\n' }, 'v3 docs');
  r = await t.runner.run('update');
  assert.equal(r.ok, true);
  assert.match(r.output, /재시작하지 않았어요/);
  assert.ok(!t.readCalls().includes('restart'));

  // 되돌리기 → v2 로
  r = await t.runner.run('rollback');
  assert.equal(r.ok, true, r.output);
  assert.match(git(t.laptop, 'log', '-1', '--format=%s'), /v2 worker/);
  r = await t.runner.run('rollback');
  assert.equal(r.ok, false, '두 번 연속 되돌리기는 기록이 없어 막힌다');
  // 다시 업데이트하면 최신으로
  r = await t.runner.run('update');
  assert.match(git(t.laptop, 'log', '-1', '--format=%s'), /v3 docs/);
  assert.notEqual(git(t.laptop, 'rev-parse', 'HEAD'), before);
});

test('관리 프로그램 자기 코드가 바뀌면: 문법 검사 통과 시에만 스스로 재시작', async () => {
  const t = setup();
  t.push({ 'ops/agent/src/index.js': 'console.log("agent v2")\n' }, 'agent ok');
  let r = await t.runner.run('update');
  assert.equal(r.selfRestart, true, r.output);

  t.push({ 'ops/agent/src/index.js': 'console.log("broken"\n' }, 'agent broken');
  r = await t.runner.run('update');
  assert.equal(r.selfRestart, false);
  assert.equal(r.ok, false);
  assert.match(r.output, /문법 오류/);
});

test('노트북에서 직접 고친 파일이 있거나 main 이 아니면 업데이트를 막는다', async () => {
  const t = setup();
  writeFileSync(join(t.laptop, 'README.md'), 'local edit\n');
  let r = await t.runner.run('update');
  assert.equal(r.ok, false);
  assert.match(r.summary, /직접 고친 파일/);
  git(t.laptop, 'checkout', '-q', '--', 'README.md');

  // 무시되는 새 파일(.env 같은 것)은 상관없다
  writeFileSync(join(t.laptop, 'worker/.env'), 'X=1\n');
  r = await t.runner.run('update');
  assert.equal(r.ok, true);

  git(t.laptop, 'checkout', '-qb', 'feat/other');
  r = await t.runner.run('update');
  assert.equal(r.ok, false);
  assert.match(r.summary, /main 으로 바꾸기/);
  t.push({ 'worker/src/index.js': 'console.log(9)\n' }, 'v9');
  r = await t.runner.run('switch_main');
  assert.equal(r.ok, true, r.output);
  assert.equal(git(t.laptop, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.match(git(t.laptop, 'log', '-1', '--format=%s'), /v9/);
});

test('npm install 이 다시 쓴 package-lock.json 은 업데이트를 막지 않는다 (GitHub 버전으로 되돌림), 다른 파일은 그대로 막는다', async () => {
  const t = setup();
  // 사장님이 노트북에서 npm install 을 직접 돌려 lock 이 바뀐 상황
  writeFileSync(join(t.laptop, 'worker/package-lock.json'), '{"lockfileVersion":3,"byHand":true}\n');
  let r = await t.runner.run('status');
  assert.match(r.output, /package-lock\.json 1개 → \[업데이트\] 때 GitHub 버전으로 자동 되돌림/);
  assert.ok(!/업데이트가 막혀요/.test(r.output));
  t.push({ 'worker/src/index.js': 'console.log(5)\n', 'worker/package.json': '{"name":"w","v":5}\n' }, 'v5 worker');
  r = await t.runner.run('update');
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /package-lock\.json 1개는 GitHub 버전으로 되돌렸어요/);
  assert.match(git(t.laptop, 'log', '-1', '--format=%s'), /v5 worker/);
  // 업데이트 중 npm install 이 lock 을 또 고쳐도 끝나면 깨끗해서 다음 업데이트가 안 막힌다
  assert.match(t.readCalls(), /npm install --omit=dev/);
  assert.equal(git(t.laptop, 'status', '--porcelain', '--untracked-files=no'), '');
  // lock 과 다른 파일이 같이 바뀌면: lock 은 되돌리고 다른 파일 때문에 막는다
  writeFileSync(join(t.laptop, 'worker/package-lock.json'), '{"x":1}\n');
  writeFileSync(join(t.laptop, 'worker/src/index.js'), 'console.log("hand")\n');
  r = await t.runner.run('update');
  assert.equal(r.ok, false);
  assert.match(r.output, /worker\/src\/index\.js/);
  assert.ok(!r.output.includes('package-lock'));
});

test('켜기·끄기·재시작·에러 보기는 관리 대상만, 로그의 키는 가린다', async () => {
  const t = setup();
  let r = await t.runner.run('stop', { app: 'mpc-worker' });
  assert.equal(r.ok, true, r.summary);
  assert.match(r.summary, /stopped/);
  r = await t.runner.run('start', { app: 'mpc-worker' });
  assert.equal(r.ok, true);
  r = await t.runner.run('restart', { app: 'mpc-ops' });
  assert.equal(r.ok, false, '관리 프로그램 자신은 목록에 없으면 버튼으로 못 건드린다');
  r = await t.runner.run('logs', { app: 'mpc-worker' });
  assert.equal(r.ok, true);
  assert.match(r.output, /err line 149/);
  assert.ok(!r.output.includes('err line 49\n'), '최근 100줄만');
  // 가리기는 결과를 Firestore 에 쓸 때(index.js finish) 한다
  assert.ok(!maskSecrets(r.output).includes('supersecretkey123'));
  r = await t.runner.run('status');
  assert.equal(r.ok, true);
  assert.match(r.output, /브랜치: main/);
  assert.match(r.output, /\[mpc-worker\] online/);
  r = await t.runner.run('nope');
  assert.equal(r.ok, false);
});

test('pm2 에 없는 프로그램: .env 가 있으면 처음 켜고 pm2 save, 없으면 안내만', async () => {
  const t = setup({ apps: 'mpc-worker:worker,mpc-market:marketwatch/collector' });
  t.push({ 'marketwatch/collector/src/index.js': 'console.log(1)\n', 'marketwatch/compute.mjs': 'export const a = 1;\n' }, 'market v1');
  let r = await t.runner.run('update');
  assert.equal(r.ok, true, r.output);
  assert.match(r.output, /설정 파일이 없어서 켜지 않았어요/);
  assert.ok(!t.readCalls().includes('--name mpc-market'));

  writeFileSync(join(t.laptop, 'marketwatch/collector/.env'), 'X=1\n');
  t.clearCalls();
  r = await t.runner.run('start', { app: 'mpc-market' });
  assert.match(t.readCalls(), /npm install --omit=dev .* @ .*marketwatch\/collector/);
  assert.match(t.readCalls(), /pm2 start npm --name mpc-market --cwd .*marketwatch\/collector -- start/);
  assert.match(t.readCalls(), /pm2 save/);
  assert.match(r.output, /처음 등록/);
});
