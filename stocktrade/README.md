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
| `replay.mjs` | 장중 하루 기록(`recordTick`) → 규칙표를 바꿔 다시 돌려 보기(`replayRules`, 같은 엔진), 실제와 맞는 정도(`replayFidelity`), 놓친 기회(`missedReport`) (순수 함수) |
| `signing.mjs` | 실제 주문 명령 HMAC 서명 (`COMMAND_SIGNING_SECRET`) |
| `server/data.js` | 화면 데이터, 직원 추가·규칙표 저장(새 버전)·켜기/끄기, 노트북 명령 만들기 |
| `api/handlers.js` | `/api/stocks` |
| `ui/` | `/stocks` 화면 |
| `worker/` | 노트북 프로그램 `mpc-stock`. `src/toss.js` = day-trader-skill-kr(MIT) toss.py 를 Node 로 옮긴 것 + 주문·계좌 |
| `index.js` | 공개 입구 (서버). 개선 루프 `improve/` 가 모의 거래·직원을 읽고, 승인된 카드로 규칙표 새 버전을 저장 (`saveRules(..., { by, expectVersion })`) |
| `test/` | `npm run test:stocktrade` |

## 개선 루프 재료 (improve/ 가 읽는다)
- 모의 매수 체결 `context` (= 매도 체결 `entryContext`): `stockMood`, `stockAgeMin`, `briefId`, `why`, `changePct`, `inWatch`, `candRank`(현황판 후보 순위), `source`.
- 장부 `dayStats`: 그날 판단 횟수와 못 산·안 산 이유별 횟수 (숫자는 #으로 지워 같은 이유끼리). 장부는 원래 판단마다 저장해서 쓰기가 늘지 않는다.
- **장중 하루 기록** `mpc_stk_days/{YYYY-MM-DD}` (2026-12-15~): 판단마다 덮어씀 (쓰기 1번/5분, 문서 많아야 ~40KB, 켤 때 오늘 것을 한 번 읽어 이어 씀).
  칸: `tk`(기록된 판단 번호 0=09:05 … 74=15:15), `mood`·`age`·`brief`·`cand`(후보 순서 10개)·`watch`·`avoid` (판단 번호별),
  `syms.{종목}` = `n` 이름, `b` 전일 종가, `px` 5분 가격, `w` 유의사항 / `members.{직원}` = `v` 규칙표 버전, `buys`·`sells` (`"번호:종목"`), `skip.{종목}` = `i` 처음 안 산 판단, `k` 안 산 이유별 횟수.
  가격은 직원이 살펴보는 종목 + 후보 위 10개 + AI 지켜볼 종목 + 그날 한 번 기록한 종목 (최대 60개, 토스 현재가 1번 호출). 판단에는 영향 없음.
  이 기록으로 `replayRules(규칙표, 기록들)` 를 돌리면 같은 엔진으로 "그 규칙이었다면" 을 계산한다 (5분 간격·모의 현금 한도 무시).

## 기본 직원 (처음 열 때 생성, 모의 자금 각 1,000만 원)
1. **테마 대장주 단타** — 현황판 후보 중 +3~15%, 분위기 45 이상, 09:10~13:30 매수, +4% / -2.5% / 15:10 정리
2. **AI 관심종목 스윙** — AI "지켜볼 종목", -3~+10%, 분위기 50 이상, +8% / -4% / 최고가 대비 -3% / 최대 3일
3. **강세장 초기 진입** — 분위기 55 이상일 때만, 후보 중 +1~6%, 09:05~11:00, +5% / -2% / 트레일링 2% / 최대 1일

[+ 직원 추가]로만 고르는 기본 전략 (꺼진 채 시작, 2026-12-16 단계 B):
- **대조군: 분위기 무시 단타** — 테마 대장주 단타와 같고 분위기 기준만 없음 (비교용)
- **분위기 금액 조절 단타** — 분위기 30점 미만 안 삼, 30~44점 100만 원, 45점 이상 200만 원 + 손실 차단기(하루 손실 1% = 10만 원, 연속 손실 2번)

## 단계 B 규칙 (2026-12-16~, 선택 칸 — 없으면 예전과 같음)
| 칸 | 뜻 |
| --- | --- |
| `entry.noReentryAfterStop` | 그날 손해 보고 판 종목은 그날 다시 안 삼. **없으면 true** (12/16 대조군이 플리토를 손절 5분 뒤 다시 사서 또 손절) |
| `sizing.moodSteps` | `[{min, pct}]` — 분위기가 가장 낮은 min 미만이면 안 삼, 아니면 넘은 가장 높은 칸의 pct% × perTradeKrw |
| `risk.dailyLossStopPct` | 그날 판 거래 손실 합이 모의 자금의 이 % 를 넘으면 그날 새로 사기 중지 |
| `risk.maxConsecutiveLosses` | 그날 연속 N번 손해 보고 팔면 그날 새로 사기 중지 |
- 그날 손실 기록은 장부 `risk` 칸 (`{day, pnl, streak, stopped[]}`) — 매도 체결 때 같이 저장 (쓰기 안 늘어남).
- 모든 직원: 오늘 장중(09:00 이후)에 모은 시장 현황판 자료가 오기 전에는 새로 사지 않음 (12/15 강세장 직원이 09:05 에 장 전 자료로 매수).
- 노트북은 보유 종목의 팔기(목표·손절·트레일링·시각)를 **1분마다** 확인 (새로 사기는 5분). 보유가 없으면 토스를 안 부르고, 팔 때만 Firestore 에 씀.
  다시 돌려 보기(replay)는 5분 기록이라 실제보다 손절이 더 미끄러지게 나올 수 있다.
- 시장 현황판 주식 분위기 v2 (`mood.version: 2`): 수급 점수 1조 = 10점 (예전 1,000억 = 10점이라 외국인 조 단위 매도에 늘 0점).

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
