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
//   mpc_stk_days/{YYYY-MM-DD}       (2026-12-18 까지) 장중 하루 기록. 지금은 노트북 파일 worker/data/review/ 에 쓴다 (review.mjs). 예전 문서는 처음 한 번 파일로 옮길 때만 읽는다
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
export const MARKET_DOCS = { col: 'mpc_mw_latest', stock: 'stock', brief: 'brief', news: 'news', briefsCol: 'mpc_mw_briefs' }; // news = 뉴스 속보 신호 (marketwatch/newsflash.mjs, 수집기가 씀)

export const WORKER_ONLINE_MS = 12 * 60_000;
export const COMMAND_TTL_MS = 5 * 60_000; // 실제 주문 명령은 5분 지나면 실행 안 함
export const TICK_MINUTES = 5; // 장중 5분마다 판단
export const EXIT_CHECK_MINUTES = 1; // 보유 종목 팔기(목표·손절·트레일링·시각)는 1분마다 확인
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

export const RULES_VERSION = 1;
export const SOURCES = {
  market_candidates: '시장 현황판 후보 (상승률 상위 ∩ 거래대금 상위, 점수 순)',
  market_watch: 'AI 분석의 "지켜볼 종목" (오늘 분석만)',
  theme_followers: 'AI 분석 오늘의 테마의 수혜주 (그 테마 대장주가 기준 이상 오른 것을 확인한 뒤, 아직 덜 오른 수혜주)',
  theme_leaders: 'AI 분석 오늘의 테마의 대장주 자체',
  news_flash: '뉴스 속보 호재 종목 (수집기가 몇 분마다 속보형 검색어를 최신순으로 읽고 제목에서 종목·호재를 찾은 것, 최근 보도 먼저)',
  fixed: '정해 둔 종목',
  daily_signal: '하루봉 과거 시험 규칙표의 어제 종가 신호 (노트북 stocklab 이 장 뒤 쓰는 dailybt_signals.json, 순위 순) — 그 규칙표가 과거 시험 \'통과\'일 때만',
};

// 하루봉 신호 직원 (universe.source daily_signal, 2027-01-01). 과거 시험(stocklab dailybt)은 '종가 신호 → 다음 거래일 시가에 삼'이라
// 모의도 장 시작 뒤 DAILY_SIGNAL_BUY_MIN 분 안에만 산다. 신호 파일의 종가가 토스 전일 종가와 다르면(= 어젯밤 시험이 안 돌아 오래된 신호) 안 산다.
// 과거 시험 판정이 '통과'가 아니면 아예 안 산다 → 규칙표를 미리 넣어 둬도 통과한 날부터 사는 '자동 채용'. 팔기는 규칙표 exit(= 시험의 tp·sl·max_days).
export const DAILY_SIGNAL_PASS = '통과';
export const DAILY_SIGNAL_BUY_MIN = 20; // 장 시작 뒤 이 분 안에만 (09:05·09:10·09:15·09:20 판단 — 시가 흉내). 10시 개장일은 10:05~10:20
export const DAILY_SIGNAL_MAX_AGE_DAYS = 7; // 신호 날짜가 이보다 오래되면 안 봄 (연휴 포함 여유)
export const DAILY_SIGNAL_CLOSE_TOL = 0.005; // 신호 종가 vs 토스 전일 종가 차이 허용 (0.5%, 그 이상이면 다른 날 종가 = 오래된 신호)
export const DAILY_SPEC_RE = /^[a-z0-9_]{2,40}$/;
export const DAILY_SIGNALS_FILE = 'stocklab/data/report/dailybt_signals.json'; // 저장소 기준 (노트북)
// 사는 순간 (entry.setup, 없으면 none). orb 는 day-trader-skill-kr(MIT) 진입 타이머를 옮긴 것 — stocktrade/setups.mjs
export const SETUPS = {
  none: '조건이 맞으면 바로 (5분 판단 때 현재가)',
  orb: '시가 범위 돌파 (토스 1분봉 → 5분봉, 개장 뒤 N분 고가를 처음 종가로 넘은 봉)',
  vol: '거래량 급증 (토스 1분봉 → 5분봉, 가장 최근 완성 봉 거래량이 그날 앞 봉 평균의 entry.surgeX 배 이상인 오른 봉)',
  vwap: 'VWAP 자리 확인 (토스 1분봉, 가장 최근 완성 5분봉 종가가 그날 VWAP 위이고 VWAP 보다 entry.vwapMaxPct % 이하로만 위)',
};
export const VWAP_DEFAULT_MAX_PCT = 2; // 2026-12-28: 결과를 보기 전에 정함 (손절 폭 2.5% 보다 조금 좁게) — 판정 전에 안 바꾼다
export const ORB_MAX_SIGNAL_AGE_MIN = 10; // 돌파 신호가 이보다 오래됐으면 늦은 진입이라 안 삼 (5분 판단 2번 안)
export const ORB_DEFAULT_MINUTES = 15;
// 손절가를 정하는 방법 (exit.stopRule). day-trader-skill-kr(MIT) 청산 계획을 옮긴 것 — stocktrade/exits.mjs
export const STOP_RULES = {
  pct: '산 값 아래 %',
  or_mid: '시가 범위 중간값',
  or_low: '시가 범위 저가',
};

// 외국인·기관 수급 조건 (filters.requireNetBuy, 2026-12-24). 토스 종목별 투자자 매매동향의 오늘 잠정치(장중엔 외국인·기관 합계만 나옴).
export const NET_BUY = {
  foreign: '외국인 순매수',
  institution: '기관 순매수',
  either: '외국인 또는 기관 순매수',
  both: '외국인과 기관 둘 다 순매수',
};
export const FLOW_TTL_MS = 5 * 60_000;
// 수급 기억 (노트북 mpc-stock loadFlows): 받은 값은 FLOW_TTL_MS 동안, 토스가 모른다고 한 종목(404, missing)은 그날 끝까지 다시 묻지 않는다.
export const flowFresh = (e, nowMs, date) => Boolean(e && e.date === date && (e.missing || nowMs - e.at <= FLOW_TTL_MS));
export const flowKeep = (e, nowMs, date) => Boolean(e && e.date === date && (e.missing || nowMs - e.at <= FLOW_TTL_MS * 6));

export function flowBlockReason(rule, flow) {
  if (!rule) return null;
  if (!flow) return '오늘 수급(외국인·기관) 자료 없음';
  const f = flow.foreignNet;
  const i = flow.instNet;
  const fmt = (x) => (x == null ? '모름' : `${x > 0 ? '+' : ''}${Number(x).toLocaleString('ko-KR')}주`);
  const ok = { foreign: f > 0, institution: i > 0, either: f > 0 || i > 0, both: f > 0 && i > 0 }[rule];
  return ok ? null : `수급: ${NET_BUY[rule]} 아님 (외국인 ${fmt(f)}, 기관 ${fmt(i)})`;
}

const int = (min, max) => ({ type: 'int', min, max });
const num = (min, max) => ({ type: 'number', min, max });
const time = () => ({ type: 'time' });
const bool = () => ({ type: 'bool' });

