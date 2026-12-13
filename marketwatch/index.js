// 시장 현황판 공개 입구 (서버). 다른 모듈은 이 파일로만 조사 설정·최신 자료를 읽고, 설정을 바꾼다.
// 지금 쓰는 곳: improve/ (매일 개선 루프 — 시장조사 수정 제안 카드 승인 → 조사 설정 새 버전, 디지스트에 수집기 상태·AI research_gaps)

export { getLatest, getSettingsDoc, saveSettings, getCollectorStatus } from './server/data';
export { CAPABILITIES, cleanSettings, diffSettings } from './protocol.mjs';
export { MARKET_PATH } from './client';
