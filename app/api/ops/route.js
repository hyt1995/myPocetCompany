// 연결선만 둔다. 노트북 관리 API 코드는 ops/api/ 에 있다.
export const dynamic = 'force-dynamic';
export { overviewHandler as GET, createHandler as POST } from '../../../ops/api/handlers';
