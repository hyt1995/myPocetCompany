// 순수 함수 (테스트용으로 분리). 무엇을 설치·재시작할지 정한다.

export function parseApps(text) {
  return String(text || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((pair) => {
      const [name, dir] = pair.split(':').map((s) => (s || '').trim());
      return { name, dir: (dir || name).replace(/^\.?\/+|\/+$/g, '') };
    })
    .filter((a) => /^[a-zA-Z0-9_.-]{1,40}$/.test(a.name) && a.dir && !a.dir.includes('..'));
}

// 노트북에서 도는 프로그램 (항상 관리). .env 의 MANAGED_APPS 는 여기에 더한다.
export const KNOWN_APPS = 'mpc-worker:worker,mpc-market:marketwatch/collector,mpc-stock:stocktrade/worker,mpc-improve:improve/agent';

// 다른 모듈의 공개 입구를 가져다 쓰는 프로그램: 그 파일들이 바뀌어도 재시작한다 (폴더 → 파일 목록).
// mpc-improve 는 improve/core/laptop.mjs 연결선으로 stocktrade/laptop.mjs·marketwatch/laptop.mjs 와 그 안에서 가져오는 파일을 쓴다.
export const APP_DEPS = {
  'improve/agent': [
    'improve/core/laptop.mjs',
    'stocktrade/laptop.mjs',
    'stocktrade/protocol.mjs',
    'stocktrade/replay.mjs',
    'stocktrade/engine.mjs',
    'stocktrade/setups.mjs',
    'stocktrade/exits.mjs',
    'stocktrade/risk.mjs',
    'stocktrade/review.mjs',
    'marketwatch/laptop.mjs',
    'marketwatch/protocol.mjs',
  ],
};

export function managedApps(envValue) {
  const out = [];
  for (const a of [...parseApps(KNOWN_APPS), ...parseApps(envValue)]) if (!out.some((x) => x.name === a.name)) out.push(a);
  return out;
}

const inside = (file, dir) => file === dir || file.startsWith(`${dir}/`);

// 모듈 안 프로그램(예: marketwatch/collector)은 모듈 맨 위의 공용 파일(marketwatch/compute.mjs 등)도 가져다 쓴다
function sharedTop(file, dir) {
  const cut = dir.lastIndexOf('/');
  if (cut < 0) return false;
  const parent = dir.slice(0, cut);
  const rest = file.startsWith(`${parent}/`) ? file.slice(parent.length + 1) : null;
  return Boolean(rest && !rest.includes('/') && /\.(m?js|json)$/.test(rest));
}

// 바뀐 파일이 있는 프로그램
export function changedApps(files, apps) {
  return apps.filter((a) => files.some((f) => inside(f, a.dir) || sharedTop(f, a.dir) || (APP_DEPS[a.dir] || []).includes(f)));
}

// 패키지 목록이 바뀌어서 npm install 이 필요한지
export function needsInstall(files, dir) {
  return files.some((f) => f === `${dir}/package.json` || f === `${dir}/package-lock.json`);
}

export const SELF_FILES = ['ops/agent/', 'ops/protocol.mjs', 'ops/signing.mjs'];

export function selfChanged(files) {
  return files.some((f) => SELF_FILES.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)));
}

// 자기 재시작 전에 문법 검사할 파일
export function selfCheckFiles(files) {
  return files.filter((f) => selfChanged([f]) && /\.(m?js)$/.test(f));
}

// pm2 jlist → 화면에 보여 줄 요약
export function summarizePm2(list, names) {
  const byName = new Map((Array.isArray(list) ? list : []).map((p) => [p.name, p]));
  return names.map((name) => {
    const p = byName.get(name);
    if (!p) return { name, status: 'not_found' };
    const e = p.pm2_env || {};
    return {
      name,
      status: e.status || 'unknown',
      restarts: e.restart_time ?? null,
      memoryMb: p.monit?.memory != null ? Math.round(p.monit.memory / 1024 / 1024) : null,
      uptimeSince: e.status === 'online' ? e.pm_uptime || null : null,
    };
  });
}

// .env 내용 → 비밀 값 목록 (로그에서 가리기용)
export function secretValues(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const value = m[2].replace(/^['"]|['"]$/g, '');
    if (value.length >= 6 && !/^(true|false|\d+)$/i.test(value)) out.push(value);
  }
  return out;
}

export function tailLines(text, n) {
  const lines = String(text || '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-n).join('\n');
}

// git status --porcelain 줄 → 파일 경로
export const porcelainPath = (line) => line.slice(3).replace(/^"|"$/g, '').split(' -> ').pop();
// npm install 이 다시 써서 바뀐 package-lock.json 은 '직접 고친 파일'이 아니다 (GitHub 버전으로 되돌려도 안전).
// 내용만 바뀐 것(M)만. 지우거나 새로 만든 건 사람이 한 일일 수 있어 그대로 둔다.
export function splitDirty(lines) {
  const locks = [];
  const others = [];
  for (const l of lines) {
    const st = l.slice(0, 2);
    const path = porcelainPath(l);
    if (/(^|\/)package-lock\.json$/.test(path) && /^( M|M |MM)$/.test(st)) locks.push(path);
    else others.push(l);
  }
  return { locks, others };
}
