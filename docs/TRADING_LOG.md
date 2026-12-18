# 투자운영사업부 개발 기록 (최신이 위)

## 2026-12-18 (낮) — feat/improve-laptop (최신 main 26a0e35 에서) · 수정 지시서 #2 (경영감독)
- 한 일:
  - A. 원자료를 노트북 파일로: mpc-stock 이 장중 하루 기록 `stocktrade/worker/data/review/days/{날짜}.json`(판단마다, 임시 파일→이름 바꾸기),
    모의 체결 사본(entryContext 포함) `fills/{날짜}.jsonl` 에 씀. `mpc_stk_days` Firestore 쓰기 멈춤. 다시 켜면 파일에서 이어 씀. 14일 지난 파일 자동 삭제.
    처음 한 번 예전 Firestore 기록(14일)을 파일로 옮김. `mpc_stk_trades`·장부·보유는 그대로. (`stocktrade/review.mjs`)
  - B. 개선 계산을 노트북 새 프로그램 `improve/agent` (pm2 `mpc-improve`)로: 장 운영일 15:40 (꺼져 있었으면 켤 때 따라잡기), [지금 분석]은 `mpc_imp_status/request` 리스너.
    계산은 예전 runDaily 를 순수 함수 `improve/daily.mjs` 로 옮긴 것 + analyze.mjs·replay.mjs 그대로. 결과: 카드·하루 요약·디지스트 문서 `mpc_imp_digest/latest`.
    05:50·18:40·카드 결정 뒤 디지스트만 새로. Vercel 05:30 크론·`/api/improve/cron` 없앰.
    경계: `improve/core/laptop.mjs` 연결선 → 새 공개 입구 `stocktrade/laptop.mjs`·`marketwatch/laptop.mjs` (Firebase 없음). ops `KNOWN_APPS`+`APP_DEPS`(그 파일들이 바뀌면 mpc-improve 재시작).
  - C. `/api/improve/digest` 토큰 없이, 저장된 문서 1개만 읽음. 맨 위 "요약 만든 시각". 비밀값 가리기. TRADING_PLAN 세션 작업 방법 7번에 주소.
  - D. `DIGEST_TOKEN` 없앰 (코드·화면·CLAUDE.md·README·PLAN). 노트북 명령 서명 안내를 `COMMAND_SIGNING_SECRET` 하나로 (코드는 원래 대신 씀). CLAUDE.md 인증 규칙 추가.
- 확인: 경계 검사 통과 · test:improve 16 (디지스트 3번 열면 읽기 3번, 일정·따라잡기, planDaily, 파일→분석 통합) · test:stocktrade 32 (다시 켜면 이어 쓰기, 14일 삭제, 처음 옮기기, Firestore 하루 기록 안 씀) · test:ops 9 · test:marketwatch · esbuild 번들(사이트 route·화면, mpc-stock, mpc-improve, mpc-ops).
- DB 사용량 (지금 규모 추정: 직원 4명, 14일 체결 ~30건, 카드 ~10장, 디지스트 하루 4번 열람):
  쓰기 하루 ~81 → ~16 (하루 기록 75번·문서 최대 40KB 가 0). 읽기 하루 ~120 → ~85. 디지스트 열람 1번 = 읽기 (4 + 카드 수, 최대 ~104) → 1.
  하루 분석의 14일 체결·하루 기록 읽기(거래가 늘면 수백~1000)는 0 (파일). 실제 숫자는 노트북 로그 `Firestore 읽기 N 쓰기 N` 과 `/improve` 상태에 찍힘.
- 사장님 할 일: 미리보기 확인 → "머지해" → [노트북 관리 → 업데이트] (mpc-stock·mpc-ops 재시작) → 노트북 터미널에서 한 번
  `cd ~/myPocetCompany/improve/agent && grep FIREBASE ../../stocktrade/worker/.env > .env && chmod 600 .env` → [노트북 관리] mpc-improve [켜기].
  Vercel `DIGEST_TOKEN` 넣었었다면 지우기. `OPS_SIGNING_SECRET` 은 지우려면 Vercel·`ops/agent/.env` 양쪽 같이 (한쪽만 지우면 노트북 관리 버튼 서명 불일치).
- 확인 못 한 위험: 실제 Firestore·노트북에서 못 돌려 봄 (가짜·파일 테스트만). 처음 옮기기는 `mpc_stk_trades` 14일 쿼리 1번(체결 수만큼 읽기).
  디지스트는 주소를 아는 누구나 볼 수 있음 (모의 성적·프로그램 오류만). mpc-improve 가 꺼져 있으면 카드·디지스트가 멈춤 (/improve 에 마지막 분석·디지스트 시각 표시).
  `docs/MANUAL.md` 는 main 에 없어서 못 고침 (있는 브랜치에서 6-1 프로그램 표·7장 키 표에 mpc-improve·DIGEST_TOKEN 삭제 반영 필요).

