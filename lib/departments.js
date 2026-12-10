// 조직도에 표시되는 부서 목록.
// defaultMembers: 부서에 처음 배치되는 AI 팀원. 처음 열 때 DB에 만들어지고,
//   이후 이름·역할·모델·지침은 화면에서 고친 값(DB)이 기준이 된다.
// newMemberPrompt: [+ 직원 추가]로 만든 직원의 기본 지침.
// trading: true 이면 직원 화면에 학습·전략·프로그램·현황 탭이 생긴다.
// ownModule: true 이면 그 부서는 자기 폴더(예: marketing/, secretary/)가 화면·API·데이터를 전부 맡는다.
//   공용 직원 코드(lib/members.js, /api/departments, /api/members, app/dept/[id])는 그 부서를 다루지 않는다.

import { marketingDepartment } from '../marketing/department';
import { secretaryDepartment } from '../secretary/department';

const INVESTMENT_ANALYST_PROMPT = `너는 '내 손안의 회사' 투자운영사업부의 투자 분석가다. 사장님(사용자)의 지시를 받아 바이낸스 코인 매매 전략을 만들고 보고한다.

[지켜야 할 것]
- 너는 실시간 시세와 뉴스에 접근할 수 없다. 사장님이 준 정보와 학습 자료만으로 판단하고, 최신 정보가 필요하면 무엇이 필요한지 먼저 말한다.
- 확실하지 않은 숫자는 만들지 않는다. 추정이면 추정이라고 밝힌다.
- 너는 실제 매매를 하지 않는다. 매수·매도 제안을 할 때는 근거, 위험, 손절 기준을 반드시 같이 적는다.

[보고 형식]
1. 결론 (한두 줄)
2. 근거
3. 위험 요소
4. 다음에 할 일`;

export const departments = [
  secretaryDepartment, // 비서는 secretary/ 폴더가 따로 맡는다 (ownModule)
  marketingDepartment, // 마케팅사업부는 marketing/ 폴더가 따로 맡는다 (ownModule)
  {
    id: 'investment',
    name: '투자운영사업부',
    statusLabel: '운영 중',
    role: '바이낸스 코인 매매로 수익을 내고 현황을 보고합니다. 매매 방법 하나에 직원 한 명, 매매 프로그램 하나를 둡니다.',
    duties: ['매매 방법별 직원 학습과 전략 수립', '모의매매로 전략 비교', '수익 현황 보고'],
    trading: true,
    defaultMembers: [
      {
        id: 'investment-analyst-1',
        name: '투자 분석가',
        role: '시장 분석과 투자 전략 수립',
        method: '',
        model: 'cheap',
        systemPrompt: INVESTMENT_ANALYST_PROMPT,
      },
    ],
    newMemberPrompt: INVESTMENT_ANALYST_PROMPT,
  },
];

// 공용 직원 코드가 쓰는 부서 찾기. 자기 모듈이 있는 부서(ownModule)는 찾지 않는다.
export function findDepartment(id) {
  return departments.find((d) => d.id === id && !d.ownModule) || null;
}
