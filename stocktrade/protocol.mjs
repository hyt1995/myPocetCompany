// 국내 주식 매매 규격: 사이트(stocktrade/server)와 노트북 프로그램(stocktrade/worker, pm2 mpc-stock)이 같이 쓴다.
// 외부 의존 없음 → stocktrade/test 에서 테스트한다.
//
// 이 파일 하나에서 세 가지가 나온다 (코인 capabilities.js 와 같은 원칙):
//   validateRules()  규칙표 엄격 검사 (모르는 칸·범위 밖이면 실패) — 사이트 저장 때·노트북 실행 때 둘 다
//   describeRules()  규칙을 사람 말로 (AI 가 아니라 코드가 만든다) — 화면 "프로그램이 실제로 하는 일"
//   CAPABILITIES     프로그램이 할 수 있는 일·못 하는 일
//
// Firestore (접두사 mpc_stk_)
//   mpc_stk_members/{id}            직원 = 전략 1개 (이름, 규칙표, 버전, 자동 모의매매 켜기, 모의 자금)
//   mpc_stk_members/{id}/versions/v{n}  규칙표 버전 기록
//   mpc_stk_ledger/{id}             모의 장부 (현금, 실현 손익, 승패, 평가금액) — 노트북이 씀
//   mpc_stk_positions/{id}_{종목}    모의 보유 — 노트북이 씀
//   mpc_stk_trades/*                체결 기록 (모의·실전) — 노트북이 씀
//   mpc_stk_commands/*              사이트 → 노트북 명령 (실제 주문은 서명 필수)
//   mpc_stk_account/live            실제 계좌 (보유·매수 가능 금액) — 노트북이 씀
//   mpc_stk_status/worker           노트북 연결 신호 (5분마다)
//   mpc_stk_days/{YYYY-MM-DD}       장중 하루 기록 (5분 가격·후보·분위기·직원별 매수/안 산 이유) — 노트북이 씀, 개선 루프가 다시 돌려 볼 때 읽음 (replay.mjs)
// 시장조사 결과는 시장 현황판 문서를 읽기만 한다: mpc_mw_latest/stock, mpc_mw_latest/brief

export const COLLECTIONS = {
  members: 'mpc_stk_members',
  ledger: 'mpc_stk_ledger',
  positions: 'mpc_stk_positions',
  trades: 'mpc_stk_trades',
  commands: 'mpc_stk_commands',
  account: 'mpc_stk_account',
  status: 'mpc_stk_status',
  days: 'mpc_stk_days',
};
export const MARKET_DOCS = { col: 'mpc_mw_latest', stock: 'stock', brief: 'brief' };

export const WORKER_ONLINE_MS = 12 * 60_000;
export const COMMAND_TTL_MS = 5 * 60_000; // 실제 주문 명령은 5분 지나면 실행 안 함
export const TICK_MINUTES = 5; // 장중 5분마다 판단 (새로 사기)
export const EXIT_CHECK_MINUTES = 1; // 보유 종목 목표·손절 확인은 1분마다 (2026-12-16~, 12/16 손절 −2.5% 가 −4.2% 로 체결된 문제)
export const PAPER_SLIPPAGE = 0.001; // 모의 체결: 살 때 +0.1%, 팔 때 -0.1% (호가 차이 흉내)
export const COMMISSION_RATE = 0.00015; // 토스증권 국내 주식 수수료 (본인 계좌 수수료율과 다를 수 있음)
export const SELL_TAX_RATE = 0.002; // 2026년 매도 거래세 (코스피·코스닥 0.20%)
export const DEFAULT_PAPER_CASH = 10_000_000;

// ---------------------------------------------------------------- 호가 단위 (2023년 이후 KRX, 코스피·코스닥 공통)

const TICKS = [
  [2000, 1],
  [5000, 5],
  [20000, 10],
  [50000, 50],
  [200000, 100],
  [500000, 500],
];
export function tickSize(price) {
  for (const [limit, t] of TICKS) if (price < limit) return t;
  return 1000;
}
export const floorTick = (p) => Math.floor(p / tickSize(p)) * tickSize(p);
export const ceilTick = (p) => {
  const t = tickSize(p);
  const up = Math.ceil(p / t) * t;
  return up >= 0 ? up : p;
};
export const isOnTick = (p) => Number.isInteger(p) && p > 0 && p % tickSize(p) === 0;

