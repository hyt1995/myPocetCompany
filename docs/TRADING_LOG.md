# 투자운영사업부 개발 기록 (최신이 위)

## 2026-12-15 (2) — 계획 변경 (채팅, 코드 변경 없음)
- 사장님 결정: 개발 세션 하루 2번(06:00·19:00). 목표 월 순수익 150만 원. 다음 순서: 단계 B(분위기 금액 조절·손실 차단기) → C(day-trader-skill-kr 단타 방법) → A 3차(과적합 검사) → D(증권사 리포트·ECOS·브리핑 틀) → 단계 1.
- 12/15 매수 0번 원인(추정): 주식 분위기 점수가 45 미만 (코스피 −2.36%, 외국인 약 2.8조 순매도 → 수급 점수 0점). 노트북 기록은 못 봄.
- 사장님 할 일: 오늘 밤 /stocks [+ 직원 추가]로 대조군(분위기 기준 비움, 금액 100만) 만들어 켜기 — 코드 없이 내일 09:05부터 비교 자료가 쌓임.

## 2026-12-15 — feat/trading-improve-stock (어제 것 위에 이어서, 머지 대기)
- 기준: 어제 브랜치가 아직 main 에 머지 안 됨 → 그 위에서 이어서. 디지스트 주소는 아직 없음 → 단계 A 2차를 진행. 노트북 오류는 여기서 볼 수 없음.
- 한 일: 단계 A 2차 — **장중 하루 기록 + 다시 돌려 보기 + 놓친 기회**.
  - 노트북 `mpc-stock`: 5분 판단마다 `mpc_stk_days/{날짜}` 한 문서에 분위기·자료 나이·후보 순서·AI 지켜볼/피할·5분 가격(최대 60종목)·직원별 매수/매도/안 산 이유를 덮어씀.
    쓰기 +1번/5분(하루 ~75), 읽기는 켤 때·날 바뀔 때 1번. 후보 위 10개·AI 지켜볼 종목도 같은 토스 현재가 호출에 끼워 받음 (판단·실제 주문에는 영향 없음).
  - `stocktrade/replay.mjs`: 그 기록으로 규칙표를 바꿔 같은 엔진(decideTick·applyBuy·applySell)으로 다시 돌림, 실제와 산 종목 일치율, 놓친 기회(안 산 후보 중 목표 이익만큼 오른 것, 이유별).
  - `improve/`: 기록 5일 이상이면 사기·팔기 조건 한 칸(분위기·등락률 최소/최대·사기 끝 시각·하루 횟수·목표·손절·트레일링)을 좁히거나 넓혀 본 카드
    (2만 원 이상·좋아진 날 > 나빠진 날·거래 40% 이상 남음). 실제 거래 빼 보기 카드와 비교해 직원당 더 좋은 한 장. 화면·디지스트에 다시 돌려 보기·놓친 기회 표시.
    기록 5일이 모이면 `dev:exit-backtest` 개발 카드는 안 냄 (팔 조건을 직접 계산하니까). `/api/improve` maxDuration 60.
- 확인: 경계 검사 통과, `test:stocktrade` 23 (새 replay 6: 실제와 같은 결과 재현 포함) · `test:improve` 11 · `test:marketwatch` · `test:ops` · `worker npm test` 통과,
  esbuild 번들(/improve, /api/improve·cron·digest, /stocks, mpc-stock 노트북) 통과. 가짜 Firestore 로 6일 기록 → 분석 → 카드 → 디지스트 한 바퀴:
  다시 돌리기 실제 일치 100%, "등락률 최대 15%→20%" 카드(+35만 원, 6일 중 5일 좋아짐), 놓친 기회 6개 확인. 기록 문서 크기 종목 4개에 5.5KB.
- 사장님 할 일: 미리보기에서 /improve 확인 → 머지 → 첫 화면 [노트북 관리] [업데이트] (mpc-stock 재시작해야 장중 기록 시작) → 장 운영일 5일 뒤부터 다시 돌려 보기 카드.
  (선택) Vercel `DIGEST_TOKEN` + 예약 작업 설명에 디지스트 주소.
- 다음: 단계 A 3차 — 기간 나눠 검증(앞 절반으로 고르고 뒤 절반으로 확인), 두 칸 동시 바꾸기, 손실 원인 기준값을 기록으로 맞추기. 그 뒤 단계 1 (코인 ↔ 시장조사).
- 확인 못 한 위험: 실제 Firestore·토스로 못 돌려 봄. 하루 기록 문서가 60종목이면 ~40KB 로 판단마다 덮어씀 (한도 1MB 안, 무료 쓰기 한도 안).
  기록이 노트북이 켜져 있던 판단만 담아서 꺼진 시간은 다시 돌려 보기에서 빠짐. 실제 판단도 5분마다라 같은 조건이지만, 판단이 늦게 돈 날(토스 응답 지연)은 몇십 초 차이로 가격이 다를 수 있음.
  짧은 기간에 맞춘 숫자라 우연일 수 있음 (카드에 적어 둠, 3차에서 기간 나눠 검증).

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
