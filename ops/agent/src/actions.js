// 버튼별 실제 동작. 정해진 git·npm·pm2 명령만 쓴다.
// createRunner 에 exec 등을 넣어 만들기 때문에 테스트에서는 가짜로 바꿔 끼울 수 있다.

import { DEPLOY_BRANCH } from '../../protocol.mjs';
import { changedApps, needsInstall, selfChanged, selfCheckFiles, splitDirty, summarizePm2, tailLines } from './plan.js';

export function createRunner({ config, exec, fs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const repo = config.repoDir;
  const { git, npm, pm2, node } = config.bins;
  const managed = config.apps.map((a) => a.name);

  const fail = (summary, output = '') => ({ ok: false, summary, output });
  const appOf = (name) => config.apps.find((a) => a.name === name);

  // pm2 에 아직 없는 프로그램을 처음 켠다 (노트북에 그 폴더 .env 가 있어야). 'started' | 'registered' | 'no-env' | 'failed'
  async function firstStart(app, lines) {
    const names = (await pm2List()).map((p) => p.name);
    if (names.includes(app.name)) return 'registered';
    const dir = `${repo}/${app.dir}`;
    if (!fs.existsSync(`${dir}/.env`)) {
      lines.push(`[${app.name}] 아직 노트북에 설정 파일이 없어서 켜지 않았어요 (${app.dir}/.env 를 만든 뒤 [켜기]).`);
      return 'no-env';
    }
    if (!fs.existsSync(`${dir}/node_modules`)) {
      lines.push(`[${app.name}] 처음이라 npm install …`);
      const r = await npmInstall(app.dir);
      if (r.code !== 0) {
        lines.push(`[${app.name}] npm install 실패:\n${tailLines(r.stdout + r.stderr, 15)}`);
        return 'failed';
      }
    }
    const r = await sh(pm2, ['start', 'npm', '--name', app.name, '--cwd', dir, '--', 'start']);
    if (r.code !== 0) {
      lines.push(`[${app.name}] 처음 켜기 실패: ${(r.stderr || r.stdout).trim()}`);
      return 'failed';
    }
    await sh(pm2, ['save']);
    lines.push(`[${app.name}] pm2 에 처음 등록하고 켰어요 (pm2 save 까지).`);
    return 'started';
  }

  async function sh(cmd, args, opts = {}) {
    const r = await exec(cmd, args, { cwd: repo, ...opts });
    return r;
  }

  async function gitOut(args) {
    const r = await sh(git, args);
    if (r.code !== 0) throw new Error(`git ${args.join(' ')} 실패: ${(r.stderr || r.stdout).trim()}`);
    return r.stdout.trim();
  }

  const head = () => gitOut(['rev-parse', 'HEAD']);
  const branch = () => gitOut(['rev-parse', '--abbrev-ref', 'HEAD']);
  const subject = (rev = 'HEAD') => gitOut(['log', '-1', '--format=%h %s (%cd)', '--date=format:%m-%d %H:%M', rev]);

  // 추적 중인 파일을 노트북에서 직접 고쳤는지 (새 파일·.env 같은 무시 파일은 상관없음)
  async function dirtyFiles() {
    const r = await sh(git, ['status', '--porcelain', '--untracked-files=no']);
    if (r.code !== 0) throw new Error(`git status 실패: ${(r.stderr || r.stdout).trim()}`);
    return r.stdout.split('\n').filter((l) => l.trim());
  }

  // npm install 이 다시 쓴 package-lock.json 만 GitHub 버전으로 되돌린다 → 남은 '직접 고친 파일' 목록을 돌려준다
  async function cleanLocks(lines) {
    const { locks, others } = splitDirty(await dirtyFiles());
    if (locks.length) {
      const r = await sh(git, ['checkout', '--', ...locks]);
      if (r.code !== 0) return [...others, ...locks.map((f) => ` M ${f}`)];
      lines?.push(`npm install 이 고친 package-lock.json ${locks.length}개는 GitHub 버전으로 되돌렸어요 (설치된 패키지는 그대로): ${locks.join(', ')}`);
    }
    return others;
  }

  // npm install 뒤: 그 폴더 package-lock.json 이 바뀌었으면 되돌려 다음 업데이트가 막히지 않게
  async function npmInstall(dir) {
    const r = await sh(npm, ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: `${repo}/${dir}`, timeoutMs: 300_000 });
    await sh(git, ['checkout', '--', `${dir}/package-lock.json`]); // 파일이 없거나 안 바뀌었으면 아무 일 없음
    return r;
  }

  async function pm2List() {
    const r = await sh(pm2, ['jlist']);
    if (r.code !== 0) throw new Error(`pm2 jlist 실패: ${(r.stderr || r.stdout).trim()}`);
    const start = r.stdout.indexOf('[');
    return JSON.parse(start >= 0 ? r.stdout.slice(start) : '[]');
  }

  async function appsSummary() {
    try {
      return summarizePm2(await pm2List(), [...managed, config.selfName]);
    } catch (e) {
      return [{ name: 'pm2', status: 'error', error: e.message }];
    }
  }

  function readState() {
    try {
      return JSON.parse(fs.readFileSync(config.statePath, 'utf8'));
    } catch {
      return {};
    }
  }
  function writeState(state) {
    fs.writeFileSync(config.statePath, JSON.stringify(state, null, 2));
  }

  // 코드가 old → new 로 바뀐 뒤: 필요한 npm install, 바뀐 프로그램 재시작, 자기 자신 재시작 준비
  async function applyChanges(oldRev, newRev, lines) {
    const files = (await gitOut(['diff', '--name-only', oldRev, newRev])).split('\n').filter(Boolean);
    lines.push(`바뀐 파일 ${files.length}개`);
    let ok = true;

    const apps = changedApps(files, config.apps);
    if (!apps.length) lines.push('매매 프로그램 쪽은 바뀐 게 없어서 재시작하지 않았어요.');
    const touched = [];
    for (const app of apps) {
      const reg = await firstStart(app, lines);
      if (reg === 'no-env') continue;
      if (reg === 'failed') {
        ok = false;
        continue;
      }
      touched.push(app.name);
      if (reg === 'started') continue;
      if (needsInstall(files, app.dir)) {
        lines.push(`[${app.name}] 패키지가 바뀌어 npm install …`);
        const r = await npmInstall(app.dir);
        lines.push(tailLines(r.stdout + r.stderr, 15));
        if (r.code !== 0) {
          ok = false;
          lines.push(`[${app.name}] npm install 실패 → 재시작하지 않았어요.`);
          continue;
        }
      }
      // --update-env 는 쓰지 않는다: 관리 프로그램의 환경변수가 매매 프로그램 .env 를 덮어쓰면 안 된다
      const r = await sh(pm2, ['restart', app.name]);
      lines.push(r.code === 0 ? `[${app.name}] 재시작했어요.` : `[${app.name}] 재시작 실패: ${(r.stderr || r.stdout).trim()}`);
      if (r.code !== 0) ok = false;
    }

    if (touched.length) {
      await sleep(5000);
      const summary = await appsSummary();
      for (const s of summary.filter((x) => touched.includes(x.name))) {
        lines.push(`[${s.name}] 5초 뒤 상태: ${s.status}${s.restarts != null ? `, 재시작 ${s.restarts}회` : ''}`);
        if (s.status !== 'online') ok = false;
      }
    }

    let selfRestart = false;
    if (selfChanged(files)) {
      if (needsInstall(files, 'ops/agent')) {
        const r = await sh(npm, ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: config.agentDir, timeoutMs: 300_000 });
        if (r.code !== 0) {
          lines.push('노트북 관리 프로그램 패키지 설치 실패 → 관리 프로그램은 예전 코드로 계속 돌아요.');
          return { ok: false, selfRestart: false };
        }
      }
      const bad = [];
      for (const f of selfCheckFiles(files)) {
        if (!fs.existsSync(`${repo}/${f}`)) continue;
        const r = await sh(node, ['--check', `${repo}/${f}`]);
        if (r.code !== 0) bad.push(`${f}: ${(r.stderr || '').trim().split('\n')[0]}`);
      }
      if (bad.length) {
        lines.push(`노트북 관리 프로그램 새 코드에 문법 오류가 있어 관리 프로그램은 재시작하지 않았어요:\n${bad.join('\n')}`);
        ok = false;
      } else {
        lines.push('노트북 관리 프로그램도 바뀌어서 결과를 보낸 뒤 스스로 재시작해요.');
        selfRestart = true;
      }
    }
    return { ok, selfRestart };
  }

  const actions = {
    async status() {
      const lines = [];
      const [b, h] = [await branch(), await subject()];
      lines.push(`브랜치: ${b}`, `지금 버전: ${h}`);
      const f = await sh(git, ['fetch', '--quiet', 'origin', DEPLOY_BRANCH], { timeoutMs: 60_000 });
      let behind = null;
      if (f.code === 0) {
        behind = Number(await gitOut(['rev-list', '--count', `HEAD..origin/${DEPLOY_BRANCH}`]));
        lines.push(behind ? `GitHub ${DEPLOY_BRANCH} 에 새 버전 ${behind}개 → [업데이트] 가능` : `GitHub ${DEPLOY_BRANCH} 버전과 같아요 (최신).`);
      } else {
        lines.push(`GitHub 확인 실패: ${(f.stderr || f.stdout).trim()}`);
      }
      const { locks, others: dirty } = splitDirty(await dirtyFiles());
      if (locks.length) lines.push(`npm install 이 고친 package-lock.json ${locks.length}개 → [업데이트] 때 GitHub 버전으로 자동 되돌림 (막지 않음)`);
      if (dirty.length) lines.push(`노트북에서 직접 고친 파일 ${dirty.length}개 (업데이트가 막혀요):\n${dirty.join('\n')}`);
      const apps = await appsSummary();
      for (const a of apps) lines.push(`[${a.name}] ${a.status}${a.memoryMb != null ? ` · ${a.memoryMb}MB` : ''}${a.restarts != null ? ` · 재시작 ${a.restarts}회` : ''}`);
      return { ok: true, summary: behind ? `새 버전 ${behind}개 있음` : '상태 확인', output: lines.join('\n'), behind };
    },

    async update() {
      const b = await branch();
      if (b !== DEPLOY_BRANCH) return fail(`노트북이 ${DEPLOY_BRANCH} 가 아니라 '${b}' 에 있어요. [main 으로 바꾸기] 를 먼저 눌러 주세요.`);
      const cleaned = [];
      const dirty = await cleanLocks(cleaned);
      if (dirty.length) return fail('노트북에서 직접 고친 파일이 있어 업데이트를 멈췄어요.', dirty.join('\n'));
      const f = await sh(git, ['fetch', 'origin', DEPLOY_BRANCH], { timeoutMs: 120_000 });
      if (f.code !== 0) return fail('GitHub 에서 받아 오지 못했어요.', f.stderr || f.stdout);
      const oldRev = await head();
      const m = await sh(git, ['merge', '--ff-only', `origin/${DEPLOY_BRANCH}`]);
      if (m.code !== 0) return fail('업데이트를 합치지 못했어요 (노트북에만 있는 커밋이 있을 수 있어요).', m.stderr || m.stdout);
      const newRev = await head();
      if (newRev === oldRev) return { ok: true, summary: '이미 최신 버전이에요.', output: [...cleaned, await subject()].join('\n') };
      writeState({ ...readState(), previous: oldRev, updatedTo: newRev, at: Date.now() });
      const lines = [...cleaned, `업데이트: ${oldRev.slice(0, 7)} → ${await subject()}`];
      const r = await applyChanges(oldRev, newRev, lines);
      return { ok: r.ok, summary: r.ok ? '업데이트 완료' : '업데이트는 받았지만 문제가 있어요', output: lines.join('\n'), selfRestart: r.selfRestart };
    },

    async rollback() {
      const state = readState();
      if (!state.previous) return fail('되돌릴 이전 버전 기록이 없어요. (업데이트 버튼으로 받은 적이 있어야 해요)');
      const cleaned = [];
      const dirty = await cleanLocks(cleaned);
      if (dirty.length) return fail('노트북에서 직접 고친 파일이 있어 되돌리기를 멈췄어요.', dirty.join('\n'));
      const oldRev = await head();
      const r0 = await sh(git, ['reset', '--hard', state.previous]);
      if (r0.code !== 0) return fail('되돌리지 못했어요.', r0.stderr || r0.stdout);
      writeState({ ...state, previous: null, rolledBackFrom: oldRev, at: Date.now() });
      const lines = [...cleaned, `되돌리기: ${oldRev.slice(0, 7)} → ${await subject()}`, '다음 [업데이트] 를 누르면 다시 최신 버전을 받아요.'];
      const r = await applyChanges(oldRev, await head(), lines);
      return { ok: r.ok, summary: r.ok ? '되돌리기 완료' : '되돌렸지만 문제가 있어요', output: lines.join('\n'), selfRestart: r.selfRestart };
    },

    async switch_main() {
      const cleaned = [];
      const dirty = await cleanLocks(cleaned);
      if (dirty.length) return fail('노트북에서 직접 고친 파일이 있어 브랜치를 바꾸지 않았어요.', dirty.join('\n'));
      const f = await sh(git, ['fetch', 'origin', DEPLOY_BRANCH], { timeoutMs: 120_000 });
      if (f.code !== 0) return fail('GitHub 에서 받아 오지 못했어요.', f.stderr || f.stdout);
      const oldRev = await head();
      const before = await branch();
      let c = await sh(git, ['checkout', DEPLOY_BRANCH]);
      if (c.code !== 0) c = await sh(git, ['checkout', '-b', DEPLOY_BRANCH, `origin/${DEPLOY_BRANCH}`]);
      if (c.code !== 0) return fail(`${DEPLOY_BRANCH} 로 바꾸지 못했어요.`, c.stderr || c.stdout);
      const m = await sh(git, ['merge', '--ff-only', `origin/${DEPLOY_BRANCH}`]);
      if (m.code !== 0) return fail(`${DEPLOY_BRANCH} 를 최신으로 맞추지 못했어요.`, m.stderr || m.stdout);
      writeState({ ...readState(), previous: null, switchedFrom: before, at: Date.now() });
      const lines = [...cleaned, `브랜치: ${before} → ${DEPLOY_BRANCH}`, `지금 버전: ${await subject()}`];
      const r = await applyChanges(oldRev, await head(), lines);
      return { ok: r.ok, summary: r.ok ? `${DEPLOY_BRANCH} 로 바꿨어요` : '바꿨지만 문제가 있어요', output: lines.join('\n'), selfRestart: r.selfRestart };
    },

    async start({ app }) {
      return pm2Simple('start', app);
    },
    async stop({ app }) {
      return pm2Simple('stop', app);
    },
    async restart({ app }) {
      return pm2Simple('restart', app);
    },

    async logs({ app }) {
      if (!managed.includes(app)) return fail(`관리 대상이 아닌 프로그램이에요: ${app}`);
      const p = (await pm2List()).find((x) => x.name === app);
      if (!p) return fail(`pm2 에 '${app}' 가 없어요.`);
      const e = p.pm2_env || {};
      const read = (path, n) => {
        try {
          const text = fs.readFileSync(path, 'utf8');
          return tailLines(text.length > 512_000 ? text.slice(-512_000) : text, n) || '(비어 있음)';
        } catch {
          return '(로그 파일을 못 읽었어요)';
        }
      };
      const out = [`=== 에러 로그 (최근 100줄) ===`, read(e.pm_err_log_path, 100), '', `=== 일반 로그 (최근 30줄) ===`, read(e.pm_out_log_path, 30)];
      return { ok: true, summary: `${app} 로그`, output: out.join('\n') };
    },
  };

  async function pm2Simple(verb, app) {
    if (!managed.includes(app)) return fail(`관리 대상이 아닌 프로그램이에요: ${app}`);
    if (verb !== 'stop') {
      const lines = [];
      const reg = await firstStart(appOf(app), lines);
      if (reg === 'no-env' || reg === 'failed') return fail(lines.join('\n'), lines.join('\n'));
      if (reg === 'started') {
        await sleep(3000);
        const s = (await appsSummary()).find((x) => x.name === app);
        return { ok: s?.status === 'online', summary: `${app}: ${s?.status || '알 수 없음'} (처음 켬)`, output: lines.join('\n') };
      }
    }
    const r = await sh(pm2, [verb, app]);
    if (r.code !== 0) return fail(`${app} ${verb} 실패`, r.stderr || r.stdout);
    if (verb !== 'stop') await sleep(3000);
    const s = (await appsSummary()).find((x) => x.name === app);
    const ok = verb === 'stop' ? s?.status === 'stopped' : s?.status === 'online';
    return { ok, summary: `${app}: ${s?.status || '알 수 없음'}`, output: tailLines(r.stdout, 20) };
  }

  return {
    appsSummary,
    async info() {
      try {
        return { branch: await branch(), commit: await subject() };
      } catch (e) {
        return { branch: null, commit: null, error: e.message };
      }
    },
    async run(action, args = {}) {
      const fn = actions[action];
      if (!fn) return fail(`알 수 없는 버튼: ${action}`);
      try {
        return await fn(args);
      } catch (e) {
        return fail('실행 중 오류', e.message);
      }
    },
  };
}