// 한 번 사고팔 때 비용 (원 미만 버림)
export function tradeCosts(side, price, qty) {
  const value = price * qty;
  const fee = Math.floor(value * COMMISSION_RATE);
  const tax = side === 'sell' ? Math.floor(value * SELL_TAX_RATE) : 0;
  return { fee, tax };
}

// ---------------------------------------------------------------- 규칙표 (주식 v1)
// 2026-12-16 (단계 B) 선택 칸 추가 — 없으면 예전과 같이 동작 (기존 규칙표는 그대로 통과):
//   entry.noReentryAfterStop (없으면 true), sizing.moodSteps, risk.dailyLossStopPct, risk.maxConsecutiveLosses

export const RULES_VERSION = 1;
export const SOURCES = {
  market_candidates: '시장 현황판 후보 (상승률 상위 ∩ 거래대금 상위, 점수 순)',
  market_watch: 'AI 분석의 "지켜볼 종목" (오늘 분석만)',
  fixed: '정해 둔 종목',
};

const int = (min, max) => ({ type: 'int', min, max });
const num = (min, max) => ({ type: 'number', min, max });
const time = () => ({ type: 'time' });
const bool = () => ({ type: 'bool' });
const opt = (f) => ({ ...f, optional: true, nullable: true }); // 선택 칸: 없거나 null 이면 안 씀

export const MOOD_STEPS_MAX = 5;
// 선택 묶음: 통째로 없어도 된다
export const OPTIONAL_GROUPS = new Set(['risk']);

// 칸 정의: [그룹][칸] = { 형식, 설명 }. 여기 없는 칸은 검사에서 실패한다.
export const RULE_FIELDS = {
  universe: {
    source: { type: 'enum', values: Object.keys(SOURCES), desc: '종목을 어디서 고를지' },
    symbols: { type: 'symbols', desc: 'fixed 일 때 종목코드 6자리 목록 (최대 20개)' },
    max: { ...int(1, 10), desc: '한 번에 살펴볼 종목 수 (위에서부터)' },
  },
  filters: {
    stockMoodMin: { ...int(0, 100), nullable: true, desc: '주식 분위기 점수가 이보다 낮으면 새로 사지 않음 (null = 안 봄)' },
    minChangePct: { ...num(-30, 30), desc: '전일 대비 등락률 최소 (%)' },
    maxChangePct: { ...num(-30, 30), desc: '전일 대비 등락률 최대 (%) — 너무 오른 종목 추격 방지' },
    excludeWarnings: { ...bool(), desc: '투자주의·경고 등 유의사항 종목 제외' },
    excludeAiAvoid: { ...bool(), desc: 'AI 분석의 "피할 종목" 제외' },
    requireAiWatch: { ...bool(), desc: 'AI 분석의 "지켜볼 종목"에 있는 것만' },
    maxDataAgeMin: { ...int(15, 240), desc: '시장 현황판 자료가 이보다 오래되면 새로 사지 않음 (분)' },
  },
  entry: {
    windowStart: { ...time(), desc: '새로 사기 시작 시각 (한국 시간)' },
    windowEnd: { ...time(), desc: '새로 사기 끝 시각' },
    maxNewPerDay: { ...int(1, 20), desc: '하루 새로 사는 최대 횟수' },
    noReentryAfterStop: { ...bool(), optional: true, desc: '그날 손해 보고 판 종목은 그날 다시 사지 않음 (선택, 없으면 true)' },
  },
  sizing: {
    perTradeKrw: { ...int(100_000, 50_000_000), desc: '한 번에 사는 금액 (원)' },
    maxPositions: { ...int(1, 10), desc: '동시에 들고 있는 최대 종목 수' },
    moodSteps: {
      type: 'moodSteps',
      optional: true,
      nullable: true,
      desc: `분위기에 따라 금액 조절 (선택): [{min, pct}] 최대 ${MOOD_STEPS_MAX}칸, min 오름차순. 분위기가 가장 낮은 min 미만이면 새로 안 삼, 아니면 min 을 넘는 가장 높은 칸의 pct% × perTradeKrw`,
    },
  },
  exit: {
    takeProfitPct: { ...num(0.5, 50), desc: '산 값보다 이만큼 오르면 팖 (%)' },
    stopLossPct: { ...num(0.5, 30), desc: '산 값보다 이만큼 내리면 팖 (%)' },
    trailingStopPct: { ...num(0, 30), desc: '산 뒤 최고가에서 이만큼 내리면 팖 (%, 0 = 안 씀)' },
    closeAt: { ...time(), nullable: true, desc: '이 시각에 정리 (maxHoldDays 를 채운 날만, null = 시각으로는 안 팖)' },
    maxHoldDays: { ...int(0, 20), desc: '최대 보유 거래일 (0 = 산 날 closeAt 에 정리 = 단타)' },
  },
  risk: {
    dailyLossStopPct: { ...opt(num(0.1, 20)), desc: '손실 차단기 (선택): 그날 판 거래의 손실 합이 모의 자금의 이 % 를 넘으면 그날 새로 사지 않음' },
    maxConsecutiveLosses: { ...opt(int(1, 10)), desc: '손실 차단기 (선택): 그날 연속으로 손해 보고 판 횟수가 이만큼이면 그날 새로 사지 않음' },
  },
};

