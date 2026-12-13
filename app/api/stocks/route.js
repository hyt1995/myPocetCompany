// 연결선만 둔다. 국내 주식 매매 API 코드는 stocktrade/api/ 에 있다.
export const dynamic = 'force-dynamic';
export { overviewHandler as GET, actionHandler as POST } from '../../../stocktrade/api/handlers';
