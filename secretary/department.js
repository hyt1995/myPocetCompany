// 조직도(첫 화면)에 보이는 비서 정보.
// 공용 코드(lib/departments.js)가 비서 모듈에서 가져가는 것은 이 파일 하나뿐이다.
//
// ownModule: true → 공용 직원 코드(lib/members.js, /api/departments, /api/members, app/dept/[id])는 비서를 다루지 않는다.
//   비서의 화면·API·데이터는 전부 secretary/ 폴더가 맡는다.

export const secretaryDepartment = {
  id: 'secretary',
  name: '비서',
  statusLabel: '운영 중',
  role: '사장님 명령을 부서에 전달하고 결과를 정리해 보고합니다. 일정도 관리합니다. 최종 실행은 사장님이 합니다.',
  duties: [
    '사장님 명령을 맞는 부서 직원에게 전달하고 답을 받아 오기',
    '명령·결과표 정리 (비서 화면 + 회사 게시판)',
    '일정 추가·수정·삭제, 오늘·이번 주 일정 보기',
    '(예정) AI 비용·크레딧, 매출·비용·순수익 보고',
  ],
  trading: false,
  ownModule: true,
  // 조직도 표시용. 지침·모델은 비서 화면(지침 탭)에서 고친다 (mpc_sec_settings).
  defaultMembers: [{ id: 'secretary-1', name: '비서', role: '명령 전달·결과 정리·일정 관리' }],
  newMemberPrompt: '',
};