// sizing.moodSteps 검사 → 정리된 목록 또는 문제
function checkMoodSteps(v, path) {
  if (!Array.isArray(v) || !v.length || v.length > MOOD_STEPS_MAX) return { problem: `${path} 는 [{min, pct}] 1~${MOOD_STEPS_MAX}칸이어야 해요.` };
  const out = [];
  for (const x of v) {
    if (!x || typeof x !== 'object' || Object.keys(x).some((k) => k !== 'min' && k !== 'pct')) return { problem: `${path} 의 칸은 {min, pct} 만 써요.` };
    const min = Number(x.min);
    const pct = Number(x.pct);
    if (!Number.isInteger(min) || min < 0 || min > 100) return { problem: `${path}.min 은 0~100 정수여야 해요.` };
    if (!Number.isInteger(pct) || pct < 10 || pct > 200) return { problem: `${path}.pct 는 10~200 정수(%)여야 해요.` };
    if (out.length && min <= out.at(-1).min) return { problem: `${path} 는 min 이 커지는 순서여야 해요 (같은 값 안 됨).` };
    out.push({ min, pct });
  }
  return { value: out };
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const minutesOf = (hhmm) => {
  const m = TIME_RE.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function validateRules(rules) {
  const problems = [];
  if (!rules || typeof rules !== 'object') return { ok: false, problems: ['규칙표가 비어 있어요.'], rules: null };
  const out = {};
  for (const g of Object.keys(rules)) if (!RULE_FIELDS[g]) problems.push(`모르는 묶음: ${g}`);
  for (const [g, fields] of Object.entries(RULE_FIELDS)) {
    const src = rules[g];
    if ((src === undefined || src === null) && OPTIONAL_GROUPS.has(g)) continue;
    if (!src || typeof src !== 'object') {
      problems.push(`${g} 묶음이 없어요.`);
      continue;
    }
    out[g] = {};
    for (const k of Object.keys(src)) if (!fields[k]) problems.push(`모르는 칸: ${g}.${k}`);
    for (const [k, f] of Object.entries(fields)) {
      const v = src[k];
      const path = `${g}.${k}`;
      if (v === undefined) {
        if (k === 'symbols' || f.optional) continue;
        problems.push(`${path} 가 없어요.`);
        continue;
      }
      if (v === null && f.nullable) {
        out[g][k] = null;
        continue;
      }
      if (f.type === 'int' || f.type === 'number') {
        const n = Number(v);
        if (!Number.isFinite(n) || n < f.min || n > f.max || (f.type === 'int' && !Number.isInteger(n))) problems.push(`${path} 는 ${f.min}~${f.max} 사이 ${f.type === 'int' ? '정수' : '숫자'}여야 해요.`);
        else out[g][k] = n;
      } else if (f.type === 'bool') {
        if (typeof v !== 'boolean') problems.push(`${path} 는 true/false 여야 해요.`);
        else out[g][k] = v;
      } else if (f.type === 'time') {
        if (minutesOf(v) == null) problems.push(`${path} 는 'HH:MM' 이어야 해요.`);
        else out[g][k] = v;
      } else if (f.type === 'enum') {
        if (!f.values.includes(v)) problems.push(`${path} 는 ${f.values.join(' / ')} 중 하나여야 해요.`);
        else out[g][k] = v;
      } else if (f.type === 'moodSteps') {
        const r = checkMoodSteps(v, path);
        if (r.problem) problems.push(r.problem);
        else out[g][k] = r.value;
      } else if (f.type === 'symbols') {
        if (!Array.isArray(v) || v.length > 20 || !v.every((s) => /^\d{6}$/.test(String(s)))) problems.push(`${path} 는 6자리 종목코드 목록(최대 20개)이어야 해요.`);
        else out[g][k] = [...new Set(v.map(String))];
      }
    }
  }
  if (!problems.length) {
    if (out.filters.minChangePct > out.filters.maxChangePct) problems.push('filters.minChangePct 가 maxChangePct 보다 커요.');
    const ws = minutesOf(out.entry.windowStart);
    const we = minutesOf(out.entry.windowEnd);
    if (ws < 9 * 60 || we > 15 * 60 + 15 || ws >= we) problems.push('사는 시간은 09:00~15:15 안에서 시작 < 끝 이어야 해요.');
    if (out.exit.closeAt && (minutesOf(out.exit.closeAt) < 9 * 60 + 5 || minutesOf(out.exit.closeAt) > 15 * 60 + 15)) problems.push('exit.closeAt 은 09:05~15:15 사이여야 해요 (15:20 부터는 동시호가).');
    if (out.exit.maxHoldDays === 0 && !out.exit.closeAt) problems.push('단타(maxHoldDays 0)는 exit.closeAt 이 있어야 해요.');
    if (out.universe.source === 'fixed' && !out.universe.symbols?.length) problems.push('fixed 는 universe.symbols 가 있어야 해요.');
    if (out.universe.source !== 'fixed' && out.universe.symbols?.length) problems.push('universe.symbols 는 fixed 일 때만 써요.');
  }
  return { ok: !problems.length, problems, rules: problems.length ? null : out };
}

const pct = (x) => `${x > 0 ? '+' : ''}${x}%`;
const won = (x) => `${Number(x).toLocaleString('ko-KR')}원`;

export function describeRules(r) {
  const lines = [];
  const u = r.universe;
  lines.push(`종목: ${SOURCES[u.source]}${u.source === 'fixed' ? ` (${u.symbols.join(', ')})` : ''} 중 위에서 ${u.max}개를 살펴봐요.`);
  const f = r.filters;
  const cond = [];
  if (f.stockMoodMin != null) cond.push(`주식 분위기 점수 ${f.stockMoodMin} 이상`);
  cond.push(`전일 대비 ${pct(f.minChangePct)} ~ ${pct(f.maxChangePct)}`);
  if (f.excludeWarnings) cond.push('유의사항 종목 제외');
  if (f.excludeAiAvoid) cond.push('AI "피할 종목" 제외');
  if (f.requireAiWatch) cond.push('AI "지켜볼 종목"에 있는 것만');
  cond.push(`시장 현황판 자료가 ${f.maxDataAgeMin}분 안의 것일 때만`);
  lines.push(`살 조건: ${cond.join(', ')}.`);
  lines.push(`사는 시간: ${r.entry.windowStart}~${r.entry.windowEnd}, 하루 최대 ${r.entry.maxNewPerDay}번. 5분마다 확인해요. 오늘 장중에 모은 시장 현황판 자료가 오기 전(장 전 자료)에는 새로 사지 않아요.`);
  if (r.entry.noReentryAfterStop !== false) lines.push('그날 손해 보고 판 종목은 그날 다시 사지 않아요.');
  const steps = r.sizing.moodSteps;
  if (steps?.length) {
    const parts = [`분위기 ${steps[0].min}점 미만이면 안 삼`];
    steps.forEach((x, i) => {
      const next = steps[i + 1];
      parts.push(`${x.min}점${next ? `~${next.min - 1}점` : ' 이상'} ${x.pct}% (${won(Math.round((r.sizing.perTradeKrw * x.pct) / 100))})`);
    });
    lines.push(`금액: 분위기 점수에 따라 — ${parts.join(', ')}. 주 단위로 내림, 동시에 최대 ${r.sizing.maxPositions}종목.`);
  } else lines.push(`금액: 한 번에 ${won(r.sizing.perTradeKrw)}어치 (주 단위로 내림), 동시에 최대 ${r.sizing.maxPositions}종목.`);
  const rk = r.risk || {};
  const stops = [];
  if (rk.dailyLossStopPct != null) stops.push(`그날 판 거래 손실 합이 모의 자금의 ${rk.dailyLossStopPct}% 를 넘으면`);
  if (rk.maxConsecutiveLosses != null) stops.push(`그날 연속 ${rk.maxConsecutiveLosses}번 손해 보고 팔면`);
  if (stops.length) lines.push(`손실 차단기: ${stops.join(' 또는 ')} 그날은 새로 사지 않아요 (보유 정리는 계속).`);
  const ex = [`산 값 대비 ${pct(r.exit.takeProfitPct)} 이익`, `${pct(-r.exit.stopLossPct)} 손실`];
  if (r.exit.trailingStopPct > 0) ex.push(`산 뒤 최고가에서 ${r.exit.trailingStopPct}% 내림`);
  if (r.exit.maxHoldDays === 0) ex.push(`산 날 ${r.exit.closeAt}`);
  else if (r.exit.closeAt) ex.push(`${r.exit.maxHoldDays}거래일째 ${r.exit.closeAt}`);
  else ex.push(`${r.exit.maxHoldDays}거래일 지난 뒤 첫 확인`);
  lines.push(`팔 조건 (먼저 닿는 것): ${ex.join(' / ')}. 보유 종목은 1분마다 확인해요.`);
  lines.push('모의 체결은 그때 토스 현재가에 ±0.1% 불리하게, 수수료 0.015%·매도세 0.20% 를 뺀 값이에요.');
  return lines;
}

export const CAPABILITIES = `국내 주식 매매 프로그램(노트북 mpc-stock)이 할 수 있는 일:
- 장 운영일(토스 장 운영 정보)의 09:05~15:15 사이 5분마다 직원(전략)별로 새로 살지 판단, 보유 종목의 팔기(목표·손절·트레일링·시각)는 1분마다 확인. 시세는 토스증권 현재가.
- 종목 고르기: 시장 현황판 후보 / AI 분석 지켜볼 종목 / 정해 둔 종목. 거르기: 주식 분위기 점수, 전일 대비 등락률 범위, 유의사항, AI 피할 종목.
  오늘 장중에 모은 시장 현황판 자료가 오기 전(장 전 자료)에는 새로 사지 않음. 그날 손해 보고 판 종목은 그날 다시 안 삼(끌 수 있음).
- 금액: 한 번에 정한 금액, 또는 분위기 점수 구간별 비율(sizing.moodSteps, 가장 낮은 구간 미만이면 안 삼).
- 손실 차단기: 그날 손실 합이 모의 자금의 % 를 넘거나(risk.dailyLossStopPct), 연속 N번 손해 보고 팔면(risk.maxConsecutiveLosses) 그날 새로 사기 중지.
- 팔기: 목표 이익 %, 손절 %, 최고가 대비 하락 %(트레일링), 정한 시각 정리(단타) 또는 최대 보유일.
- 모의매매: 직원별 모의 장부(현금·보유·손익), 수수료·매도세 반영, 주 단위, 호가 단위.
- 실제 주문: 사장님이 화면에서 누른 서명된 명령만 (시장가·지정가, 매수·매도, 취소). 노트북 .env 의 TOSS_LIVE_ENABLED=true 일 때만,
  한 번 주문 금액 한도 TOSS_LIVE_MAX_ORDER_KRW 안에서만. 직원(전략)은 실제 주문을 내지 않는다.
못 하는 일: 호가창·체결강도 보고 사기, 분봉 차트 지표(이동평균·RSI 등), 장 전·장 후 시간외, 신용·미수, 해외 주식, 조건 주문, 자동 실전 매매,
  1분보다 짧은 간격의 손절 (1분 사이에 더 내려가면 그 가격에 팖).`;

// ---------------------------------------------------------------- 기본 직원 (처음 열 때 만든다)

export const PRESETS = [
  {
    id: 'stk-theme-leader',
    starter: true, // 처음 열 때 만드는 기본 직원 (나머지는 [+ 직원 추가]로 꺼진 채 시작)
    name: '테마 대장주 단타',
    desc: '시장 현황판 후보(돈이 몰리며 오르는 종목) 중 아직 덜 오른 것을 사서 그날 정리해요.',
    rules: {
      universe: { source: 'market_candidates', max: 3 },
      filters: { stockMoodMin: 45, minChangePct: 3, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:10', windowEnd: '13:30', maxNewPerDay: 3 },
      sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
    },
  },
  {
    id: 'stk-ai-watch',
    starter: true,
    name: 'AI 관심종목 스윙',
    desc: 'AI 분석이 근거(뉴스·공시)와 함께 "지켜볼 종목"으로 꼽은 것을 사서 최대 3일 들고 가요.',
    rules: {
      universe: { source: 'market_watch', max: 3 },
      filters: { stockMoodMin: 50, minChangePct: -3, maxChangePct: 10, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 240 },
      entry: { windowStart: '09:30', windowEnd: '14:30', maxNewPerDay: 2 },
      sizing: { perTradeKrw: 3_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 8, stopLossPct: 4, trailingStopPct: 3, closeAt: '15:10', maxHoldDays: 3 },
    },
  },
  {
    id: 'stk-early-trend',
    starter: true,
    name: '강세장 초기 진입',
    desc: '시장 분위기가 좋을 때만, 막 오르기 시작한 후보를 오전에 사서 다음 날까지 봐요.',
    rules: {
      universe: { source: 'market_candidates', max: 5 },
      filters: { stockMoodMin: 55, minChangePct: 1, maxChangePct: 6, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:05', windowEnd: '11:00', maxNewPerDay: 2 },
      sizing: { perTradeKrw: 2_500_000, maxPositions: 2 },
      exit: { takeProfitPct: 5, stopLossPct: 2, trailingStopPct: 2, closeAt: '15:10', maxHoldDays: 1 },
    },
  },
  // 2026-12-16 단계 B: 분위기 기준을 켜고 끄는 대신 금액을 조절하는 비교용 직원 둘 (꺼진 채 시작, 사장님이 [+ 직원 추가]로 고름)
  {
    id: 'stk-theme-control',
    name: '대조군: 분위기 무시 단타',
    desc: '테마 대장주 단타와 같은데 분위기 점수를 안 봐요. 원래 직원과 성적을 비교해서 분위기 기준이 돈을 지켰는지·기회를 막았는지 봐요.',
    rules: {
      universe: { source: 'market_candidates', max: 3 },
      filters: { stockMoodMin: null, minChangePct: 3, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:10', windowEnd: '13:30', maxNewPerDay: 3, noReentryAfterStop: true },
      sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
    },
  },
  {
    id: 'stk-theme-mood-size',
    name: '분위기 금액 조절 단타',
    desc: '테마 대장주 단타와 같은데 분위기가 나쁘면 안 사는 대신 금액을 줄여요 (30점 미만 안 삼, 30~44점 절반, 45점 이상 전부). 하루 손실이 크거나 연속으로 잃으면 그날은 멈춰요.',
    rules: {
      universe: { source: 'market_candidates', max: 3 },
      filters: { stockMoodMin: null, minChangePct: 3, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:10', windowEnd: '13:30', maxNewPerDay: 3, noReentryAfterStop: true },
      sizing: {
        perTradeKrw: 2_000_000,
        maxPositions: 3,
        moodSteps: [
          { min: 30, pct: 50 },
          { min: 45, pct: 100 },
        ],
      },
      exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
      risk: { dailyLossStopPct: 1, maxConsecutiveLosses: 2 },
    },
  },
];
export const STARTER_PRESETS = PRESETS.filter((p) => p.starter);

// ---------------------------------------------------------------- 실제 주문 명령

export const LIVE_SIDES = ['buy', 'sell'];
export const ORDER_TYPES = ['MARKET', 'LIMIT'];

// 서명하는 글자열: 명령 id + 실제 돈이 걸린 칸 전부 (하나라도 바뀌면 서명이 안 맞는다)
export function canonicalString(c, id) {
  return [id, c.type, c.symbol || '', c.side || '', c.quantity ?? '', c.orderType || '', c.price ?? '', c.orderId || '', c.createdAt, c.expiresAt].join('|');
}

export function checkLiveOrder({ symbol, side, quantity, orderType, price }) {
  const problems = [];
  if (!/^\d{6}$/.test(String(symbol || ''))) problems.push('종목코드는 6자리 숫자예요.');
  if (!LIVE_SIDES.includes(side)) problems.push('매수/매도를 골라 주세요.');
  const q = Number(quantity);
  if (!Number.isInteger(q) || q < 1 || q > 100_000) problems.push('수량은 1주 이상 정수예요.');
  if (!ORDER_TYPES.includes(orderType)) problems.push('시장가/지정가를 골라 주세요.');
  if (orderType === 'LIMIT') {
    const p = Number(price);
    if (!isOnTick(p)) problems.push(`지정가는 호가 단위에 맞는 정수여야 해요 (예: ${p > 0 ? floorTick(p) : 10000}).`);
  }
  return problems;
}

// ---------------------------------------------------------------- 한국 시간

export function kst(ms = Date.now()) {
  const d = new Date(ms + 9 * 3600_000);
  return {
    date: d.toISOString().slice(0, 10),
    weekday: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    hhmm: d.toISOString().slice(11, 16),
  };
}