## 2026-12-17 (2) — feat/trading-news-speed (19:00 예약 세션, 12/18 사장님 "머지해" → main 머지됨)
- 기준: 맨 위 기록(12/17 경영감독 검토)이 main 에 머지돼 있어 최신 main 에서 새 브랜치. 예약 설명은 12/15 순서(단계 B→…)였지만
  TRADING_PLAN 의 "12/17 사장님 결정"이 그보다 먼저라 그 1번 **자료 속도**를 했다 (단계 B 나머지는 보류 그대로).
- 디지스트 주소가 예약 설명·문서에 없어 오늘 결과(매수·안 산 이유·오류)는 못 봤다. 노트북·Firestore 도 이 작업 공간에서 볼 수 없음.
- 한 일 (`marketwatch/` 안, AI 안 씀, 매매 규칙표·실전 기본값 안 바꿈):
  - **장중 빠른 갱신**: 조사 설정 새 칸 `stock.intradayEveryMin` (기본 10, 0 = 끔, 5~60). 09:20~15:20 매시 10분 전체 갱신 사이사이에
    `kr_snapshot.py --fast`(토스 지수·수급·순위·유의사항만, 공시·KRX 는 마지막 전체 갱신 것) + 후보 종목 뉴스. 순위를 못 받으면 이전 자료를 덮어쓰지 않음,
    휴장일이면 아무것도 안 함. 문서에 `mode`·`fullAt`, 기록(snapshots)에 `mode`. 매매 직원은 같은 문서를 리스너로 받으니 코드 변경 없이 10분 자료를 씀.
  - 후보마다 `firstSeenAt` (오늘 장중 처음 후보가 된 시각) — 단계 E·stocklab Q2 비교 재료. 화면 후보 줄에 "처음 후보 HH:MM".
  - **뉴스 하루 장부** (`collector/src/newsbook.js`): 같은 후보 30분 안 재검색 안 함(새 후보는 바로), 설정 검색어는 전체 갱신 때만,
    본문은 기사마다 한 번만, 기사마다 `seenAt`. → 10분 갱신으로 늘어나는 검색·본문 요청을 막음 (무료 프록시는 한 번에 12검색 제한 그대로).
  - **본문 읽기 개선**: 네이버 뉴스 주소 실패 시 언론사 원문 주소로 한 번 더, 글자 인코딩 확인(EUC-KR 언론사가 깨지던 문제), 본문 영역 찾기를
    안쪽 div 까지 짝 맞춰 읽기 + 언론사 CMS 영역 추가(itemprop=articleBody, 엔디소프트 article-view-content-div, article_body 등), 머리·꼬리·사진 설명 뺌.
  - **언론사별 기록**: 본문 성공·실패(이유: http 403·시간 초과·본문 못 찾음)를 하루 단위로 → `mpc_mw_status/collector.newsBody`,
    `/market` 수집기 칸 "뉴스 본문 읽기 오늘 x/y", 개선 루프 디지스트 4번(수집기)에 실패 많은 언론사.
  - AI 분석 재료의 기사 본문은 16건까지(후보 뉴스 먼저) — 본문 읽은 기사가 늘어도 Sonnet 입력·비용이 예전과 비슷하게.
  - 수집기 버전 1.1.0. `/market` 조사 설정에 "장중 빠른 갱신 (분, 0=끔)" 칸.
- 확인: 경계 검사 통과, `test:marketwatch` 15 (새 7: 시간표·설정·처음 후보 시각·본문 영역·EUC-KR·언론사 기록·뉴스 장부·AI 본문 16건) + 파이썬 2 (`--fast` 가 공시·KRX 안 부름),
  improve 11 · stocktrade 26 · ops 9 · board 4 · secretary 16 · marketing 30 · research 13 통과. 파이썬 3.8 문법 확인. esbuild 번들(/market 화면, 수집기, 디지스트) 통과.
  로컬 가짜 서버로 본문 읽기(EUC-KR 성공, 403 → 원문 주소 → 본문 못 찾음) 확인.
- 사장님 할 일: 미리보기 `/market` 확인 → "머지해" → 장 마감 뒤 [노트북 관리 → 업데이트] (mpc-market 재시작해야 10분 갱신 시작).
  (선택) Vercel `DIGEST_TOKEN` + 예약 작업 설명에 디지스트 주소 — 있으면 저녁 세션이 그날 결과부터 본다.
