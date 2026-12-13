// 국내 주식 매매 모듈 ↔ 공용 코드 연결선 (서버용). 이 모듈은 공용 코드를 이 파일로만 가져다 쓴다.
export { guarded, httpError, readJson } from '../../lib/http';
export { requireDb } from '../../lib/firebase';
