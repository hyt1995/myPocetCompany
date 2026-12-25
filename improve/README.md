# improve/ — 매일 개선 루프 (투자운영사업부)

모의 거래를 매일 보고 **손실 원인을 나누고**, 고칠 점을 **제안 카드**로 올린다. 사장님이 [승인]해야 적용된다.
지금은 국내 주식(`stocktrade/`) 먼저. 코인(`worker/`)은 TRADING_PLAN 단계 1 뒤에 붙인다.
숫자는 전부 프로그램이 계산한다 (`analyze.mjs`·`daily.mjs`). AI 를 쓰지 않아 비용 0.

**2026-12-18~ (수정 지시서 #2): 계산은 노트북 프로그램 `improve/agent` (pm2 `mpc-improve`)**. 원자료 14일은 노트북 파일이라 DB 무료 한도를 아낀다.

```
노트북 mpc-stock  ── 장중 하루 기록·모의 체결(entryContext) → stocktrade/worker/data/review/{days,fills}/ (14일, stocktrade/review.mjs)
노트북 mpc-improve ── 장 운영일 15:40 (꺼져 있었으면 켤 때 따라잡기) · /improve [지금 분석] (mpc_imp_status/request 리스너)
  └ core/laptop.mjs → stocktrade/laptop.mjs: readReview(파일) · reviewMembers · replayRules·missedReport·replayFidelity · validateRules
  └ Firestore 읽기(적게): 주식 직원·장부, 조사 설정 1, 최근 카드, 프로그램 상태 3
  → daily.mjs planDaily (예전 사이트 runDaily 의 계산 그대로): 거래 펼치기 → 손실 원인 → 직원 요약 → 제안 → 카드 고르기(최대 3장)
  → mpc_imp_cards (카드), mpc_imp_runs/{날짜} (요약), mpc_imp_status/run (잠금), mpc_imp_digest/latest (디지스트), mpc_imp_status/agent (상태)
  05:50·18:40·카드 결정 뒤: 디지스트의 카드·프로그램 상태만 새로 (06:00·19:00 개발 세션이 본다)
  05:20 (매일, 코인은 휴장 없음): 코인 규칙표 과거 시험 `worker/src/backtest-cli.js` 를 자식 프로세스로 (업비트 공개 캔들, 키·주문·Firestore 없음).
  결과 파일이 20시간 안이면 건너뜀, 실패하면 6시간 동안 다시 안 함, 20분 넘으면 멈춤. 켤 때도 같은 판단. 상태(시각·성공·한 줄)는 `improve/agent/data/state.json` → 디지스트 0-3.
  매시간 :03 (+ 켤 때·05:20 과거 시험 뒤): 코인 모의 직원 `worker/src/coinpaper-cli.js` 를 자식 프로세스로 (과거 시험 '통과' 규칙표만, 시작 시각 뒤 업비트 봉으로 모의매매,
  주문·키·Firestore 없음, 통과 규칙표가 없으면 업비트에 안 묻고 끝, 5분 제한). 결과 `worker/data/coinpaper/summary.json` → 디지스트 0-4 (디지스트를 따로 다시 쓰지 않음).
  디지스트 맨 위 '노트북 코드': mpc-improve·mpc-stock·mpc-market 이 켤 때의 git 커밋 7자리 (.git 파일만 읽음, 상태 문서에 같이 씀 → 읽기·쓰기 추가 0). GitHub main 맨 위와 다르면 [업데이트] 가 안 들어간 것 (2026-12-26).
사이트 /improve [승인] → 전략: stocktrade saveRules(새 버전, by improve-card, 카드 만든 버전과 같을 때만)
                     → 시장조사: marketwatch saveSettings(새 버전)
                     → 개발: 디지스트에 올라가 다음 개발 세션이 만든다 → 머지 뒤 [완료 처리]
/api/improve/digest → 읽기 전용 요약 (토큰 없음, 마크다운 / &format=json). 저장된 문서 1개만 읽는다 = 열 때마다 Firestore 읽기 1번
```

## 파일
| 파일 | 내용 |
| --- | --- |
| `protocol.mjs` | 컬렉션, 기간·한도 숫자, 카드 종류·상태, 손실 원인 이름, 노트북 일정(15:40·05:50·18:40·코인 과거 시험 05:20) |
| `analyze.mjs` | 순수 계산: `roundTrip` `lossCauses` `summarize` `strategyProposals` `researchProposals` `devProposals` `planCards` |
| `daily.mjs` | 순수 계산: `planDaily` (하루 분석 한 번 = 요약 + 카드 + 만료) |
| `digest.mjs` | 순수: 디지스트 자료·마크다운, 비밀값 가리기, `/api/improve/digest` 응답(`serveDigest`) |
| `agent/` | 노트북 프로그램 `mpc-improve` (`src/index.js` 일정·요청, `src/store.js` Firestore, `src/plan.js` 일정 판단) |
| `core/laptop.mjs` | 노트북 연결선: `stocktrade/laptop.mjs`·`marketwatch/laptop.mjs` 공개 입구만 (Firebase 없음) |
| `server/run.js` | 화면 데이터, 카드 결정(`decideCard`), 노트북에 요청(`requestAgent`) |
| `server/digest.js` | 디지스트 문서 1개 읽기 |
| `api/handlers.js` | `/api/improve`, `/api/improve/digest` |
| `ui/` | `/improve` 화면 (카드: 버튼 위 → 문제 → 바꿀 내용 → 예상 효과) |
| `core/server.js` | 사이트 연결선: 공용 코드 + `stocktrade/index.js`·`marketwatch/index.js` 공개 입구만 |

## 노트북 설치 (처음 한 번)
```bash
cd ~/myPocetCompany/improve/agent
grep FIREBASE ../../stocktrade/worker/.env > .env && chmod 600 .env   # Firebase 두 값만 (다른 키는 필요 없음)
```
그다음 폰 첫 화면 [노트북 관리]에서 `mpc-improve` [켜기] (npm install → pm2 등록까지 해 준다). 터미널이면 `npm install && pm2 start npm --name mpc-improve -- start && pm2 save`.
`npm run once` = 지금 한 번 분석하고 끝.

## 카드 규칙
- **전략 수정**: 규칙표의 '사기 전에 거르는' 칸 하나 (분위기 최소, 등락률 최소·최대, 자료 나이, 사기 끝 시각, AI 지켜볼 종목만).
  지난 14일 기록에 "그 조건이었다면 안 샀을 거래"를 빼 본 숫자. 직원당 거래 20번 이상, 빠질 거래 3번 이상·합쳐서 손실·평균보다 낮은 승률,
  남는 거래 40% 이상일 때만. 가장 많이 아끼는 한 칸만, 직원당 열린 카드 1장. 새 규칙표는 주식 규칙표 검사를 통과해야 카드가 된다.
  **다시 돌려 보기 (2026-12-15~)**: 장중 기록이 5일 이상이면 규칙표 한 칸(분위기 최소·등락률 최소/최대·사기 끝 시각·하루 횟수·목표 이익·손절·트레일링)을
  좁히거나 넓혀서 같은 엔진으로 다시 돌린다 (`replayProposals`, 함수는 run.js 가 stocktrade 공개 입구에서 넘겨 줌). 2만 원 이상 좋아지고, 좋아진 날 > 나빠진 날(2일 이상),
  거래가 40% 이상 남을 때만. 실제 거래 빼 보기 제안과 비교해 더 많이 좋아지는 한 장만. 카드에 "실제 모의매매와 산 종목 몇 % 일치" 를 같이 적는다.
  기록 5일 전에는 팔 조건을 못 계산한다 → 개발 카드 `dev:exit-backtest` (5일 지나면 안 냄).
- **판정 성적표** (12/24 저녁, 디지스트 0-A): 직원별 지난 14일 비용 뺀 거래당 평균(%·원)·기간 앞·뒤 절반·손익분기 승률·수수료·세금 합·판정 진행(거래 20번 또는 첫 거래 뒤 2주, `scoreboard`). **뉴스 지연별 성적** (0-B): 뉴스 속보 거래를 첫 보도 후 0~5/5~10/10~20/20분+ 로 나눔 (`newsDelayBoard`). 하루 분석 기록(`mpc_imp_runs`)에 같이 저장.
- **놓친 기회**: 살펴보고 안 산 종목 중 그날 목표 이익만큼 오른 것, 안 산 이유별 (`missedReport`). 화면·디지스트에 보여 준다 (카드는 다시 돌려 보기가 만든다).
- **시장조사 수정**: 뉴스를 안 찾아본 후보(순위 > `stock.moverNews`)를 산 거래가 3번 이상·손실·승률이 더 낮으면 `moverNews` 를 늘린다.
- **개발 필요**: 사자마자 손절 반복(`dev:intraday-entry`), 오래된 자료 반복(`dev:faster-stock-collect`), 팔 조건 손실이 대부분(`dev:exit-backtest`),
  현재가·전일 종가 못 받음(`dev:quote-gaps`, 장부의 `dayStats`).
- 하루 최대 3장 (전략 → 개발 → 시장조사 순), 열린 카드가 6장 넘게 쌓이면 덜 낸다. 3일 지나면 만료. 거절한 같은 제안은 7일 쉰다.
- 실제 주문에는 영향이 없다 (주식 직원은 모의매매만).

## 손실 원인
분위기 약할 때 매수(50 미만) · 오래된 자료(60분 초과) · 추격(등락률이 규칙 범위 위쪽 1/3) · AI 분석 없이 · 사자마자 손절(30분 안) · 손절 · 시간 정리 손실 · 최고가 대비 하락 손실 · 비용 수준(−0.6% 안).
같은 원인 3번 이상 + 손실의 30% 이상이면 '반복'.

## 설정
- 인증 토큰 없음 (디지스트는 저장된 요약만 보여 줌, 키·계좌 정보 없음). Vercel 크론 없음 (12/18 에 `/api/improve/cron` 없앰).
- 노트북 `improve/agent/.env`: `FIREBASE_API_KEY`, `FIREBASE_APPID` (선택 `REVIEW_DIR`).

테스트: `npm run test:improve`
