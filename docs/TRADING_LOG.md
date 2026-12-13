# 투자운영사업부 개발 기록 (최신이 위)

## 2026-12-13 (2) — feat/stocktrade (머지 대기)
- 사장님 결정: 주식부터. 토스증권으로 5일 동안 시장조사 기반 모의 주식매매, 중간에 언제든 실제 주문 가능.
- 한 일: `stocktrade/` 모듈 — 노트북 `mpc-stock`(5분마다 직원별 모의매매, 토스 현재가·일봉 전일 종가, 수수료·매도세·호가),
  기본 직원 3명(테마 대장주 단타 · AI 관심종목 스윙 · 강세장 초기 진입), `/stocks` 화면(수익률·보유·거래·규칙표 새 버전·직원 추가),
  실제 주문(확인창 → COMMAND_SIGNING_SECRET 서명 → 노트북 서명·5분 만료·TOSS_LIVE_ENABLED·1번 한도 확인 → 토스 POST /api/v1/orders), 계좌 조회·주문 취소.
- 사장님 할 일: 머지 → 노트북 stocktrade/worker 설치(README) → `npm run check` → pm2 `mpc-stock`. 실제 주문은 .env 에서 켜야 함.
- 다음: 단계 A (주식 매일 개선 루프).
- 확인 못 한 위험: 토스 주문·계좌 API 를 실제로 못 불러 봄 (요청 모양은 공식 문서 기준 테스트). `/api/v1/prices` 에 전일 종가 칸이 없으면 일봉으로 구함.
  `GET /api/v1/orders?status=OPEN` 의 파라미터 이름은 추정 (실패해도 화면 표시만 빠짐). 공휴일은 토스 장 운영 정보로 판단.

## 2026-12-13 — feat/marketwatch (머지 대기)
- 한 일: 시장 현황판 모듈 `marketwatch/` — 노트북 수집기 `mpc-market`(코인·토스 주식·DART·KRX·네이버 뉴스+본문),
  `/market` 화면, AI 분석(퍼플렉시티 Search + Sonnet, 하루 3번 크론 + 버튼, 게시판 게시), 조사 설정 버전 관리.
  day-trader-skill-kr(MIT, 커밋 279c1cb) 의 krcommon(toss·dart·krx·krxdata) 을 vendor 로 복사.
- 사장님 할 일: 미리보기 확인 → 머지 → 노트북 설치(marketwatch/README.md) → 키 넣기 (토스·DART·KRX 는 노트북 .env, 퍼플렉시티는 Vercel).
- 다음: TRADING_PLAN 단계 1 (코인 매매 직원 ↔ 시장조사 연결).
- 확인 못 한 위험: 실제 토스·DART·KRX·퍼플렉시티 응답으로는 아직 못 돌려 봄 (이 작업 공간은 외부 API 불가). 네이버 API HUB 뉴스 주소(`/search/v1/news`)는 추정 — 실패하면 무료 프록시로 대신함.
