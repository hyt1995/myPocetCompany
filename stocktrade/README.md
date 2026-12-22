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
| `protocol.mjs` | 컬렉션, 규칙표 칸 정의·엄격 검사(`validateRules`)·사람 말 설명(`describeRules`)·사는 순간(`setupOf`), 기본 직원 5명, 호가 단위·수수료(0.015%)·매도세(0.20%), 실제 주문 검사 |
| `engine.mjs` | 종목 고르기(현황판 후보 / AI 지켜볼 종목 / 고정), 거르기, 사는 순간 확인(`setupGate`), 살지·팔지 판단, 모의 체결 (순수 함수) |
| `setups.mjs` | 사는 순간: 시가 범위 돌파(ORB) — 토스 1분봉 → 5분봉, 범위 고가 위에서 끝난 첫 봉 (`orbSignal`). day-trader-skill-kr(MIT) 진입 타이머를 옮김, 출처 `THIRD_PARTY_NOTICES.md` (순수 함수) |
| `exits.mjs` | 사기 전에 정하는 청산 계획: 시가 범위 중간값·저가 손절, 위험의 R배 목표, 호가 단위, 수수료·매도세 뺀 손익비 (`exitPlan`). day-trader-skill-kr(MIT) trader-kr-exit 를 옮김 (순수 함수) |
| `risk.mjs` | 사기 직전 위험 점검: 토스 종목 정보·유의사항 → 항상 막음(거래정지·정리매매·VI·상태 모름) / 유의사항(excludeWarnings). day-trader-skill-kr(MIT) trader-kr-risk 를 옮김 (순수 함수) |
| `review.mjs` | 개선 루프 원자료 노트북 파일 (하루 기록·모의 체결, 14일, 처음 옮기기, 직원 요약) |
| `laptop.mjs` | 노트북 프로그램용 공개 입구 (Firebase 없음) — improve/agent 가 `improve/core/laptop.mjs` 로 가져감 |
| `replay.mjs` | 장중 하루 기록(`recordTick`) → 규칙표를 바꿔 다시 돌려 보기(`replayRules`, 같은 엔진), 실제와 맞는 정도(`replayFidelity`), 놓친 기회(`missedReport`) (순수 함수) |
| `signing.mjs` | 실제 주문 명령 HMAC 서명 (`COMMAND_SIGNING_SECRET`) |
| `server/data.js` | 화면 데이터, 직원 추가·규칙표 저장(새 버전)·켜기/끄기, 노트북 명령 만들기 |
| `api/handlers.js` | `/api/stocks` |
| `ui/` | `/stocks` 화면 |
| `worker/` | 노트북 프로그램 `mpc-stock`. `src/toss.js` = day-trader-skill-kr(MIT) toss.py 를 Node 로 옮긴 것 + 주문·계좌 + 오늘 1분봉(`minuteBars`, 메모리 캐시) |
| `index.js` | 공개 입구 (서버). 개선 루프 `improve/` 가 모의 거래·직원을 읽고, 승인된 카드로 규칙표 새 버전을 저장 (`saveRules(..., { by, expectVersion })`) |
| `test/` | `npm run test:stocktrade` |

## 항상 지키는 것 (규칙표와 상관없이, 2026-12-17)
- 보유 종목의 팔기(목표·손절·트레일링·시각)는 5분 판단 사이에도 **1분마다** 확인 (`decideExits`, 매분 40초). 보유가 없으면 토스를 부르지 않고, 팔 때만 Firestore 에 쓴다.
- 오늘 장중(09:00 이후) 시장 현황판 자료가 없으면 새로 사지 않는다 (`isIntradayToday`) — 장 전 08:30·어제 자료로 사던 문제.
- 그날 손해 보고 판 종목은 그날 다시 사지 않는다 (장부 `risk.stopped`, 날이 바뀌면 새로).

## 사기 직전 위험 점검 (2026-12-20, 단계 C 2차, `risk.mjs`)
- 다른 살 조건(분위기·등락률·사는 순간 등)을 **다 통과한 종목만** 토스증권 종목 정보(`/api/v1/stocks`, 10분 기억)와 유의사항(`/api/v1/stocks/{종목}/warnings`, 1분 기억)을 받아 본다.
  엔진은 처음엔 그 종목을 '종목 상태 확인 전'으로 두고, 노트북이 받아 온 뒤 한 번 더 판단한다 (막힌 종목은 보유 칸·살 횟수를 쓰지 않음).
- **항상 안 삼** (규칙표와 상관없이 — 그 순간 그 가격에 실제로 살 수 없어 모의 체결이 거짓이 되는 경우): KRX 거래정지, 정리매매, 상장 상태가 ACTIVE 아님, 정적·동적 VI 발동 중, 종목 상태를 못 받음.
- **`filters.excludeWarnings` 일 때 안 삼**: 오늘 걸린 투자경고·투자위험·단기과열·신주인수권·투자주의 등 그 밖의 유의사항 (예전엔 현황판 후보 10개의 유의사항만 봤음 → 이제 AI 지켜볼·고정 종목도).
- 안 산 이유는 `위험 점검: 동적 VI 발동 중` 처럼 남고, 하루 기록 `risk.{종목}.{판단 번호}` = `{ a, w }` (막힌 것만), `rv: 1` → 다시 돌려 보기가 같은 판단 번호에서 막는다. 그 전 기록은 막지 않음.
- 아직 안 함: ETF·우선주 거르기(기존 직원 동작이 바뀌어서 사장님 결정 뒤), 상한가·호가창·DART 공시·손익비, 보유 종목을 팔 때 VI 확인.

