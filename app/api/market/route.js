// 연결선만 둔다. 시장 현황판 API 코드는 marketwatch/api/ 에 있다.
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export { overviewHandler as GET, actionHandler as POST } from '../../../marketwatch/api/handlers';
