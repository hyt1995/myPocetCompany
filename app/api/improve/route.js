// 연결선만 둔다. 매일 개선 루프 API 코드는 improve/api/ 에 있다.
export const dynamic = 'force-dynamic';
export const maxDuration = 60; // [지금 분석] 은 다시 돌려 보기 계산이 있어 몇 초 걸릴 수 있다
export { overviewHandler as GET, actionHandler as POST } from '../../../improve/api/handlers';
