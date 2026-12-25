// 시장 현황판 공개 입구 (노트북 프로그램용). Firebase·Next.js 를 가져오지 않는 순수 계산만.
// 지금 쓰는 곳: improve/agent (노트북 mpc-improve — 조사 설정 읽기, 디지스트에 수집기 상태·AI research_gaps). improve/core/laptop.mjs 연결선을 거쳐서만.
// 쓰기(조사 설정 새 버전)는 여기 없다 → 사이트의 marketwatch/index.js saveSettings 로만.

export { COLLECTIONS as MARKET_COLLECTIONS, COLLECTOR_ONLINE_MS, DEFAULT_SETTINGS, cleanSettings } from './protocol.mjs';

import { COLLECTOR_ONLINE_MS, DEFAULT_SETTINGS, cleanSettings } from './protocol.mjs';

// mpc_mw_settings/current 문서 → 사이트 getSettingsDoc 과 같은 모양
export function settingsOf(d) {
  if (!d) return { version: 0, settings: DEFAULT_SETTINGS, reason: '기본 설정', savedAt: null };
  const { settings } = cleanSettings(d.settings || {});
  return { ...d, settings: settings || DEFAULT_SETTINGS };
}

// mpc_mw_status/collector 문서 → 사이트 getCollectorStatus 와 같은 모양
export function collectorStatusOf(s, now = Date.now()) {
  if (!s) return { online: false };
  return {
    online: Boolean(s.lastSeenAt && now - s.lastSeenAt < COLLECTOR_ONLINE_MS),
    lastSeenAt: s.lastSeenAt || null,
    code: s.code || null, // 켤 때의 git 커밋 (2026-12-26~)
    lastRuns: s.lastRuns || {},
    newsBody: s.newsBody || null,
  };
}
