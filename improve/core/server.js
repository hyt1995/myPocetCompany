// 매일 개선 루프 모듈 ↔ 바깥 연결선 (서버용). 이 모듈은 공용 코드·다른 모듈을 이 파일로만 가져다 쓴다.
// (노트북 프로그램 improve/agent 는 core/laptop.mjs 로만)

export { guarded, httpError, readJson } from '../../lib/http';
export { requireDb } from '../../lib/firebase';

// 국내 주식 매매 (stocktrade/) — 공개 입구만: 승인된 전략 수정 = 새 규칙표 버전
export { saveRules } from '../../stocktrade/index.js';

// 시장 현황판 (marketwatch/) — 공개 입구만: 승인된 시장조사 수정 = 조사 설정 새 버전
export { getSettingsDoc, saveSettings, cleanSettings } from '../../marketwatch/index.js';
