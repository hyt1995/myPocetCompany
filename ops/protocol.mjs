// 노트북 관리 — 사이트와 노트북 관리 프로그램(ops/agent)이 같이 쓰는 약속.
// 이 파일은 화면에서도 읽으므로 node 전용 기능(crypto 등)을 넣지 않는다. 서명은 signing.mjs.
//
// 정해진 버튼(ACTIONS)만 있다. 명령어를 직접 입력받아 실행하는 기능은 없다.

export const COLLECTIONS = {
  commands: 'mpc_ops_commands', // 사이트 → 노트북 관리 프로그램
  status: 'mpc_ops_status', // 노트북 관리 프로그램 → 사이트 (문서 'agent')
};

export const COMMAND_TTL_MS = 5 * 60 * 1000; // 5분 안에 처리되지 않은 명령은 무효
export const AGENT_ONLINE_MS = 12 * 60 * 1000; // 5분마다 신호. 12분 안에 신호가 있으면 '연결됨'
export const MAX_OUTPUT_CHARS = 12000; // 결과 글자 수 한도 (Firestore 문서 크기 보호)
export const DEPLOY_BRANCH = 'main'; // 업데이트는 main 만 받는다 (사장님이 컨펌한 코드)

// app: 대상 프로그램 이름이 필요한 버튼 (노트북 .env 의 MANAGED_APPS 안에서만)
export const ACTIONS = {
  status: { label: '상태 보기', needsApp: false, confirm: null },
  update: {
    label: '업데이트',
    needsApp: false,
    confirm: 'GitHub main 의 최신 코드를 받고, 바뀐 프로그램을 재시작할까요?',
  },
  restart: { label: '재시작', needsApp: true, confirm: '이 프로그램을 재시작할까요?' },
  start: { label: '켜기', needsApp: true, confirm: null },
  stop: { label: '끄기', needsApp: true, confirm: '이 프로그램을 끌까요? 자동매매가 멈춰요.' },
  logs: { label: '에러 보기', needsApp: true, confirm: null },
  rollback: {
    label: '되돌리기',
    needsApp: false,
    confirm: '마지막 업데이트 전 버전으로 되돌리고, 바뀐 프로그램을 재시작할까요?',
  },
  switch_main: {
    label: 'main 으로 바꾸기',
    needsApp: false,
    confirm: '노트북 코드를 main 브랜치로 바꿀까요? 다른 브랜치에만 있는 기능은 사라져요.',
  },
};

export const STATUS_LABELS = {
  pending: '노트북에 전달 중',
  running: '실행 중',
  done: '완료',
  failed: '실패',
  rejected: '거절됨',
};

const APP_NAME = /^[a-zA-Z0-9_.-]{1,40}$/;

// 요청 검사 (사이트·노트북 둘 다). 문제가 있으면 한국어 오류 문장, 없으면 null.
export function checkRequest(action, args = {}) {
  const def = ACTIONS[action];
  if (!def) return `알 수 없는 버튼이에요: ${action}`;
  if (args == null || typeof args !== 'object' || Array.isArray(args)) return '형식이 잘못됐어요.';
  const keys = Object.keys(args);
  const allowed = def.needsApp ? ['app'] : [];
  const extra = keys.filter((k) => !allowed.includes(k));
  if (extra.length) return `모르는 값이 있어요: ${extra.join(', ')}`;
  if (def.needsApp && !APP_NAME.test(String(args.app || ''))) return '대상 프로그램 이름이 올바르지 않아요.';
  return null;
}

// 서명할 문자열. 사이트와 노트북이 똑같이 만든다.
export function canonicalString(command, id) {
  return [id, command.action, command.args?.app || '', command.createdAt, command.expiresAt].join('|');
}

// 로그에서 비밀 값 가리기. secrets = 실제 비밀 값 목록(노트북 .env 에서 읽은 것).
export function maskSecrets(text, secrets = []) {
  let out = String(text || '');
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join('***');
  }
  // KEY=값, "secret": "값" 같은 모양
  out = out.replace(/((?:key|secret|token|password|passcode|signature)[a-z_]*["']?\s*[:=]\s*["']?)[^\s"',]+/gi, '$1***');
  // 길게 이어진 16진수·base64 (키처럼 보이는 것)
  out = out.replace(/\b[A-Fa-f0-9]{32,}\b/g, '***');
  out = out.replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '***');
  return out;
}

export function clip(text, max = MAX_OUTPUT_CHARS) {
  const s = String(text || '');
  return s.length > max ? '…(앞부분 생략)\n' + s.slice(s.length - max) : s;
}

// 노트북 저장소 커밋(연결 신호의 commit = "abc1234 제목 (12-25 20:57)")이 운영 사이트가 배포한 main 커밋과 다른가 (2026-12-26).
// 운영(production)일 때만 비교. 미리보기는 기능 브랜치라 늘 달라서 비교하지 않는다. 노트북이 main 이 아니면 위의 다른 안내가 나온다.
export function laptopBehind(site, agent) {
  const laptop = String(agent?.commit || '').split(' ')[0].toLowerCase();
  const deployed = String(site?.commit || '').toLowerCase();
  if (!site?.production || !agent || agent.branch !== DEPLOY_BRANCH) return false;
  if (!/^[0-9a-f]{7,40}$/.test(laptop) || !/^[0-9a-f]{7,40}$/.test(deployed)) return false;
  return !(laptop.startsWith(deployed) || deployed.startsWith(laptop));
}
