# 투자운영사업부 개발 기록 (최신이 위)

## 2026-12-14 — feat/trading-improve-stock (머지 대기, main 위에서 새로)
- 기준: feat/stocktrade 가 main 에 머지돼 있어 최신 main 에서 새 브랜치. 디지스트 주소는 아직 없음 → 단계 A 를 그대로 진행.
  노트북 오류 보고는 이 작업 공간에서 볼 수 없음 (Firestore 접근 없음).
- 한 일: 단계 A 1차 — 새 모듈 `improve/` (`/improve`, `mpc_imp_`).
  - 매일 05:30 크론(`/api/improve/cron`, 하루 1번 잠금, AI 안 씀) + [지금 분석] 버튼: 지난 14일 모의 매도 체결로 손실 원인 분류
    (분위기 약함·오래된 자료·추격·AI 분석 없음·사자마자 손절·손절·시간 정리·최고가 대비·비용 수준), 직원별 7일 성과·반복 원인.
  - 제안 카드 3종, 하루 최대 3장, 버튼 위·문제→바꿀 내용→예상 효과 아래. 전략 카드는 "그 조건이었다면 안 샀을 거래"를 지난 기록에서 빼 본 숫자
    (직원당 20번 이상 거래, 규칙표 검사 통과, 카드 만든 버전일 때만 적용). 시장조사 카드 = `stock.moverNews` 늘리기. 개발 카드 4종.
  - 읽기 전용 디지스트 `/api/improve/digest?token=DIGEST_TOKEN` (마크다운 / `&format=json`): 승인된 개발 카드, 직원 성과·반복 원인,
    하루 못 산 이유, 카드 상태, mpc-stock·mpc-market 상태·오류, AI research_gaps.
  - `stocktrade/`: 매수 context 에 `changePct`·`inWatch`·`candRank`·`source`, 장부에 `dayStats`(하루 못 산 이유 횟수), 공개 입구 `stocktrade/index.js`,
    `saveRules` 에 `by`·`expectVersion`. `/stocks` 에 개선 제안 링크. `marketwatch/index.js` 공개 입구 + `getCollectorStatus`.
  - 경계 검사에 improve 모듈·새 입구 추가. 투자운영사업부 화면에 /improve 링크.
- 확인: 경계 검사 통과, `test:improve` 9 · `test:stocktrade` 17 · `test:marketwatch` · `test:ops` · `worker npm test` 통과,
  esbuild 번들(/improve, /api/improve·digest·cron, /stocks, mpc-stock 노트북 프로그램) 통과, 가짜 Firestore 로 분석→카드→승인→디지스트 한 바퀴 확인.
- 사장님 할 일: 미리보기에서 /improve 확인 → 머지 → 첫 화면 [노트북 관리] [업데이트] (mpc-stock 재시작, 새 context 기록 시작)
  → (선택) Vercel 에 `DIGEST_TOKEN`(16자 이상) 넣고 예약 작업 설명에 디지스트 주소 추가.
- 다음: 단계 A 2차 — 첫 주 실제 거래로 기준값 맞추기, 놓친 기회 분석, (선택) AI 카드 설명. 그 뒤 단계 1 (코인 ↔ 시장조사).
- 확인 못 한 위험: 실제 Firestore 로 못 돌려 봄 (`mpc_stk_trades` 의 `at >=` + `orderBy at` 쿼리는 한 칸이라 색인 필요 없음으로 판단).
  오늘(12/14) 이전 체결은 없거나 새 칸이 없어 첫 주는 카드가 거의 안 나옴 (직원당 20번 거래 기준 — 테마 단타는 하루 최대 3번이라 7일쯤 걸림).
  Vercel Hobby 크론은 그 시간대 안에서 늦게 돌 수 있음 (05:00~05:59).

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
