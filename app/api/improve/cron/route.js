// 연결선만 둔다. 매일 개선 분석 크론 (vercel.json 의 crons 가 부른다). 코드는 improve/api/handlers.js
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export { cronHandler as GET } from '../../../../improve/api/handlers';