## 사는 순간 (규칙표 `entry.setup`, 2026-12-19, 단계 C 1차)
- 없거나 `none` = 예전 그대로 (조건이 맞으면 5분 판단 때 바로). 예전 규칙표는 바꿀 필요 없음 (검사기가 빈 칸을 채워 넣지 않음).
- `orb` = **시가 범위 돌파**: 개장 뒤 `entry.orMinutes`(기본 15, 5의 배수)분 고가를, 범위가 끝난 뒤 처음으로 **종가로** 넘은 완성 5분봉 (하루 1번, 꼬리만 넘은 봉·같은 가격은 아님).
  `entry.minVolumeX` > 0 이면 그 봉 거래량 ≥ 범위 봉 평균 × 값. 신호가 10분(`ORB_MAX_SIGNAL_AGE_MIN`)보다 오래됐으면 늦은 진입이라 안 삼. 다른 살 조건(분위기·등락률·유의사항 등)도 다 맞아야 함.
  `entry.windowStart` 는 범위가 끝난 뒤(기본 09:15 이후)여야 검사 통과. 늦게 연 날(토스 장 운영 정보)은 개장 시각 기준.
- 노트북: 켜진 orb 직원이 있을 때만, 사는 시간 안에 그 직원이 살펴볼 종목(보유 제외)의 토스 1분봉을 받는다. 받은 봉은 메모리에 쌓고 새 봉만 받음 (종목당 5분마다 보통 1번).
- 하루 기록 `setups.{신호 이름}.{종목}` = `l` 범위 고가, `lo` 범위 저가(2026-12-21 청산 계획부터), `t` 첫 돌파 봉이 끝난 시각(분) → 다시 돌려 보기가 그 시각부터만 신호로 씀. 그날 계산 안 한 신호(다른 범위 길이)는 다시 돌려 볼 수 없음.
- 모의 매수 `context.setup` = `{ kind, level, barStartMin, ageMin, volumeX }`.
- 원본과 같은 값인지: 무작위 1분봉 6종목 × 거래량 조건 3가지로 원본 `entry.py check --offline` 과 신호 시각·가격·범위 고가가 같음을 확인 (2026-12-19).

## 청산 계획 (규칙표 `exit.stopRule`·`targetR`·`minRewardRisk`, 2026-12-21, 단계 C 2차 ③, `exits.mjs`)
- 세 칸이 다 없으면 예전 그대로 (산 값 대비 %). 하나라도 있으면 **사기 전에** 손절가·목표가를 호가 단위로 정해 보유 종목 `plan` 에 붙이고, 산 뒤에는 규칙표가 바뀌어도 안 바꾼다.
- `stopRule`: `pct`(산 값 아래 `stopLossPct`%, 기본) / `or_mid` 시가 범위 중간값 / `or_low` 시가 범위 저가 (둘은 `entry.setup: orb` 일 때만). 손절가는 호가 단위로 내림.
  범위 손절이면 `stopLossPct` 는 **손절 최대 폭** — 이보다 멀면 안 산다.
- `targetR`: 목표가 = 산 값 + 값 × (산 값 − 손절가), 호가 단위로 반올림. 없으면 `takeProfitPct`%.
- `minRewardRisk`: (목표 − 산 값 − 목표 때 비용) ÷ (위험 + 손절 때 비용) 이 이보다 낮으면 안 산다. 비용 = 수수료 양쪽 + 매도세. 모의 체결의 ±0.1% 는 안 들어감.
- 그 밖에 안 사는 경우: 손절 폭이 호가 2칸·0.05% 보다 좁음, 목표가가 상한가(전일 종가 ±30% 로 추정)보다 높음, 범위 저가 자료 없음. 안 산 이유는 `청산 계획: …`.
- 트레일링·시각 정리·1분 확인은 그대로. 모의 매수 `context.plan` = `{ stopRule, stop, target, targetR, riskPct, rr, rrNet }`.
- 다시 돌려 보기: 범위 저가가 없는 예전 기록에서는 범위 손절 규칙표가 안 사는 것으로 나온다. 개선 루프는 이 직원의 목표를 `targetR` 로 바꿔 본다.
- 원본과 같은 값인지: 무작위 6,000경우(손절 3종 × 1·1.5·2·3R, 상한가 포함)로 원본 `compute()` 와 거절 여부·손절가·목표가·손익비가 모두 같음 (2026-12-21).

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
4. **시가 범위 돌파 단타** (2026-12-19. 12/22 지시서 #10 부터 사이트가 자동 등록·켠 채) — 후보 위 5개 중 0~15%, 분위기 안 봄, 09:15~13:30 에 15분 범위 돌파 신호, +4% / -2.5% / 15:10 정리 (테마 대장주 단타와 같은 팔기 → 비교용)
5. **시가 범위 돌파 단타 (범위 손절)** (2026-12-21. 12/22 지시서 #10 부터 사이트가 자동 등록·켠 채) — 4번과 똑같이 사고 팔기만 다름: 손절 = 시가 범위 중간값(5% 보다 멀면 안 삼), 목표 = 위험의 2배, 비용 뺀 손익비 1 이상, 15:10 정리
6. **AI 관심종목 스윙 (분위기 무시)**, 7. **강세장 초기 진입 (분위기 무시)** (2026-12-22 지시서 #10, 켠 채) — 원본의 그때 규칙표에서 분위기 조건만 뺀 쌍둥이. 분위기 조건이 돈을 지키는지·기회를 막는지 비교.
   지시로 정한 직원은 `protocol.mjs` `ROSTER_ADDITIONS` 에 있고, 사이트 `/stocks` 를 열 때 없으면 한 번 만든다 (이미 있거나 꺼 둔 직원은 다시 안 만듦).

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
