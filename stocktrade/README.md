# stocktrade/ — 국내 주식 매매 (투자운영사업부)

시장조사팀(시장 현황판 `marketwatch/`)의 결과로 직원(전략)들이 **모의매매**하고, 사장님은 이 화면에서 **실제 주문**을 낸다.
직원 1명 = 전략(규칙표) 1개. 실제 돈은 사장님 버튼 + 서명된 명령으로만 움직인다.

```
시장 현황판 mpc_mw_latest/stock·brief ──(리스너)──┐
                                                  ▼
노트북 mpc-stock (stocktrade/worker) ── 5분마다 직원별 판단 (engine.mjs) ── 토스 현재가 ── 모의 장부 (mpc_stk_ledger·positions·trades)
        ▲  서명 확인·5분 만료·TOSS_LIVE_ENABLED·금액 한도
        └── mpc_stk_commands ← /stocks 화면 [실제 주문] (확인창 → COMMAND_SIGNING_SECRET 서명)
```

## 파일
| 파일 | 내용 |
| --- | --- |
| `protocol.mjs` | 컬렉션, 규칙표 칸 정의·엄격 검사(`validateRules`)·사람 말 설명(`describeRules`), 기본 직원 3명, 호가 단위·수수료(0.015%)·매도세(0.20%), 실제 주문 검사 |
| `engine.mjs` | 종목 고르기(현황판 후보 / AI 지켜볼 종목 / 고정), 거르기, 살지·팔지 판단, 모의 체결 (순수 함수) |
| `review.mjs` | 개선 루프 원자료 노트북 파일 (하루 기록·모의 체결, 14일, 처음 옮기기, 직원 요약) |
| `laptop.mjs` | 노트북 프로그램용 공개 입구 (Firebase 없음) — improve/agent 가 `improve/core/laptop.mjs` 로 가져감 |
| `replay.mjs` | 장중 하루 기록(`recordTick`) → 규칙표를 바꿔 다시 돌려 보기(`replayRules`, 같은 엔진), 실제와 맞는 정도(`replayFidelity`), 놓친 기회(`missedReport`) (순수 함수) |
| `signing.mjs` | 실제 주문 명령 HMAC 서명 (`COMMAND_SIGNING_SECRET`) |
| `server/data.js` | 화면 데이터, 직원 추가·규칙표 저장(새 버전)·켜기/끄기, 노트북 명령 만들기 |
| `api/handlers.js` | `/api/stocks` |
| `ui/` | `/stocks` 화면 |
| `worker/` | 노트북 프로그램 `mpc-stock`. `src/toss.js` = day-trader-skill-kr(MIT) toss.py 를 Node 로 옮긴 것 + 주문·계좌 |
| `index.js` | 공개 입구 (서버). 개선 루프 `improve/` 가 모의 거래·직원을 읽고, 승인된 카드로 규칙표 새 버전을 저장 (`saveRules(..., { by, expectVersion })`) |
| `test/` | `npm run test:stocktrade` |

## 항상 지키는 것 (규칙표와 상관없이, 2026-12-17)
- 보유 종목의 팔기(목표·손절·트레일링·시각)는 5분 판단 사이에도 **1분마다** 확인 (`decideExits`, 매분 40초). 보유가 없으면 토스를 부르지 않고, 팔 때만 Firestore 에 쓴다.
- 오늘 장중(09:00 이후) 시장 현황판 자료가 없으면 새로 사지 않는다 (`isIntradayToday`) — 장 전 08:30·어제 자료로 사던 문제.
- 그날 손해 보고 판 종목은 그날 다시 사지 않는다 (장부 `risk.stopped`, 날이 바뀌면 새로).

## 개선 루프 재료 (improve/ 가 읽는다)
- 모의 매수 체결 `context` (= 매도 체결 `entryContext`): `stockMood`, `stockAgeMin`, `briefId`, `why`, `changePct`, `inWatch`, `candRank`(현황판 후보 순위), `source`.
- 장부 `dayStats`: 그날 판단 횟수와 못 산·안 산 이유별 횟수 (숫자는 #으로 지워 같은 이유끼리). 장부는 원래 판단마다 저장해서 쓰기가 늘지 않는다.
- **장중 하루 기록** (2026-12-15~, **12-18~ 노트북 파일**): `worker/data/review/days/{YYYY-MM-DD}.json` 판단마다 통째로 다시 씀 (임시 파일 → 이름 바꾸기), 다시 켜면 파일에서 이어 씀. 모의 체결 사본은 `worker/data/review/fills/{날짜}.jsonl` (Firestore `mpc_stk_trades` 와 같은 id). 14일 지난 파일은 날이 바뀔 때 지움. 처음 한 번 예전 Firestore `mpc_stk_days`·모의 체결을 옮긴다 (`review.mjs`). 노트북 mpc-improve 가 `laptop.mjs` 로 읽는다.
  칸: `tk`(기록된 판단 번호 0=09:05 … 74=15:15), `mood`·`age`·`brief`·`cand`(후보 순서 10개)·`watch`·`avoid` (판단 번호별),
  `syms.{종목}` = `n` 이름, `b` 전일 종가, `px` 5분 가격, `w` 유의사항 / `members.{직원}` = `v` 규칙표 버전, `buys`·`sells` (`"번호:종목"`), `skip.{종목}` = `i` 처음 안 산 판단, `k` 안 산 이유별 횟수.
  가격은 직원이 살펴보는 종목 + 후보 위 10개 + AI 지켜볼 종목 + 그날 한 번 기록한 종목 (최대 60개, 토스 현재가 1번 호출). 판단에는 영향 없음.
  이 기록으로 `replayRules(규칙표, 기록들)` 를 돌리면 같은 엔진으로 "그 규칙이었다면" 을 계산한다 (5분 간격·모의 현금 한도 무시).

## 기본 직원 (처음 열 때 생성, 모의 자금 각 1,000만 원)
1. **테마 대장주 단타** — 현황판 후보 중 +3~15%, 분위기 45 이상, 09:10~13:30 매수, +4% / -2.5% / 15:10 정리
2. **AI 관심종목 스윙** — AI "지켜볼 종목", -3~+10%, 분위기 50 이상, +8% / -4% / 최고가 대비 -3% / 최대 3일
3. **강세장 초기 진입** — 분위기 55 이상일 때만, 후보 중 +1~6%, 09:05~11:00, +5% / -2% / 트레일링 2% / 최대 1일

## 노트북 설치 (처음 한 번)
```bash
cd ~/myPocetCompany && git pull
cd stocktrade/worker
npm install
cp .env.example .env && chmod 600 .env   # Firebase(ops/agent/.env 와 같은 값), 토스 키(marketwatch/collector/.env 와 같은 값)
npm run check                             # 토스 연결·현재가·장 운영 확인
pm2 start npm --name mpc-stock -- start
pm2 save
```
실제 주문은 `.env` 에서 `COMMAND_SIGNING_SECRET`(worker/.env 와 같은 값)을 넣고 `TOSS_LIVE_ENABLED=true`, 한도 `TOSS_LIVE_MAX_ORDER_KRW` 를 정한 뒤 `pm2 restart mpc-stock`.
토스증권 Open API 키에 **주문 권한**이 있어야 한다 (토스증권 설정 > Open API).