- 다음: 머지 뒤 첫 장 운영일 본문 성공률·실패 언론사 확인 → 많이 실패하는 곳만 손보기 → 12/17 순서 2번 stocklab Q2 (뉴스 첫 보도 → +5% 걸린 시간).
- 바뀌는 것(전후 비교용): 매매 직원이 보는 분위기·후보가 최대 1시간 → 최대 10분 묵은 자료가 됨. 분위기 점수가 장중에 더 자주 바뀌어
  기준(45·50·55) 근처에서 사고/안 사고가 예전보다 자주 갈릴 수 있음. 12/18부터 성적 비교 때 이 날짜를 경계로 본다.
- 확인 못 한 위험: 실제 토스·네이버·언론사·Firestore 로 못 돌려 봄 (이 작업 공간은 외부 접속 막힘). 토스 호출이 10분마다 약 20번 늘어남
  (krcommon 이 초당 한도 안에서 쉬어 가며 부름, mpc-stock 의 1분 확인과 같은 키라 한도 오류가 나면 디지스트 수집기 오류에 보일 것).
  `firstSeenAt` 은 수집기 메모리라 낮에 다시 켜면 그 시각부터 셈. 실패가 언론사 차단(403)이면 고칠 수 없음(우회하지 않음) — 기록만.

## 2026-12-17 — 경영감독 검토 + main 정리 (채팅)
- main 에 머지: ① `feat/market-brief-fix`(`cbf84ba`) AI 분석 앞쪽 생각 끄기·출력 16000·함수 300초
  ② `feat/stock-bugfix-3` 단계 B 에서 버그 수정 3개만 — 보유 종목 1분마다 팔기 확인(`decideExits`, 매분 40초), 오늘 장중(09:00 이후) 자료 없으면 안 삼(`isIntradayToday`), 그날 손해 보고 판 종목 재매수 금지(장부 `risk.stopped`, 규칙표 칸 없이 항상)
  ③ `feat/improve-loop` 단계 A 1·2차(`improve/`, `mpc_stk_days`, `replay.mjs`) + 12/15·12/16 계획·기록. 단계 B 전략 변경(`7e45b80`)은 빼고 cherry-pick, 위 ② 와 충돌 정리.
- 보류: 수급 1조=10점, `moodSteps`, 손실 차단기, 새 기본 전략 → `feat/trading-improve-stock` 에 참고용으로 남김.
- 확인: 경계 검사 통과, test:stocktrade 26 · improve 11 · marketwatch 8 · board 4 · ops 9 · secretary 16 · marketing 30 · research 13 통과. Vercel 미리보기 성공.
- 사장님 할 일: 장 마감 뒤 [노트북 관리 → 업데이트] (mpc-stock: 1분 확인·하루 기록). Vercel 에 `DIGEST_TOKEN`(16자 이상) 넣고 예약 개발 세션 설명에 디지스트 주소 추가. `/improve` 에서 카드 확인.
- 다음: TRADING_PLAN "2026-12-17 사장님 결정" 순서 — 뉴스 후보 10분 갱신 → stocklab Q2 확인 → 단계 E.
- 위험: 1분 확인은 토스 시세 호출이 늘어난다(보유 종목 있을 때만, 1분 1번). 토스 응답은 아직 실제로 확인 못 함.

## 2026-12-16 — 실패 분석 (채팅, 코드 변경 없음)
- 시장: 코스피 장중 −2.95% → +0.59% 마감, 코스닥 −1.08%, 외국인 9거래일 순매도. 주식 분위기 32 → 원래 직원 3명 매수 0 (분위기 기준). 대조군(분위기 무시, 1번 100만) 3번 매매 −33,982원 (−0.34%).
- 대조군 거래: 플리토 09:10 매수(+12.4% 상태) → 09:15 손절 −4.20% / 웹케시 09:15 매수(+14.9%) → 09:25 목표 +4.08% / 플리토 09:20 다시 매수 → 12:35 손절 −3.30%.
- 원인: ① 손절 종목 당일 재매수 ② 5분 간격이라 손절 −2.5% 가 실제 −4.2%·−3.3% ③ 장 시작 10분 안 급등주(+12~15%) 추격. 실제 손익비 약 1:1 (설정은 4:2.5).
- 12/15 정정: 강세장 초기 진입이 09:05 에 2종목 매수(장 전 자료 기준) → 1승 1패 −7,591원. 앞 기록의 '세 직원 모두 매수 0' 은 틀림.
- 인프라: 06:00 개발 세션 이틀째 커밋 없음. AI 분석은 16:20 크론분(17:09)만 성공 — 앞쪽 생각 끄기 수정(feat/market-brief-fix cbf84ba)은 아직 머지 대기. 뉴스 본문 44건 중 4건만 읽음.
- 단계 B 에 추가: 손절 종목 당일 재매수 금지, 보유 종목 1분 확인, 09:05 장 전 자료로 매수 안 함.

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
