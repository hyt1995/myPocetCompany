# 투자운영사업부 개발 기록 (최신이 위)

## 2026-12-13 — feat/marketwatch (머지 대기)
- 한 일: 시장 현황판 모듈 `marketwatch/` — 노트북 수집기 `mpc-market`(코인·토스 주식·DART·KRX·네이버 뉴스+본문),
  `/market` 화면, AI 분석(퍼플렉시티 Search + Sonnet, 하루 3번 크론 + 버튼, 게시판 게시), 조사 설정 버전 관리.
  day-trader-skill-kr(MIT, 커밋 279c1cb) 의 krcommon(toss·dart·krx·krxdata) 을 vendor 로 복사.
- 사장님 할 일: 미리보기 확인 → 머지 → 노트북 설치(marketwatch/README.md) → 키 넣기 (토스·DART·KRX 는 노트북 .env, 퍼플렉시티는 Vercel).
- 다음: TRADING_PLAN 단계 1 (코인 매매 직원 ↔ 시장조사 연결).
- 확인 못 한 위험: 실제 토스·DART·KRX·퍼플렉시티 응답으로는 아직 못 돌려 봄 (이 작업 공간은 외부 API 불가). 네이버 API HUB 뉴스 주소(`/search/v1/news`)는 추정 — 실패하면 무료 프록시로 대신함.
