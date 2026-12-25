// 매일 개선 루프 규격 (외부 의존 없음 → improve/test 에서 테스트).
//
// Firestore (접두사 mpc_imp_, 공용 COL 에 넣지 않는다)
//   mpc_imp_cards/*         제안 카드 (전략 수정 / 시장조사 수정 / 개발 필요). 사장님이 [승인]해야 적용된다.
//   mpc_imp_runs/{날짜}      하루 분석 요약 (직원별 성과·손실 원인·하루 못 산 이유)
//   mpc_imp_digest/latest   디지스트 (노트북이 만든 마크다운 + 자료). /api/improve/digest 가 이 문서 1개만 읽는다.
//   mpc_imp_status/run      마지막 분석 (하루 한 번 잠금)
//   mpc_imp_status/request  /improve [지금 분석]·카드 결정 → 노트북 mpc-improve 가 리스너로 받는다
//   mpc_imp_status/agent    노트북 mpc-improve 상태 (분석·요약 때만 씀, 연결 신호 없음)
//
// 계산은 노트북 mpc-improve(improve/agent)가 한다 (2026-12-18~). 원자료(장중 하루 기록·모의 체결 14일)는 노트북 파일.
// 숫자는 전부 프로그램이 계산한다 (analyze.mjs·daily.mjs). AI 는 쓰지 않는다 (비용 0).

export const COLLECTIONS = {
  cards: 'mpc_imp_cards',
  runs: 'mpc_imp_runs',
  status: 'mpc_imp_status',
  digest: 'mpc_imp_digest',
};
export const DIGEST_DOC = 'latest';

// 노트북 mpc-improve 일정 (한국 시간, 분)
export const RUN_AT_MIN = 15 * 60 + 40; // 장 마감 뒤 개선 분석 (장 운영일)
export const DIGEST_REFRESH_MIN = [5 * 60 + 50, 18 * 60 + 40]; // 06:00·19:00 개발 세션 전에 디지스트의 카드·프로그램 상태를 새로
// 코인 규칙표 과거 시험 자동 실행 (2026-12-25): 사장님이 `cd worker && npm run backtest` 를 손으로 돌리지 않아도
// 매일 05:20 에 mpc-improve 가 같은 명령을 따로 띄워(자식 프로세스) 돌린다 → 05:50 디지스트 "0-3" 에 나온다. 코인은 휴장 없음.
export const COIN_BT_AT_MIN = 5 * 60 + 20;
export const COIN_BT_MAX_AGE_H = 20; // 결과 파일이 이보다 오래됐으면 (켤 때·05:20) 다시 돌린다
export const COIN_BT_RETRY_H = 6; // 실패했으면 이 시간 안에는 다시 시도하지 않는다 (업비트에 계속 묻지 않게)
export const COIN_BT_TIMEOUT_MIN = 40; // 이보다 오래 걸리면 멈춘다 (처음엔 코인 16개 업비트 봉 + 바이낸스 큰손·개미 1년치 파일로 15분 안팎 예상, 다음부터 1~2분)
// 코인 모의 직원 (2026-12-25 저녁): 과거 시험 '통과' 규칙표만, 업비트 공개 캔들로 시작 시각 뒤 봉에 모의매매 (worker/src/coinpaper-cli.js).
// 매시간 :03 (1시간봉이 끝난 직후) + 켤 때·과거 시험 뒤에 자식 프로세스로 띄운다. 통과한 규칙표가 없으면 업비트에 묻지 않고 바로 끝난다.
export const COIN_PAPER_AT_MIN_OF_HOUR = 3;
export const COIN_PAPER_TIMEOUT_MIN = 10;
// 외국 코인 뉴스 (RSS, 키·AI 없음): 3분마다 따로 띄운다 (긴 과거 시험을 기다리지 않게 줄 밖에서)
export const COIN_NEWS_EVERY_MIN = 3;

export const LOOKBACK_DAYS = 7; // 성과·손실 원인 요약 (디지스트)
export const STRATEGY_LOOKBACK_DAYS = 14; // 전략 수정 제안의 근거 기간
export const MIN_TRADES_FOR_STRATEGY = 20; // 이보다 적게 거래한 직원은 전략 제안을 하지 않는다 (우연을 규칙으로 만들지 않게)
export const MAX_CARDS_PER_RUN = 3; // 하루 최대 카드 수
export const CARD_OPEN_DAYS = 3; // 열린 카드는 3일 지나면 만료 (그 사이 거래가 쌓여 숫자가 바뀐다)
export const REJECT_QUIET_DAYS = 7; // 거절한 것과 같은 제안은 7일 동안 다시 내지 않는다
export const REPEAT_MIN = 3; // 같은 원인 3번 이상이고
export const REPEAT_SHARE = 0.3; // 손실 거래의 30% 이상이면 '반복 손실 원인'

// 판정 성적표 (DIRECTIVE §3-4·§6, 2026-12-24 저녁): 판정은 거래 20번 또는 2주 중 먼저. 실전 후보 = 비용 뺀 거래당 평균·기간 앞·뒤 절반 모두 > 0, 거래 20번 이상.
export const VERDICT_MIN_TRADES = 20;
export const VERDICT_MIN_DAYS = 14;
// 뉴스 속보: 첫 보도 후 몇 분 뒤 샀나 (분, [이상, 미만))
export const NEWS_DELAY_BUCKETS = [
  { key: '0-5', label: '0~5분', from: 0, to: 5 },
  { key: '5-10', label: '5~10분', from: 5, to: 10 },
  { key: '10-20', label: '10~20분', from: 10, to: 20 },
  { key: '20+', label: '20분 넘어', from: 20, to: Infinity },
];

export const KINDS = {
  strategy: '전략 수정',
  research: '시장조사 수정',
  dev: '개발 필요',
};
export const STATUS = {
  open: '결정 기다림',
  approved: '승인',
  rejected: '거절',
  expired: '만료',
  stale: '적용 안 됨 (그 사이 바뀜)',
  done: '개발 완료',
};

// 손실 원인 (한 거래에 여러 개가 붙을 수 있다. 앞에 있는 것이 주된 원인)
export const CAUSES = {
  weak_mood: { label: '분위기 약할 때 매수', hint: '산 때 주식 분위기 점수가 50 미만' },
  stale_data: { label: '오래된 자료로 매수', hint: '산 때 시장 현황판 자료가 60분보다 오래됨' },
  chase: { label: '많이 오른 뒤 추격 매수', hint: '산 때 등락률이 규칙 범위의 위쪽 1/3' },
  no_brief: { label: 'AI 분석 없이 매수', hint: '산 날 AI 분석이 아직 없었음' },
  fast_stop: { label: '사자마자 손절', hint: '산 뒤 30분 안에 손절선에 닿음 (산 자리가 나빴음)' },
  stop: { label: '손절', hint: '손절선에 닿음' },
  time_exit: { label: '시간 정리에서 손실', hint: '목표에 못 닿고 정한 시각·보유일에 판 손실' },
  trailing: { label: '오르다 꺾여 손실 정리', hint: '최고가 대비 하락 정리가 손실로 끝남' },
  costs: { label: '비용 수준의 작은 손실', hint: '수수료·세금·호가 차이(왕복 약 0.45%) 정도만 잃음' },
};

export const kstDate = (ms = Date.now()) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
export const kstMinutes = (ms) => {
  const d = new Date(ms + 9 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
export const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