// 칸 정의: [그룹][칸] = { 형식, 설명 }. 여기 없는 칸은 검사에서 실패한다.
export const RULE_FIELDS = {
  universe: {
    source: { type: 'enum', values: Object.keys(SOURCES), desc: '종목을 어디서 고를지' },
    symbols: { type: 'symbols', desc: 'fixed 일 때 종목코드 6자리 목록 (최대 20개)' },
    max: { ...int(1, 10), desc: '한 번에 살펴볼 종목 수 (위에서부터)' },
    themeBookDays: { ...int(1, 20), optional: true, desc: 'theme_followers: 오늘 AI 분석 테마에 더해 지난 이 일수 안 AI 분석에 나온 테마(테마 사전)도 본다. 대장이 오른 테마부터' },
    dailySpec: { type: 'specId', optional: true, desc: 'daily_signal: stocklab/specs/daily 의 규칙표 id (예: gh52_swing). 과거 시험 통과일 때만 산다' },
  },
  filters: {
    stockMoodMin: { ...int(0, 100), nullable: true, desc: '주식 분위기 점수가 이보다 낮으면 새로 사지 않음 (null = 안 봄)' },
    minChangePct: { ...num(-30, 30), desc: '전일 대비 등락률 최소 (%)' },
    maxChangePct: { ...num(-30, 30), desc: '전일 대비 등락률 최대 (%) — 너무 오른 종목 추격 방지' },
    excludeWarnings: { ...bool(), desc: '투자주의·경고 등 유의사항 종목 제외' },
    excludeAiAvoid: { ...bool(), desc: 'AI 분석의 "피할 종목" 제외' },
    requireAiWatch: { ...bool(), desc: 'AI 분석의 "지켜볼 종목"에 있는 것만' },
    maxDataAgeMin: { ...int(15, 240), desc: '시장 현황판 자료가 이보다 오래되면 새로 사지 않음 (분)' },
    // 아래 둘은 universe.source 가 news_flash 일 때만
    newsMaxAgeMin: { ...int(3, 120), optional: true, desc: 'news_flash: 호재 첫 보도 뒤 이 분 안에만 산다 (늦으면 남들이 이미 삼)' },
    requireNetBuy: { type: 'enum', values: Object.keys(NET_BUY), optional: true, desc: '오늘(잠정) 순매수여야 사는 투자자 (토스 종목별 투자자 매매동향)' },
    leaderMinPct: { ...num(0, 30), optional: true, desc: 'theme_followers: 그 테마 대장주가 전일 대비 이만큼(%) 이상 올라 있어야 수혜주를 산다' },
    newsMinStrength: { ...int(1, 3), optional: true, desc: 'news_flash: 호재 강도 최소 (1 특징주·급등 / 2 수주·계약·승인 / 3 상한가·최대 실적·품목허가)' },
  },
  entry: {
    windowStart: { ...time(), desc: '새로 사기 시작 시각 (한국 시간)' },
    windowEnd: { ...time(), desc: '새로 사기 끝 시각' },
    maxNewPerDay: { ...int(0, 20), desc: '하루 새로 사는 최대 횟수 (0 = 제한 없음 — 동시 보유 수·현금 안에서 계속 산다)' },
    // 아래 셋은 없어도 됨 (예전 규칙표는 그대로 none)
    setup: { type: 'enum', values: Object.keys(SETUPS), optional: true, desc: '사는 순간 (none = 조건 맞으면 바로, orb = 시가 범위 돌파)' },
    orMinutes: { ...int(5, 60), optional: true, desc: 'orb 시가 범위 길이 (분, 5의 배수, 기본 15)' },
    minVolumeX: { ...num(0, 10), optional: true, desc: 'orb 신호 봉 거래량 ≥ 범위 봉 평균 × 이 값 (0 = 안 봄)' },
    surgeX: { ...num(1.5, 20), optional: true, desc: 'vol: 최근 완성 5분봉 거래량 ≥ 그날 앞 봉 평균 × 이 값' },
    vwapMaxPct: { ...num(0.5, 10), optional: true, desc: 'vwap: 최근 완성 5분봉 종가가 VWAP 보다 이 % 넘게 위면 안 삼 (추격 방지)' },
  },
  sizing: {
    perTradeKrw: { ...int(100_000, 50_000_000), desc: '한 번에 사는 금액 (원)' },
    maxPositions: { ...int(1, 10), desc: '동시에 들고 있는 최대 종목 수' },
  },
  exit: {
    takeProfitPct: { ...num(0.5, 50), desc: '산 값보다 이만큼 오르면 팖 (%, targetR 이 있으면 안 씀)' },
    stopLossPct: { ...num(0.5, 30), desc: '산 값보다 이만큼 내리면 팖 (%, stopRule 이 or_mid·or_low 면 손절 최대 폭 — 이보다 멀면 안 삼)' },
    trailingStopPct: { ...num(0, 30), desc: '산 뒤 최고가에서 이만큼 내리면 팖 (%, 0 = 안 씀)' },
    closeAt: { ...time(), nullable: true, desc: '이 시각에 정리 (maxHoldDays 를 채운 날만, null = 시각으로는 안 팖)' },
    maxHoldDays: { ...int(0, 20), desc: '최대 보유 거래일 (0 = 산 날 closeAt 에 정리 = 단타)' },
    // 아래 셋은 없어도 됨. 하나라도 있으면 사기 전에 손절가·목표가를 호가 단위로 정해 두고 산 뒤에 안 바꾼다 (exits.mjs)
    stopRule: { type: 'enum', values: Object.keys(STOP_RULES), optional: true, desc: '손절가 정하는 방법 (pct = 산 값 아래 stopLossPct%, or_mid = 시가 범위 중간값, or_low = 시가 범위 저가 — 둘은 entry.setup 이 orb 일 때만)' },
    targetR: { ...num(0.5, 10), optional: true, desc: '목표가 = 산 값 + 이 값 × (산 값 − 손절가)' },
    minRewardRisk: { ...num(0, 10), optional: true, desc: '수수료·매도세 뺀 손익비가 이보다 낮으면 안 삼 (0 = 안 봄)' },
  },
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const minutesOf = (hhmm) => {
  const m = TIME_RE.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const e0 = (r) => r.entry || {};
export function validateRules(rules) {
  const problems = [];
  if (!rules || typeof rules !== 'object') return { ok: false, problems: ['규칙표가 비어 있어요.'], rules: null };
  const out = {};
  for (const g of Object.keys(rules)) if (!RULE_FIELDS[g]) problems.push(`모르는 묶음: ${g}`);
  for (const [g, fields] of Object.entries(RULE_FIELDS)) {
    const src = rules[g];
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
      } else if (f.type === 'specId') {
        if (typeof v !== 'string' || !DAILY_SPEC_RE.test(v)) problems.push(`${path} 는 영문 소문자·숫자·_ 2~40자여야 해요.`);
        else out[g][k] = v;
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
    const nf = out.universe.source === 'news_flash';
    if (nf && (out.filters.newsMaxAgeMin === undefined || out.filters.newsMinStrength === undefined)) problems.push('news_flash 는 filters.newsMaxAgeMin·newsMinStrength 가 있어야 해요.');
    const th = out.universe.source === 'theme_followers';
    if (th && out.filters.leaderMinPct === undefined) problems.push('theme_followers 는 filters.leaderMinPct 가 있어야 해요.');
    if (!th && out.filters.leaderMinPct !== undefined) problems.push('filters.leaderMinPct 는 universe.source 가 theme_followers 일 때만 써요.');
    if (!th && out.universe.themeBookDays !== undefined) problems.push('universe.themeBookDays 는 universe.source 가 theme_followers 일 때만 써요.');
    const ds = out.universe.source === 'daily_signal';
    if (ds && out.universe.dailySpec === undefined) problems.push('daily_signal 은 universe.dailySpec 이 있어야 해요.');
    if (!ds && out.universe.dailySpec !== undefined) problems.push('universe.dailySpec 은 universe.source 가 daily_signal 일 때만 써요.');
    if (ds && e0(out).setup && e0(out).setup !== 'none') problems.push('daily_signal 은 entry.setup 없이 (과거 시험과 같게 장 시작 직후 산다).');
    if (e0(out).setup === 'vol' && out.entry.surgeX === undefined) problems.push('entry.setup vol 은 entry.surgeX 가 있어야 해요.');
    if (e0(out).setup !== 'vol' && out.entry.surgeX !== undefined) problems.push('entry.surgeX 는 entry.setup 이 vol 일 때만 써요.');
    if (e0(out).setup === 'vwap' && out.entry.vwapMaxPct === undefined) problems.push('entry.setup vwap 은 entry.vwapMaxPct 가 있어야 해요.');
    if (e0(out).setup !== 'vwap' && out.entry.vwapMaxPct !== undefined) problems.push('entry.vwapMaxPct 는 entry.setup 이 vwap 일 때만 써요.');
    if (!nf && (out.filters.newsMaxAgeMin !== undefined || out.filters.newsMinStrength !== undefined)) problems.push('filters.newsMaxAgeMin·newsMinStrength 는 universe.source 가 news_flash 일 때만 써요.');
    const e = out.entry;
    if (e.setup === 'orb') {
      const om = e.orMinutes ?? ORB_DEFAULT_MINUTES;
      if (om % 5) problems.push('entry.orMinutes 는 5의 배수여야 해요 (5분봉으로 묶어요).');
      else if (minutesOf(e.windowStart) < 9 * 60 + om) problems.push(`시가 범위 돌파는 범위가 끝난 뒤에 사요: entry.windowStart 를 ${String(9 + Math.floor(om / 60)).padStart(2, '0')}:${String(om % 60).padStart(2, '0')} 이후로.`);
    } else if (e.orMinutes !== undefined || e.minVolumeX !== undefined) problems.push('entry.orMinutes·minVolumeX 는 entry.setup 이 orb 일 때만 써요.');
    if (['or_mid', 'or_low'].includes(out.exit.stopRule) && e.setup !== 'orb') problems.push('exit.stopRule or_mid·or_low 는 시가 범위가 필요해요: entry.setup 이 orb 일 때만 써요.');
  }
  return { ok: !problems.length, problems, rules: problems.length ? null : out };
}

// 규칙표의 사는 순간 → { setup, orMinutes, minVolumeX, key } (key 는 같은 신호를 직원끼리 나눠 쓰고 하루 기록에 남길 때 이름)
export function setupOf(rules) {
  const e = rules?.entry || {};
  if (e.setup === 'vol') return { setup: 'vol', surgeX: e.surgeX, key: `vol${e.surgeX}` };
  if (e.setup === 'vwap') return { setup: 'vwap', vwapMaxPct: e.vwapMaxPct, key: `vwap${e.vwapMaxPct}` };
  if (e.setup !== 'orb') return { setup: 'none', key: null };
  const orMinutes = e.orMinutes ?? ORB_DEFAULT_MINUTES;
  const minVolumeX = e.minVolumeX || 0;
  return { setup: 'orb', orMinutes, minVolumeX, key: `orb${orMinutes}${minVolumeX ? `v${minVolumeX}` : ''}` };
}

// 규칙표의 청산 계획 → { stopRule, targetR, minRewardRisk } | null (세 칸이 다 없으면 예전처럼 % 로만 판다)
export function exitPlanOf(rules) {
  const x = rules?.exit || {};
  if (x.stopRule === undefined && x.targetR === undefined && x.minRewardRisk === undefined) return null;
  return { stopRule: x.stopRule || 'pct', targetR: x.targetR || 0, minRewardRisk: x.minRewardRisk || 0 };
}

const pct = (x) => `${x > 0 ? '+' : ''}${x}%`;
const won = (x) => `${Number(x).toLocaleString('ko-KR')}원`;

export function describeRules(r) {
  const lines = [];
  const u = r.universe;
  lines.push(`종목: ${SOURCES[u.source]}${u.source === 'fixed' ? ` (${u.symbols.join(', ')})` : ''}${u.source === 'daily_signal' ? ` [규칙표 ${u.dailySpec}]` : ''} 중 위에서 ${u.max}개를 살펴봐요.`);
  if (u.source === 'daily_signal')
    lines.push(
      `하루봉 신호: 노트북이 장 운영일 16:30 뒤 전 종목 일봉으로 과거 시험(stocklab dailybt)을 돌리며 '어제 종가로 사는 조건이 맞은 종목'을 순위 순으로 파일에 남겨요. ` +
        `그 규칙표의 과거 시험 판정이 '통과'일 때만, 장 시작 뒤 ${DAILY_SIGNAL_BUY_MIN}분 안에(시험의 '다음 날 시가' 흉내) 사요. ` +
        `신호가 ${DAILY_SIGNAL_MAX_AGE_DAYS}일보다 오래됐거나 신호 종가가 토스 전일 종가와 ${DAILY_SIGNAL_CLOSE_TOL * 100}% 넘게 다르면(어젯밤 시험이 안 돎) 안 사요. 시장 현황판·AI 분석은 안 봐요.`,
    );
  if (u.themeBookDays)
    lines.push(
      `테마 사전: 오늘 AI 분석 테마에 더해 지난 ${u.themeBookDays}일 안 AI 분석에 나온 테마도 봐요 (노트북이 분석이 올 때마다 모아 둠). ` +
        `대장주가 기준 이상 오른 테마만, 많이 오른 대장의 테마부터 수혜주를 살펴봐요. 오늘 분석이 아직 없어도 사요 (그때는 'AI 피할 종목' 거르기만 빠짐).`,
    );
  const f = r.filters;
  const cond = [];
  if (f.stockMoodMin != null) cond.push(`주식 분위기 점수 ${f.stockMoodMin} 이상`);
  cond.push(`전일 대비 ${pct(f.minChangePct)} ~ ${pct(f.maxChangePct)}`);
  if (f.excludeWarnings) cond.push('유의사항(투자주의·경고·위험·단기과열 등) 종목 제외');
  if (f.excludeAiAvoid) cond.push('AI "피할 종목" 제외');
  if (f.requireAiWatch) cond.push('AI "지켜볼 종목"에 있는 것만');
  if (f.requireNetBuy) cond.push(`오늘(잠정) ${NET_BUY[f.requireNetBuy]}일 때만 (토스 종목별 투자자 매매동향, 5분 기억)`);
  if (u.source === 'theme_followers') cond.push(`그 테마 대장주가 전일 대비 ${pct(f.leaderMinPct)} 이상일 때 (수혜주 자신의 등락률은 위 범위)`);
  if (u.source === 'news_flash') cond.push(`호재 첫 보도 후 ${f.newsMaxAgeMin}분 안, 호재 강도 ${f.newsMinStrength} 이상, 그날 같은 종목 악재 기사 없음`);
  if (!['news_flash', 'daily_signal'].includes(u.source)) cond.push(`시장 현황판 자료가 ${f.maxDataAgeMin}분 안의 것일 때만`);
  lines.push(`살 조건: ${cond.join(', ')}.`);
  lines.push(`사는 시간: ${r.entry.windowStart}~${r.entry.windowEnd}, ${r.entry.maxNewPerDay ? `하루 최대 ${r.entry.maxNewPerDay}번` : '하루 횟수 제한 없음 (동시 보유 수·현금 안에서)'}. 5분마다 확인해요.`);
  const so = setupOf(r);
  if (so.setup === 'orb')
    lines.push(
      `사는 순간: 시가 범위 돌파 — 개장 뒤 ${so.orMinutes}분의 고가를 5분봉 종가가 처음 넘은 봉(하루 1번)${so.minVolumeX ? `, 그 봉 거래량이 범위 봉 평균의 ${so.minVolumeX}배 이상` : ''}. ` +
        `토스 1분봉으로 판단하고, 신호가 ${ORB_MAX_SIGNAL_AGE_MIN}분보다 오래됐으면 늦은 진입이라 사지 않아요. 위 살 조건도 다 맞아야 해요.`,
    );
  if (so.setup === 'vol')
    lines.push(`사는 순간: 거래량 급증 — 가장 최근 완성된 5분봉 거래량이 그날 앞 봉 평균의 ${so.surgeX}배 이상이고 오른 봉일 때 (5분봉 3개부터, 신호가 ${ORB_MAX_SIGNAL_AGE_MIN}분보다 오래되면 안 삼). 위 살 조건도 다 맞아야 해요.`);
  if (so.setup === 'vwap')
    lines.push(
      `사는 순간: VWAP 자리 확인 — 가장 최근 완성된 5분봉 종가가 그날 VWAP(개장부터 1분봉 거래량 가중 평균가) 위이고, VWAP 보다 ${so.vwapMaxPct}% 이하로만 위일 때 ` +
        `(VWAP 아래 = 약한 자리, ${so.vwapMaxPct}% 넘게 위 = 추격이라 안 삼). 5분봉 2개(09:10)부터, 토스 1분봉으로 판단. 위 살 조건도 다 맞아야 해요.`,
    );
  lines.push(`금액: 한 번에 ${won(r.sizing.perTradeKrw)}어치 (주 단위로 내림), 동시에 최대 ${r.sizing.maxPositions}종목.`);
  const po = exitPlanOf(r);
  const ex = po
    ? [`목표가(산 값 ${po.targetR ? `+ 위험의 ${po.targetR}배` : `대비 ${pct(r.exit.takeProfitPct)}`})`, `손절가(${po.stopRule === 'pct' ? `산 값 대비 ${pct(-r.exit.stopLossPct)}` : STOP_RULES[po.stopRule]})`]
    : [`산 값 대비 ${pct(r.exit.takeProfitPct)} 이익`, `${pct(-r.exit.stopLossPct)} 손실`];
  if (r.exit.trailingStopPct > 0) ex.push(`산 뒤 최고가에서 ${r.exit.trailingStopPct}% 내림`);
  if (r.exit.maxHoldDays === 0) ex.push(`산 날 ${r.exit.closeAt}`);
  else if (r.exit.closeAt) ex.push(`${r.exit.maxHoldDays}거래일째 ${r.exit.closeAt}`);
  else ex.push(`${r.exit.maxHoldDays}거래일 지난 뒤 첫 확인`);
  lines.push(`팔 조건 (먼저 닿는 것): ${ex.join(' / ')}.`);
  if (po) {
    const no = ['손절 폭이 너무 좁음(호가 2칸 미만)', '목표가가 오늘 상한가보다 높음'];
    if (po.stopRule !== 'pct') no.unshift(`손절가가 산 값보다 ${r.exit.stopLossPct}% 넘게 멂`);
    if (po.minRewardRisk) no.push(`수수료·매도세를 뺀 손익비가 ${po.minRewardRisk} 보다 낮음`);
    lines.push(`청산 계획: 사기 전에 손절가·목표가를 호가 단위로 정하고 산 뒤에는 바꾸지 않아요 (위험 = 산 값 − 손절가). 이럴 땐 안 사요: ${no.join(' / ')}. 급락 때는 손절가보다 나쁜 값에 팔릴 수 있어요.`);
  }
  lines.push(
    u.source === 'daily_signal'
      ? '보유 종목은 1분마다 팔 조건을 확인해요. 그날 손해 보고 판 종목은 그날 다시 사지 않아요.'
      : '보유 종목은 1분마다 팔 조건을 확인해요. 오늘 장중(09:00 이후) 시장 현황판 자료가 없으면 새로 사지 않고, 그날 손해 보고 판 종목은 그날 다시 사지 않아요.',
  );
  lines.push('사기 직전 위험 점검: 토스증권에서 종목 상태를 받아 거래정지·정리매매·VI 발동 중·상태를 못 받은 종목은 항상 사지 않아요' + (f.excludeWarnings ? ' (유의사항도 이때 다시 확인).' : '.'));
  lines.push('모의 체결은 그때 토스 현재가에 ±0.1% 불리하게, 수수료 0.015%·매도세 0.20% 를 뺀 값이에요.');
  return lines;
}

export const CAPABILITIES = `국내 주식 매매 프로그램(노트북 mpc-stock)이 할 수 있는 일:
- 장 운영일(토스 장 운영 정보)의 09:05~15:15 사이 5분마다 직원(전략)별로 판단. 시세는 토스증권 현재가.
- 종목 고르기: 시장 현황판 후보 / AI 분석 지켜볼 종목 / 정해 둔 종목 / AI 분석 오늘의 테마 수혜주(theme_followers: 대장주가 filters.leaderMinPct 이상 오른 뒤 덜 오른 수혜주) /
  AI 분석 오늘의 테마 대장주(theme_leaders) / 뉴스 속보 호재 종목(news_flash: 수집기가 장중 몇 분마다 '특징주·수주·공급계약·품목허가…' 를
  최신순으로 검색해 제목에서 상장 종목·호재/악재·강도를 규칙으로 찾음, AI 안 씀. 첫 보도 후 filters.newsMaxAgeMin 분 안·강도 filters.newsMinStrength 이상·그날 악재 기사 없는 것만.
  새 신호가 오면 5분을 기다리지 않고 그 직원만 바로 판단). 거르기: 주식 분위기 점수, 전일 대비 등락률 범위, 유의사항, AI 피할 종목.
- 사는 순간(선택, entry.setup): none = 조건이 맞으면 바로 / orb = 시가 범위 돌파 — 토스 1분봉을 5분봉으로 묶어 개장 뒤 N분(entry.orMinutes, 기본 15) 고가를
  처음 종가로 넘은 완성 봉(하루 1번, 거래량 배수 entry.minVolumeX 선택). 신호가 ${ORB_MAX_SIGNAL_AGE_MIN}분보다 오래됐으면 안 삼. (day-trader-skill-kr 진입 타이머)
  / vol = 거래량 급증 — 최근 완성 5분봉 거래량이 그날 앞 봉 평균의 entry.surgeX 배 이상인 오른 봉 (5분봉 3개부터).
  / vwap = VWAP 자리 확인 — 그날 1분봉으로 VWAP(거래량 가중 평균가)을 계산해 최근 완성 5분봉 종가가 VWAP 위이고 VWAP 보다 entry.vwapMaxPct % 이하로만 위일 때 (5분봉 2개부터).
- 수급 거르기(선택, filters.requireNetBuy): 토스 종목별 투자자 매매동향의 오늘 잠정 순매수 수량으로 외국인 / 기관 / 둘 중 하나 / 둘 다 순매수일 때만 산다.
- 팔기: 목표 이익 %, 손절 %, 최고가 대비 하락 %(트레일링), 정한 시각 정리(단타) 또는 최대 보유일. 보유 종목은 5분 판단 사이에도 1분마다 확인.
- 청산 계획(선택, day-trader-skill-kr trader-kr-exit): exit.stopRule(pct / or_mid 시가 범위 중간값 / or_low 시가 범위 저가)·exit.targetR(위험의 몇 배에서 목표)·
  exit.minRewardRisk(수수료·매도세 뺀 손익비 최소값) 중 하나라도 있으면 사기 전에 손절가·목표가를 호가 단위로 정하고 산 뒤에는 안 바꾼다.
  범위 손절이 exit.stopLossPct 보다 멀거나, 손절 폭이 호가 2칸·0.05% 보다 좁거나, 목표가가 상한가(전일 종가로 추정)보다 높거나, 손익비가 모자라면 안 삼.
- 항상 지키는 것: 오늘 장중(09:00 이후) 시장 현황판 자료가 없으면 새로 사지 않음(장 전·어제 자료로 안 삼), 그날 손해 보고 판 종목은 그날 다시 안 삼.
- 사기 직전 위험 점검 (day-trader-skill-kr trader-kr-risk): 다른 살 조건을 다 통과한 종목만 토스 종목 정보·유의사항을 받아
  거래정지·정리매매·상장 상태 이상·VI 발동 중·상태를 못 받음 → 항상 안 삼, 오늘 걸린 투자주의·경고·위험·단기과열·신주인수권 등 → filters.excludeWarnings 일 때 안 삼.
- 모의매매: 직원별 모의 장부(현금·보유·손익), 수수료·매도세 반영, 주 단위, 호가 단위.
- 실제 주문: 사장님이 화면에서 누른 서명된 명령만 (시장가·지정가, 매수·매도, 취소). 노트북 .env 의 TOSS_LIVE_ENABLED=true 일 때만,
  한 번 주문 금액 한도 TOSS_LIVE_MAX_ORDER_KRW 안에서만. 직원(전략)은 실제 주문을 내지 않는다.
- 테마 사전(선택, universe.themeBookDays, theme_followers 만): 노트북이 AI 분석이 올 때마다 테마·대장·수혜를 파일에 모아 두고, 지난 N일 안에 나온 테마 중
  대장주가 filters.leaderMinPct 이상 오른 테마의 수혜주를 많이 오른 대장 순으로 본다 (대장 현재가를 먼저 받고 → 수혜주). 오늘 분석이 없어도 산다.
- 하루봉 신호 직원(universe.source daily_signal + universe.dailySpec): 노트북 stocklab 하루봉 과거 시험이 남긴 '어제 종가 신호'(${DAILY_SIGNALS_FILE})를 순위 순으로,
  그 규칙표 판정이 '통과'일 때만 장 시작 뒤 ${DAILY_SIGNAL_BUY_MIN}분 안에 산다 (통과 전엔 안 삼 = 통과한 날부터 자동으로 일함). 팔기는 시험과 같은 목표·손절·최대 보유일.
못 하는 일: 하루봉 규칙표의 'N일선 아래 마감' 팔기(below_ma — 그런 규칙표는 아직 직원으로 안 옮김), 기사 본문·AI 로 호재 판단(news_flash 는 제목 규칙만), 테마·대장·수혜 목록은 AI 분석(하루 2~3번)에서 나온 것만(테마 사전도 지난 분석을 모은 것, 장중 새 테마는 다음 분석 때, 공개 테마 분류 페이지는 안 읽음), 개인·기관 세부(연기금 등) 수급(장중엔 안 나옴), 순매수 금액(수량만 나옴), 호가창·체결강도 보고 사기, 분봉 차트 지표(이동평균·RSI 등, VWAP 만 됨), 20일 신고가 돌파·과매도 반등(아직), ATR 손절, 산 뒤 손절가 옮기기, 손절 폭에 맞춘 수량 조절,
  ETF·우선주 거르기·상한가·호가창 밀림·DART 공시 점검(아직), 보유 종목 팔 때 VI 확인, 장 전·장 후 시간외, 신용·미수, 해외 주식, 조건 주문, 자동 실전 매매.`;

// ---------------------------------------------------------------- 기본 직원 (처음 열 때 만든다)

export const PRESETS = [
  {
    id: 'stk-theme-leader',
    name: '테마 대장주 단타',
    desc: '시장 현황판 후보(돈이 몰리며 오르는 종목) 중 아직 덜 오른 것을 사서 그날 정리해요.',
    rules: {
      universe: { source: 'market_candidates', max: 3 },
      filters: { stockMoodMin: 45, minChangePct: 3, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:10', windowEnd: '13:30', maxNewPerDay: 0 },
      sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
    },
  },
  {
    id: 'stk-ai-watch',
    name: 'AI 관심종목 스윙',
    desc: 'AI 분석이 근거(뉴스·공시)와 함께 "지켜볼 종목"으로 꼽은 것을 사서 최대 3일 들고 가요.',
    rules: {
      universe: { source: 'market_watch', max: 3 },
      filters: { stockMoodMin: 50, minChangePct: -3, maxChangePct: 10, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 240 },
      entry: { windowStart: '09:30', windowEnd: '14:30', maxNewPerDay: 0 },
      sizing: { perTradeKrw: 3_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 8, stopLossPct: 4, trailingStopPct: 3, closeAt: '15:10', maxHoldDays: 3 },
    },
  },
  {
    id: 'stk-early-trend',
    name: '강세장 초기 진입',
    desc: '시장 분위기가 좋을 때만, 막 오르기 시작한 후보를 오전에 사서 다음 날까지 봐요.',
    rules: {
      universe: { source: 'market_candidates', max: 5 },
      filters: { stockMoodMin: 55, minChangePct: 1, maxChangePct: 6, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:05', windowEnd: '11:00', maxNewPerDay: 0 },
      sizing: { perTradeKrw: 2_500_000, maxPositions: 2 },
      exit: { takeProfitPct: 5, stopLossPct: 2, trailingStopPct: 2, closeAt: '15:10', maxHoldDays: 1 },
    },
  },
  {
    id: 'stk-orb',
    name: '시가 범위 돌파 단타',
    desc: '시장 현황판 후보 중, 개장 뒤 15분 고가를 5분봉 종가로 처음 넘은 순간에 사서 그날 정리해요 (day-trader-skill-kr 진입 타이머). 꺼진 채 시작.',
    startActive: false,
    rules: {
      universe: { source: 'market_candidates', max: 5 },
      filters: { stockMoodMin: null, minChangePct: 0, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:15', windowEnd: '13:30', maxNewPerDay: 0, setup: 'orb', orMinutes: 15, minVolumeX: 0 },
      sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
    },
  },
  {
    id: 'stk-orb-plan',
    name: '시가 범위 돌파 단타 (범위 손절)',
    desc: '"시가 범위 돌파 단타"와 똑같이 사고, 팔기만 달라요: 손절은 시가 범위 중간값, 목표는 위험의 2배, 비용 뺀 손익비 1 이상일 때만 (day-trader-skill-kr 기본값). 꺼진 채 시작.',
    startActive: false,
    rules: {
      universe: { source: 'market_candidates', max: 5 },
      filters: { stockMoodMin: null, minChangePct: 0, maxChangePct: 15, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90 },
      entry: { windowStart: '09:15', windowEnd: '13:30', maxNewPerDay: 0, setup: 'orb', orMinutes: 15, minVolumeX: 0 },
      sizing: { perTradeKrw: 2_000_000, maxPositions: 3 },
      exit: { takeProfitPct: 4, stopLossPct: 5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0, stopRule: 'or_mid', targetR: 2, minRewardRisk: 1 },
    },
  },
];

// 뉴스 속보 직원 (2026-12-23 사장님 지시 "뉴스를 최대한 빨리 읽고 남들보다 먼저 산다"). 팔기는 다른 단타와 같게 (+4% / -2.5% / 15:10) → 사는 근거만 비교.
const NEWS_FLASH_RULES = (minStrength) => ({
  universe: { source: 'news_flash', max: 5 },
  filters: { stockMoodMin: null, minChangePct: -3, maxChangePct: 5, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90, newsMaxAgeMin: 20, newsMinStrength: minStrength },
  entry: { windowStart: '09:05', windowEnd: '14:30', maxNewPerDay: 0 },
  sizing: { perTradeKrw: 1_000_000, maxPositions: 3 },
  exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: 0 },
});
PRESETS.push(
  {
    id: 'stk-news-flash',
    name: '뉴스 속보 단타',
    desc: '호재 기사(특징주·수주·계약·승인…)가 처음 난 뒤 20분 안에, 아직 +5% 안 오른 종목을 바로 사서 그날 정리해요. 분위기 안 봄.',
    startActive: false,
    rules: NEWS_FLASH_RULES(1),
  },
  {
    id: 'stk-news-flash-strong',
    name: '뉴스 속보 단타 (센 호재만)',
    desc: '"뉴스 속보 단타" 와 같고, 수주·계약·승인 이상(강도 2+) 호재만 사요. 약한 기사(특징주·급등)를 빼면 나아지는지 비교.',
    startActive: false,
    rules: NEWS_FLASH_RULES(2),
  },
);

// 테마 대장 → 수혜주 직원 (지시서 #10 3-4, 사장님 가설 "대장이 오른 걸 확인한 뒤 같은 테마 덜 오른 수혜주") + 거래량 급증 (2026-12-24).
// 테마·대장·수혜 목록은 AI 분석(오늘의 테마). 분위기 안 봄, 하루 3번, 손절 -2.5%, 목표 +4% — 판정(거래 20번 또는 2주) 전에 안 바꾼다.
const THEME_RULES = ({ source = 'theme_followers', leaderMinPct = 5, min = -2, max = 3, hold = 0, surgeX = null, windowStart = '09:15', windowEnd = '14:00', maxN = 6 } = {}) => ({
  universe: { source, max: maxN },
  filters: { stockMoodMin: null, minChangePct: min, maxChangePct: max, excludeWarnings: true, excludeAiAvoid: true, requireAiWatch: false, maxDataAgeMin: 90, ...(source === 'theme_followers' ? { leaderMinPct } : {}) },
  entry: { windowStart, windowEnd, maxNewPerDay: 0, ...(surgeX ? { setup: 'vol', surgeX } : {}) },
  sizing: { perTradeKrw: 1_000_000, maxPositions: 3 },
  exit: { takeProfitPct: 4, stopLossPct: 2.5, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: hold },
});
PRESETS.push(
  { id: 'stk-follow-a', name: '수혜주 A (대장 +5%)', startActive: false, desc: '오늘의 테마 대장주가 +5% 넘게 오른 걸 확인한 뒤, 같은 테마 수혜주 중 아직 +3% 안 오른 것을 사서 그날 정리해요.', rules: THEME_RULES({ leaderMinPct: 5 }) },
  { id: 'stk-follow-b', name: '수혜주 B (대장 +10%)', startActive: false, desc: '수혜주 A 와 같고, 대장주가 +10% 넘게 올랐을 때만 (테마가 더 확실할 때).', rules: THEME_RULES({ leaderMinPct: 10 }) },
  { id: 'stk-follow-c', name: '수혜주 C (+거래량 급증)', startActive: false, desc: '대장 +5% 이상, 수혜주 0~+2% 이고 그 수혜주 5분봉 거래량이 앞 평균의 3배 넘게 터질 때 (돈이 막 들어오는 순간).', rules: THEME_RULES({ leaderMinPct: 5, min: 0, max: 2, surgeX: 3 }) },
  { id: 'stk-follow-d', name: '수혜주 D (2일 보유)', startActive: false, desc: '수혜주 A 와 같이 사고, 그날 팔지 않고 2거래일째 15:10 까지 들고 가요 (수혜주가 늦게 따라오는지).', rules: THEME_RULES({ leaderMinPct: 5, hold: 2 }) },
  { id: 'stk-leader-follow', name: '대장 추종', startActive: false, desc: '오늘의 테마 대장주 자체가 +5~8% 구간일 때 사서 그날 정리해요 (대장에 올라타기 vs 수혜주 비교용).', rules: THEME_RULES({ source: 'theme_leaders', min: 5, max: 8, windowEnd: '13:30' }) },
  { id: 'stk-follow-a-flow', name: '수혜주 A + 외국인·기관 순매수', startActive: false, desc: '수혜주 A 와 같고, 그 수혜주를 오늘 외국인이나 기관이 순매수하고 있을 때만 (큰손이 같이 사는지).', rules: { ...THEME_RULES({ leaderMinPct: 5 }), filters: { ...THEME_RULES({ leaderMinPct: 5 }).filters, requireNetBuy: 'either' } } },
  { id: 'stk-news-flow', name: '뉴스 속보 + 외국인·기관 순매수', startActive: false, desc: '"뉴스 속보 단타" 와 같은 호재 종목을, 오늘 외국인이나 기관이 순매수하고 있을 때만 사요.', rules: { ...NEWS_FLASH_RULES(1), filters: { ...NEWS_FLASH_RULES(1).filters, requireNetBuy: 'either' } } },
  { id: 'stk-news-volume', name: '뉴스 속보 + 거래량 확인', startActive: false, desc: '"뉴스 속보 단타" 와 같은 호재 종목을, 5분봉 거래량이 앞 평균의 2배 넘게 터진 걸 확인하고 사요 (뉴스가 진짜 돈을 끌어오는지).',
    rules: { ...NEWS_FLASH_RULES(1), entry: { windowStart: '09:15', windowEnd: '14:30', maxNewPerDay: 0, setup: 'vol', surgeX: 2 } } },
  // 2026-12-26 저녁: 테마 사전 (지시서 #10 3-2 출처 ①). 수혜주 A 와 사는 조건·팔기·숫자가 같고 '어느 테마를 보나'만 다르다 → A 와 짝으로 비교.
  // 12/24(켠 첫날 오후) 수혜주 직원이 살펴본 종목은 4개뿐 — 오늘 분석 테마 최대 4 × 수혜 3 중 앞 6개만 본다. 10일은 결과를 보기 전에 정함 — 판정 전에 안 바꾼다.
  { id: 'stk-follow-a-book', name: '수혜주 A (테마 사전 10일)', startActive: false, desc: '수혜주 A 와 같고, 오늘 AI 분석 테마만이 아니라 지난 10일 AI 분석에 나온 테마 중 대장이 +5% 넘게 오른 테마의 덜 오른 수혜주를 사요 (많이 오른 대장의 테마부터).',
    rules: { ...THEME_RULES({ leaderMinPct: 5 }), universe: { source: 'theme_followers', max: 6, themeBookDays: 10 } } },
);

// 하루봉 신호 직원 (2027-01-01, 주식팀장). stocklab/specs/daily 규칙표를 그대로 모의 직원으로 — 과거 시험 판정이 '통과'인 날만 산다 (통과 전엔 '대기').
// 시험과 같게: 어제 종가 신호 → 장 시작 직후(시가 흉내), 순위 위에서 하루 최대 3종목, 동시 최대 10종목, 팔기 = 규칙표 tp·sl·max_days
// (시험은 산 날을 1일째로 세서 max_days 째 종가에 팖 → maxHoldDays = max_days − 1, 15:10). 'N일선 아래 마감' 팔기(below_ma)가 있는
// breakout20_volume·pullback_ma20_trend 는 팔기 칸이 없어 아직 안 옮김. 테스트가 규칙표 파일과 숫자가 같은지 확인한다 (stocktrade/test/dailysignal.test.mjs).
export const DAILY_SPEC_EMPLOYEES = [
  { spec: 'gh52_swing', name: '하루봉: 52주 신고가 근접 스윙', tp: 15, sl: 8, maxDays: 20, desc: '52주 고가의 95% 이상·20일선 위에서 마감한 종목을 다음 날 아침에 사서 +15% / −8% / 20거래일 (George & Hwang 2004, 한국 GH 모멘텀 연구).' },
  { spec: 'gh52_swing_nomax', name: '하루봉: 52주 신고가 근접 (복권형 빼기)', tp: 15, sl: 8, maxDays: 20, desc: '위와 같고 최근 20일 하루 최대 상승이 10% 넘은 "복권형" 종목은 빼요 (한국 MAX 효과, Goh & Kim 2024).' },
  { spec: 'quiet_dip_trend', name: '하루봉: 상승 추세 속 조용한 하락 반등', tp: 6, sl: 7, maxDays: 7, desc: '상승 추세(20일선 > 60일선) 속 거래가 말라붙은(20일 평균의 0.6배 이하) 하락일 다음 날 아침에 사서 +6% / −7% / 7거래일 (한국 저거래량 프리미엄, Chae & Kang 2019).' },
  { spec: 'reversal_week_liquid', name: '하루봉: 큰 종목 1주 낙폭 반등', tp: 6, sl: 6, maxDays: 5, desc: '거래대금 큰 종목이 5일 동안 8~25% 빠졌을 때(120일선 위) 다음 날 아침에 사서 +6% / −6% / 5거래일 (한국 단기 반전, KAIST 2024).' },
  { spec: 'shock_dip_liquid', name: '하루봉: 큰 종목 하루 급락 반등', tp: 6, sl: 8, maxDays: 5, desc: '거래대금 큰 종목이 하루 10~25% 빠진 다음 날 아침에 사서 +6% / −8% / 5거래일 (한국 가격 충격 뒤 반전, Lee·Park·Son 2023).' },
  { spec: 'rsi2_dip_ma200', name: '하루봉: 200일선 위 RSI(2) 과매도 반등', tp: 5, sl: 8, maxDays: 5, desc: '200일선 위 종목의 RSI(2)가 10 이하로 떨어진 다음 날 아침에 사서 +5% / −8% / 5거래일 (Connors & Alvarez 2008, 비용 넣은 우리 시험으로 판단).' },
  // 2027-01-02: 첫 '공시' 규칙표. 신호 = stocklab 이 받은 DART 시장 전체 공시(market_events). DART 키가 없으면 시험이 '자료 없음' → 계속 대기.
  { spec: 'buyback_next_open', name: '하루봉: 자기주식 취득 결정 공시 다음 날', tp: 8, sl: 6, maxDays: 3, desc: '자기주식 취득 결정(주요사항보고서)을 공시한 종목을 다음 날 아침에 사서 +8% / −6% / 3거래일 (한국 2015~2024 공시 뒤 +2일까지 초과 수익, JRFM 2026).' },
];
export const dailySpecRules = (e) => ({
  universe: { source: 'daily_signal', max: 10, dailySpec: e.spec },
  filters: { stockMoodMin: null, minChangePct: -30, maxChangePct: 30, excludeWarnings: false, excludeAiAvoid: false, requireAiWatch: false, maxDataAgeMin: 240 },
  entry: { windowStart: '09:05', windowEnd: '10:25', maxNewPerDay: 3 },
  sizing: { perTradeKrw: 1_000_000, maxPositions: 10 },
  exit: { takeProfitPct: e.tp, stopLossPct: e.sl, trailingStopPct: 0, closeAt: '15:10', maxHoldDays: e.maxDays - 1 },
});
PRESETS.push(...DAILY_SPEC_EMPLOYEES.map((e) => ({ id: `stk-daily-${e.spec.replace(/_/g, '-')}`, name: e.name, startActive: false, desc: `${e.desc} 과거 시험 판정이 '통과'인 날만 사요 (통과 전엔 대기).`, rules: dailySpecRules(e) })));

// 이미 있는 직원 규칙표에 한 번만 적용할 변경 (사장님 지시). 사이트가 /stocks 를 열 때 아직 안 받은 직원에게 새 버전으로 저장한다.
// 실전이 켜진 직원(live 표시)은 건드리지 않는다. 적용한 id 는 직원 문서 rulePatches 에 남는다.
export const RULE_PATCHES = [
  {
    id: '2026-12-24-no-daily-cap',
    reason: '사장님 지시 12/24: 하루 새로 사기 횟수 제한 없앰 (데이터를 더 쌓으려고). 동시 보유 수·현금·같은 날 손절 종목 다시 안 사기는 그대로',
    // 하루봉 신호 직원(daily_signal)은 빼요: 과거 시험이 '하루 최대 3종목'으로 통과한 규칙이라 모의도 같아야 시험을 확인할 수 있어요 (2027-01-01 주식팀장)
    apply: (r) => (r?.entry && r.entry.maxNewPerDay !== 0 && r.universe?.source !== 'daily_signal' ? { ...r, entry: { ...r.entry, maxNewPerDay: 0 } } : null),
  },
];

// 직원 하나 → 적용할 변경 [{ id, reason, rules }] (순수 함수). 이미 받았거나, 바꿀 게 없거나, 실전 직원이면 빈 목록.
export function pendingRulePatches(member) {
  if (!member?.rules || member.live || member.liveEnabled) return [];
  const done = new Set(member.rulePatches || []);
  const out = [];
  let rules = member.rules;
  for (const p of RULE_PATCHES) {
    if (done.has(p.id)) continue;
    const next = p.apply(rules);
    if (!next) continue;
    const v = validateRules(next);
    if (!v.ok) continue;
    rules = v.rules;
    out.push({ id: p.id, reason: p.reason, rules });
  }
  return out;
}

// ---------------------------------------------------------------- 지시로 정한 모의 직원 (수정 지시서 #10 3-1, 2026-12-22)
// 이미 직원이 있어도, 아래 직원이 없으면 사이트가 처음 열릴 때 한 번 만든다 (켠 채, 모의만).
//   preset: PRESETS 를 그대로 (사장님이 [+ 직원 추가]로 이미 만들었으면 presetId 로 알아보고 안 만든다)
//   twinOf: 그 직원의 '지금' 규칙표를 복사하고 분위기 조건만 뺀다 (분위기 조건이 돈을 지키는지·기회를 막는지 비교)
// 테마 대장주 단타의 쌍둥이는 대조군(분위기 무시)이 이미 그 역할이라 만들지 않는다. 대조군은 분위기 조건이 원래 없다.
export const ROSTER_ADDITIONS = [
  { id: 'stk-orb', preset: 'stk-orb' },
  { id: 'stk-orb-plan', preset: 'stk-orb-plan' },
  { id: 'stk-ai-watch-nomood', twinOf: 'stk-ai-watch', name: 'AI 관심종목 스윙 (분위기 무시)' },
  { id: 'stk-early-trend-nomood', twinOf: 'stk-early-trend', name: '강세장 초기 진입 (분위기 무시)' },
  { id: 'stk-news-flash', preset: 'stk-news-flash' }, // 2026-12-23
  { id: 'stk-news-flash-strong', preset: 'stk-news-flash-strong' },
  { id: 'stk-follow-a', preset: 'stk-follow-a' }, // 2026-12-24 테마 대장 → 수혜주 + 거래량
  { id: 'stk-follow-b', preset: 'stk-follow-b' },
  { id: 'stk-follow-c', preset: 'stk-follow-c' },
  { id: 'stk-follow-d', preset: 'stk-follow-d' },
  { id: 'stk-leader-follow', preset: 'stk-leader-follow' },
  { id: 'stk-news-volume', preset: 'stk-news-volume' },
  { id: 'stk-follow-a-flow', preset: 'stk-follow-a-flow' },
  { id: 'stk-news-flow', preset: 'stk-news-flow' },
  { id: 'stk-follow-a-book', preset: 'stk-follow-a-book' }, // 2026-12-26 테마 사전 (수혜주 A 와 짝)
  // 2026-12-24 사장님 결정: '넓은 손절' 쌍둥이 — 사는 조건은 원본 지금 규칙표 그대로, 팔기만 손절 -5% / 익절 +8% (산 직후 출렁임에 팔리는지 비교)
  { id: 'stk-control-wide', twinOfName: '대조군: 분위기 무시', mutate: 'wideExit', name: '대조군 (넓은 손절)' },
  { id: 'stk-theme-leader-wide', twinOf: 'stk-theme-leader', mutate: 'wideExit', name: '테마 대장주 단타 (넓은 손절)' },
  { id: 'stk-follow-a-wide', twinOf: 'stk-follow-a', mutate: 'wideExit', name: '수혜주 A (넓은 손절)' },
  { id: 'stk-news-flash-wide', twinOf: 'stk-news-flash', mutate: 'wideExit', name: '뉴스 속보 단타 (넓은 손절)' },
  // 2026-12-28 아침: 'VWAP 자리 확인' 쌍둥이 — 원본 지금 규칙표 그대로 + 사는 순간에 VWAP 위·2% 이하만 (추격 매수·사자마자 손절이 줄어드는지).
  // 원본 = 7일 거래가 가장 많은 두 직원 (대조군 12번: 사자마자 손절 5번 · 추격 4번 / 테마 대장주 9번: 사자마자 손절 3번 · 추격 2번) → 판정이 빨리 난다.
  { id: 'stk-control-vwap', twinOfName: '대조군: 분위기 무시', mutate: 'vwap', name: '대조군 (VWAP 자리 확인)' },
  { id: 'stk-theme-leader-vwap', twinOf: 'stk-theme-leader', mutate: 'vwap', name: '테마 대장주 단타 (VWAP 자리 확인)' },
  // 2027-01-01 주식팀장: 하루봉 신호 직원 6명 — 과거 시험 '통과'인 규칙표만 사고 나머지는 대기 (재직 상한은 실제로 사는 직원으로 센다, 장부 1장)
  ...DAILY_SPEC_EMPLOYEES.map((e) => ({ id: `stk-daily-${e.spec.replace(/_/g, '-')}`, preset: `stk-daily-${e.spec.replace(/_/g, '-')}` })),
];

// ---------------------------------------------------------------- 퇴사 (주식팀 팀장 판정, 2026-12-30~)
// 판정(거래 20번 또는 2주)에서 비용 뺀 거래당 평균 ≤ 0 이거나, 재직 상한 15명을 넘어 성적 꼴찌인 직원.
// 사이트가 /stocks 를 처음 열 때 한 번만 끈다 (active: false + retiredAt·retireReason). 규칙표·기록·보유는 그대로 —
// 보유 종목은 노트북이 원래 팔기 규칙대로 판다 (꺼진 직원도 보유는 판다). 사장님이 다시 켜면 다시 끄지 않는다 (retiredAt 이 이미 있으면 건너뜀).
// 이유·숫자는 docs/STRATEGY_BOOK_STOCK.md 1장에도 적는다.
export const ROSTER_RETIRE = [
  { id: 'stk-ai-watch', at: '2026-12-30', reason: '2주 판정: 10번 비용 뺀 평균 −1.47% (앞 −2.08% · 뒤 −1.06%, 승률 10%) — 많이 오른 뒤 추격·오르다 꺾여 손실 정리 반복' },
  { id: 'stk-ai-watch-nomood', at: '2026-12-30', reason: '원본(AI 관심종목 스윙)과 거래가 같음(차이 0%) · 4번 −2.39% — 분위기 조건이 결과를 안 바꿈, 원본과 함께 퇴사' },
  { id: 'stk-early-trend', at: '2026-12-30', reason: '2주 판정: 6번 비용 뺀 평균 −1.33% (앞 −1.23% · 뒤 −1.43%) — 추격·사자마자 손절' },
  { id: 'stk-early-trend-nomood', at: '2026-12-30', reason: '원본(강세장 초기 진입)과 거래가 같음(차이 0%) · 3번 −1.43%, 원본과 함께 퇴사' },
  { id: 'stk-news-flash-strong', at: '2026-12-30', reason: '재직 상한 15명 초과 → 거래 있는 직원 중 꼴찌: 4번 −1.76% (승률 0%, 앞·뒤 모두 마이너스)' },
  { id: 'stk-follow-b', at: '2026-12-30', reason: '재직 상한 15명 초과 → 수혜주 A(대장 +5%)의 좁은 부분집합(대장 +10%), 거래 0번. A 거래를 대장 상승률로 나눠 보면 같은 답이 나옴' },
];

// 지금 직원 목록 → 끌 직원 [{ id, patch }] (순수 함수). 켜져 있고 아직 퇴사 기록이 없는 직원만.
export function rosterRetirements(members, now = Date.now()) {
  const out = [];
  for (const r of ROSTER_RETIRE) {
    const m = members.find((x) => x.id === r.id);
    if (!m || m.retiredAt || m.active === false) continue;
    out.push({ id: r.id, patch: { active: false, retiredAt: now, retireReason: r.reason, retireDecidedOn: r.at, updatedAt: now } });
  }
  return out;
}

// 쌍둥이 규칙표 바꾸기: nomood = 분위기 조건만 뺌, wideExit = 팔기만 넓게
export const WIDE_EXIT = { stopLossPct: 5, takeProfitPct: 8 };
const TWIN = {
  nomood: { apply: (r) => { r.filters.stockMoodMin = null; }, desc: '분위기 조건만 뺐어요 (분위기 조건이 돈을 지키는지, 기회를 막는지 비교)', reason: '분위기 조건 없는 쌍둥이' },
  wideExit: {
    apply: (r) => { r.exit = { ...r.exit, stopLossPct: WIDE_EXIT.stopLossPct, takeProfitPct: WIDE_EXIT.takeProfitPct }; },
    desc: `사는 조건은 같고 팔기만 손절 -${WIDE_EXIT.stopLossPct}% / 익절 +${WIDE_EXIT.takeProfitPct}% 로 넓혔어요 (산 직후 출렁임에 팔리는지 비교)`,
    reason: `넓은 손절 쌍둥이 (손절 -${WIDE_EXIT.stopLossPct}% / 익절 +${WIDE_EXIT.takeProfitPct}%)`,
  },
  vwap: {
    // 원본에 다른 사는 순간(orb·vol)이 있으면 쌍둥이를 만들지 않는다 (두 가지가 섞이면 무엇 때문인지 모름)
    apply: (r) => {
      if (r.entry.setup && r.entry.setup !== 'none') return false;
      r.entry = { ...r.entry, setup: 'vwap', vwapMaxPct: VWAP_DEFAULT_MAX_PCT };
    },
    desc: `사는 순간만 더했어요: 최근 완성 5분봉 종가가 그날 VWAP 위이고 VWAP 보다 ${VWAP_DEFAULT_MAX_PCT}% 이하로만 위일 때 (추격 매수·사자마자 손절이 줄어드는지 비교)`,
    reason: `VWAP 자리 확인 쌍둥이 (VWAP 위·${VWAP_DEFAULT_MAX_PCT}% 이하)`,
  },
};

// 지금 직원 목록 → 새로 만들 직원 문서들 (순수 함수). 규칙표 검사를 통과한 것만.
export function rosterAdditions(members, now = Date.now()) {
  const has = (id) => members.some((m) => m.id === id || m.presetId === id);
  const out = [];
  for (const r of ROSTER_ADDITIONS) {
    if (members.some((m) => m.id === r.id) || (r.preset && has(r.preset))) continue;
    let base;
    if (r.preset) {
      const p = PRESETS.find((x) => x.id === r.preset);
      if (!p) continue;
      base = { name: p.name, desc: p.desc.replace(/\s*꺼진 채 시작\.?$/, ''), presetId: p.id, rules: p.rules, reason: '지시서 #10: 모의 직원으로 등록' };
    } else {
      const src = (r.twinOf ? members.find((m) => m.id === r.twinOf) : members.find((m) => m.name === r.twinOfName)) || null;
      const p = r.twinOf ? PRESETS.find((x) => x.id === r.twinOf) : null;
      const rules = JSON.parse(JSON.stringify(src?.rules || p?.rules || null));
      if (!rules?.filters || !rules?.exit) continue;
      const tw = TWIN[r.mutate || 'nomood'];
      if (tw.apply(rules) === false) continue;
      base = {
        name: r.name,
        desc: `"${src?.name || p?.name}" 과 규칙표가 같고 ${tw.desc}.`,
        presetId: src?.presetId || r.twinOf || null,
        twinOf: src?.id || r.twinOf,
        rules,
        reason: `${{ wideExit: '사장님 결정 12/24', vwap: '12/28 예약 세션 (사장님 방향: 근거 있는 새 사는 방법은 모의 직원으로)' }[r.mutate] || '지시서 #10'}: ${src?.name || p?.name} v${src?.rulesVersion || 1} 의 ${tw.reason}`,
      };
    }
    const v = validateRules(base.rules);
    if (!v.ok) continue;
    out.push({ id: r.id, ...base, rules: v.rules, rulesVersion: 1, active: true, paperCash: DEFAULT_PAPER_CASH, createdAt: now, rosterAddedAt: now });
  }
  return out;
}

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
