// 마케팅사업부 전용 Firestore 컬렉션. 전부 'mpc_mkt_' 로 시작한다.
// 다른 부서 데이터(mpc_members 등)와 섞이지 않는다.

export const MKT_COL = {
  members: 'mpc_mkt_members', // 마케팅 직원 (이름, 직함, 역할, 모델 등급, 지침)
  settings: 'mpc_mkt_settings', // 문서 'department': 부서 공통 지침(회의 규칙)
  research: 'mpc_mkt_research', // 시장조사 안건 (주제, 후보 키워드, 조사 번호, 데이터 분석가 보고서)
  trends: 'mpc_mkt_trends', // 구글 트렌드 한국 급상승 검색어. 문서 id = 한국 날짜, 하루 3번 스냅샷을 합친다
  work: 'mpc_mkt_work', // 팀 주간 업무. 문서 id = '{팀 id}_{주}' (예: newbiz_2026-W48), 단계별 결과는 steps.{단계}
};

export const SETTINGS_DOC = 'department';
