// 매일 개선 루프 규격 (외부 의존 없음 → improve/test 에서 테스트).
//
// Firestore (접두사 mpc_imp_, 공용 COL 에 넣지 않는다)
//   mpc_imp_cards/*        제안 카드 (전략 수정 / 시장조사 수정 / 개발 필요). 사장님이 [승인]해야 적용된다.
//   mpc_imp_runs/{날짜}     하루 분석 결과 (직원별 성과·손실 원인·하루 못 산 이유). 디지스트가 이것을 읽는다.
//   mpc_imp_status/run     마지막 분석 (하루 한 번 잠금)
//
// 숫자는 전부 프로그램이 계산한다 (analyze.mjs). AI 는 쓰지 않는다 (비용 0).

export const COLLECTIONS = {
  cards: 'mpc_imp_cards',
  runs: 'mpc_imp_runs',
  status: 'mpc_imp_status',
};

export const LOOKBACK_DAYS = 7; // 성과·손실 원인 요약 (디지스트)
export const STRATEGY_LOOKBACK_DAYS = 14; // 전략 수정 제안의 근거 기간
export const MIN_TRADES_FOR_STRATEGY = 20; // 이보다 적게 거래한 직원은 전략 제안을 하지 않는다 (우연을 규칙으로 만들지 않게)
export const MAX_CARDS_PER_RUN = 3; // 하루 최대 카드 수
export const CARD_OPEN_DAYS = 3; // 열린 카드는 3일 지나면 만료 (그 사이 거래가 쌓여 숫자가 바뀐다)
export const REJECT_QUIET_DAYS = 7; // 거절한 것과 같은 제안은 7일 동안 다시 내지 않는다
export const REPEAT_MIN = 3; // 같은 원인 3번 이상이고
export const REPEAT_SHARE = 0.3; // 손실 거래의 30% 이상이면 '반복 손실 원인'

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
