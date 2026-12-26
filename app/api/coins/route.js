// 연결선만 둔다. 업비트 코인 매매 API 코드는 cointrade/api/ 에 있다.
export const dynamic = 'force-dynamic';
export const maxDuration = 120; // '왜 올랐나' 웹 검색
export { overviewHandler as GET, actionHandler as POST } from '../../../cointrade/api/handlers';
