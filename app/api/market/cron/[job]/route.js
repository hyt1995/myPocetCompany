// 연결선만 둔다. 시장 현황판 크론 코드는 marketwatch/api/cron.js 에 있다. (vercel.json 의 crons 가 부른다)
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export { cronHandler as GET } from '../../../../../marketwatch/api/cron';
