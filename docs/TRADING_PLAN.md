# 투자운영사업부 개발 계획 — 시장조사 기반 코인·주식 매매

> 매일 06:00·19:00 (한국 시간, 하루 2번 — 2026-12-15 사장님 결정) 예약 개발 세션이 이 문서를 읽고 **다음 단계 하나**를 이어서 만든다.
> 06:00 = 미국장 마감 뒤·한국장 전, 19:00 = 한국장 마감·16:20 AI 분석 뒤 (그날 `mpc_stk_days` 기록이 있으면 먼저 본다).
> 세션은 이 대화를 기억하지 못한다. 필요한 것은 전부 이 문서·`CLAUDE.md`·`docs/TRADING_LOG.md` 에 있다.

## 목표 (사장님 말)
"시장 정보를 가지고 수익을 내는 주식·코인 매매 프로그램." 시장조사팀이 시장을 파악하고, 매매팀 직원들(전략마다 1명, 많이)이
그 결과로 매매한다. 어떤 직원은 시장조사를 쓰고, 어떤 직원은 사장님이 알려 준 차트 전략만 쓴다.
사장님이 하나하나 지시하지 않아도 Claude 가 결과를 보고 **스스로 더 나은 방법을 찾아 고치되**, 아래 결정권은 사장님에게 있다.

## 바꾸면 안 되는 원칙
1. **코드 머지는 사장님.** 세션은 기능 브랜치에 push 만 한다. `main` 에 직접 push·머지하지 않는다.
2. **전략 수정·시장조사 설정 수정의 최종 결정은 사장님.** 프로그램은 '제안 카드'를 만들고, 사장님이 [승인]을 눌러야 적용된다.
   카드는 버튼이 위, 그 밑에 "문제 → 바꿀 내용 → 예상 효과(숫자는 프로그램 계산)" 설명.
3. **실제 돈은 사장님 버튼 + 서명된 명령으로만.** 자동 실행은 모의매매만. 실전 관련 기본값(테스트넷·실전 꺼짐)은 바꾸지 않는다.
4. 숫자는 프로그램이 계산하고 AI 는 설명만. AI 비용은 `callClaude()`/`chargeExternal()` 로 회사 하루 한도 안에서.
5. 다른 모듈(`marketing/`, `secretary/`, `research/`, `board/`)은 건드리지 않는다. 모듈 규칙은 `CLAUDE.md`.
6. DB 무료 한도: 주기적으로 읽는 코드 금지 (리스너·타이머). 노트북 프로그램은 Firestore 로만 사이트와 주고받는다.
7. 노트북은 Ubuntu 20.04: 파이썬은 3.8 문법만, 표준 라이브러리만. Node 22.
8. 손실을 0 으로 만들 수는 없다. 목표는 **같은 이유로 같은 손실을 반복하지 않는 것**과 **모의 수익률이 꾸준히 좋아지는 것**.

## 세션 작업 방법 (매일 06:00·19:00)
1. 저장소 `hyt1995/myPocetCompany` 를 준비한다 (없으면 push 권한으로 붙여서 clone). `git fetch origin`.
2. **기준 브랜치 고르기:** `docs/TRADING_LOG.md` 마지막 기록의 브랜치가 아직 `main` 에 머지되지 않았으면 그 브랜치 위에서 이어서,
   머지됐으면 최신 `main` 에서 새 브랜치 `feat/trading-<단계 이름>` 을 만든다. (사장님이 아직 머지 안 한 것 위에 쌓아서 충돌을 피한다)
3. 아래 "단계" 중 아직 안 끝난 첫 단계를 한다. 하루에 다 못 하면 된 데까지 하고 로그에 남은 일을 적는다.
4. 확인: `node scripts/check-module-boundaries.mjs`, 관련 테스트 (`npm run test:marketwatch`, `cd worker && npm test`, 새 모듈 테스트),
   JSX 는 `esbuild` 로 번들 확인 (`/opt/npm-tools/node_modules/esbuild/bin/esbuild ... --bundle --external:...`). 이 작업 공간은 npm 설치가 안 될 수 있다.
5. `docs/TRADING_LOG.md` 맨 위에 오늘 기록 추가 (날짜, 브랜치, 한 일, 사장님이 할 일, 다음 할 일, 확인 못 한 위험).
6. 커밋 → 기능 브랜치 push. **머지하지 않는다.** 마지막 답에 사장님이 폰으로 읽을 요약(무엇을, 왜, 사장님이 할 일)을 쓴다.
7. 결과 요약(디지스트) 주소가 생기면(단계 3) 먼저 읽고, 승인된 "개발 필요" 카드와 반복되는 손실 원인을 그날 단계보다 먼저 처리한다.

## 2026-12-15 사장님 결정 (이 순서가 아래 '단계' 보다 먼저)
- 사장님 목표: **월 순수익 150만 원** (AI·직원 비용을 빼고). 수익을 약속하지 않는다. 모의 성적(수익률·승률·기대값, 비용 뺀 값)으로 근거를 보이고,
  검증 통과 전략만 사장님 판단으로 실전. 단타 직원은 계속 단타. 장기투자는 아직 안 함 (day-trader-skill-kr 의 invest 실험실은 옮기지 않는다).
- 12/15 문제: 분위기 점수가 하루 종일 45 미만이라 세 직원 모두 매수 0번. 수급 점수(1,000억 = 10점)가 외국인 조 단위 매도에 늘 0점이라 기준을 넘기 어렵다.

### 단계 B — (먼저) 분위기 켜기/끄기 → 금액 조절 + 손실 차단기 (tradermonty exposure-coach·drawdown-circuit-breaker 개념)
- `marketwatch/compute.mjs` 수급 점수 기준 1조 = 10점으로 (칸 이름은 그대로, `mood.version: 2` 추가. 매매 모듈이 읽는 칸 이름은 바꾸지 않는다).
- `stocktrade/protocol.mjs` 규칙표 새 칸 (선택, 없으면 지금처럼): `sizing.moodSteps` [{min, pct}] — 분위기가 가장 낮은 min 미만이면 새로 안 삼, 아니면 perTradeKrw × pct%.
  `risk.dailyLossStopPct` (그날 장부 손실이 이 % 넘으면 그날 새로 사기 중지), `risk.maxConsecutiveLosses` (연속 손절 N번이면 그날 새로 사기 중지).
  `RULE_FIELDS`·`validateRules`·`describeRules`·`CAPABILITIES`·`engine.decideTick`·`replay.mjs`·테스트 같이. 안 산 이유 문구도.
- 새 기본 전략(꺼진 채 시작, [+ 직원 추가]로 고름): "대조군: 분위기 무시 단타"(테마 단타와 같고 stockMoodMin null) · "분위기 금액 조절 단타"(moodSteps 30→50%, 45→100%).
  기존 직원 3명의 규칙표는 바꾸지 않는다 (사장님이 화면·제안 카드로).
- (12/16 실패 분석으로 추가) `entry.noReentryAfterStop` (기본 true): 그날 손절한 종목은 그날 다시 사지 않음 — 12/16 대조군이 플리토를 손절 5분 뒤 다시 사서 또 손절.
- (12/16 추가) 보유 종목 손절·목표 확인은 1분마다 (새로 사기 판단은 지금처럼 5분). 12/16 손절 −2.5% 설정이 실제 −4.2%·−3.3% 로 체결. 토스 호출 간격 한도 안에서.
- (12/16 추가) 09:05 판단은 그날 장중 자료(09:10 수집)가 오기 전이면 장 전 자료로 새로 사지 않음 (`maxDataAgeMin` 과 별개로 '오늘 장중 자료인가' 확인) — 12/15 강세장 직원이 전날 기준 분위기로 09:05 에 매수.
- 개선 루프: 대조군과 원래 직원의 성적 차이로 "분위기 기준이 돈을 지켰는지/기회를 막았는지"를 카드에 보이기.

### 단계 C — day-trader-skill-kr (sinkytiger, MIT) 단타 방법 옮기기 (`stocktrade/`)
- 먼저 원본 최신 버전·라이선스 확인, 커밋 번호 고정, 출처·LICENSE 유지 (지금 marketwatch vendor 와 같은 방식). 파이썬 3.8·Node 22 에서 도는지.
- 토스 분봉(1분·5분)으로: 시가 범위 돌파(ORB), 20일 신고가, 과매도 반등 — 각각 universe/entry 조건으로, 전략마다 기본 직원 하나(꺼진 채 시작).
- 청산: 호가 단위 손절·목표, 수수료·매도세 뺀 손익비 최소값 (`exit.minRewardRisk`). 위험 점검: VI·투자경고·거래정지·시간 밖 → 안 삼 (이유 기록).
- 주문 기능(한국투자증권 broker)은 옮기지 않는다. 직원은 모의만.

### 단계 A 3차 — 과적합 검사 (위 단계 A 남은 일과 같이)
- 기간 나눠 확인: day-trader-skill-kr lab 방식(앞 구간에서 고르고 뒤 구간에서 확인, 여러 규칙을 시험하면 Holm 보정)으로 카드 숫자 검증.
- tradermonty `edge-strategy-reviewer`·`backtest-expert` 점검표(거래 수 부족, 한두 거래 의존, 비용·체결 현실성, 기간 편중)를 카드에 "검증 통과/주의"로. 프로그램 계산, AI 안 씀.

### 단계 D — 시장조사 재료 추가 (`marketwatch/`)
- k-skill(NomaDamas) 참고: 증권사 리포트(제목·의견·목표가·링크만 저장, 본문 복사 저장 안 함), 한국은행 ECOS(기준금리·환율 등, 키 필요하면 사장님께 요청),
  멀티에셋 모닝 브리핑 구성. 코드를 옮기면 라이선스 확인·출처 표기. 검색어가 남의 서버로 가는 것은 사장님이 수용함(12/15).
- AI 분석 프롬프트(`brief.mjs`)를 tradermonty `market-environment-analysis`·`market-news-analyst` 틀로 보강:
  글로벌→한국 전달 경로(미국 지수·금리·환율·반도체), 오늘 뉴스의 영향 크기, 코인 포함. 추가 AI 호출 없이 (하루 한도 $2).
- `CAPABILITIES`·`/market` 화면·테스트 같이.

### 그다음: 단계 1 (코인 ↔ 시장조사). 보류(사장님 결정 필요): 미국 주식, trading-agents 찬반 토론(비용 추정 후 제안 카드로만).

## 지금까지 된 것
- 코인 매매 프로그램 `worker/` (바이낸스 현물, 규칙표 전략, 모의/실전, 확인 카드, 직원별 스케줄)
- 전략 실행 가능 판단 (`lib/capabilities.js` = `worker/src/capabilities.js`)
- 노트북 관리 `ops/` (업데이트·재시작 버튼)
- 국내 주식 매매 `stocktrade/` (main 머지됨), 매일 개선 루프 `improve/` (주식, 2026-12-14~15 브랜치 feat/trading-improve-stock, 장중 기록·다시 돌려 보기 포함)
- **시장 현황판 `marketwatch/` (2026-12-13, main 머지됨)**: 노트북 수집기 `mpc-market` + `/market` 화면 + AI 분석(퍼플렉시티+Sonnet) 하루 3번.
  결과: `mpc_mw_latest/coin` (mood.score, candidates[].pair, movers), `mpc_mw_latest/stock` (mood, candidates[].symbol 6자리, dart),
  `mpc_mw_latest/brief` (coin.watch/avoid[].symbol 'SOL/USDT', stock.watch/avoid[].symbol, themes). 기록은 `mpc_mw_snapshots`.

## 단계 (2026-12-13 사장님 결정: 주식 먼저. 토스증권으로 5일 동안 시장조사 기반 모의 주식매매, 그 사이 언제든 실제 주문 가능)

### 단계 0 — (완료, 브랜치 feat/stocktrade) 국내 주식 매매 `stocktrade/`
- 노트북 `mpc-stock`: 5분마다 직원별 모의매매 (현황판 후보 / AI 지켜볼 종목 / 고정 종목), 토스 현재가, 수수료·매도세·호가.
- `/stocks`: 직원 수익률·보유·거래, 규칙표 수정(새 버전), 직원 추가, 실제 주문(확인창 + 서명 + 노트북 실전 스위치·한도), 계좌 조회.
- 첫 5일(12/14~12/18): 매일 06:00 세션은 아래 단계 A 를 먼저 하고, 노트북 오류가 보고되면 그것부터 고친다.

### 단계 A — 주식 매일 개선 루프 (단계 3 을 주식 먼저)
- (1차 완료, 2026-12-14 브랜치 feat/trading-improve-stock) `improve/` 모듈 (`mpc_imp_`, `/improve`, 05:30 크론, 디지스트) — 구조는 `improve/README.md`.
  손실 원인 분류, 제안 카드 3종(전략 수정 = 주식 규칙표 새 버전 / 시장조사 수정 = 조사 설정 새 버전 / 개발 필요), 버튼 위·설명 아래, 사장님 승인.
  체결 entryContext 에 등락률·AI 지켜볼 종목·후보 순위·종목 출처, 장부에 하루 못 산 이유(dayStats) 추가.
- (2차 완료, 2026-12-15 같은 브랜치) 장중 하루 기록 `mpc_stk_days` + 다시 돌려 보기 `stocktrade/replay.mjs` + 놓친 기회.
  기록이 5일 모이면 사기·팔기 조건 양쪽을 같은 엔진으로 다시 돌려 본 숫자로 카드가 나온다 (단계 4 백테스트의 주식판).
- 남은 일 (3차): 첫 주 기록으로 손실 원인 기준값(분위기 50, 자료 60분, 추격 1/3, 30분 손절)을 다시 돌려 보기 숫자로 맞추기 ·
  두 칸 동시에 바꾸기(지금은 한 칸) · 기간 나눠 확인(앞 절반으로 고르고 뒤 절반으로 검증, 우연 걸러내기) · AI 가 카드 설명만 다듬기(선택, Haiku) · 코인 직원 붙이기(단계 1 뒤).
- **디지스트 주소**: 사장님이 Vercel 에 `DIGEST_TOKEN` 을 넣은 뒤 예약 작업 설명에 `https://<사이트>/api/improve/digest?token=<값>` 을 적어 준다.
  주소가 있으면 세션은 WebFetch 로 먼저 읽고 "1. 승인된 개발 필요 카드" → "2. 반복 원인" → "4. 노트북 오류" → "5. research_gaps" 순으로 처리한다.
  개발 카드를 만들면 로그에 카드 key 를 적는다 (사장님이 머지 후 /improve 에서 [완료 처리]).

### 단계 1 — 코인 매매 직원 ↔ 시장조사 연결 (capabilities v2)
- 규칙표에 시장 조건 추가 (두 capabilities 파일 같이, `WORKER_PROTOCOL.md`, 전략 AI 설명, 검사, describeRules):
  - `market.coinMoodMin` / `coinMoodMax` (0~100): 코인 분위기 점수가 범위 밖이면 **새 매수 안 함** (보유 정리는 계속).
  - `universe`: `{ source: 'fixed' }`(지금처럼 symbols) | `{ source: 'market_candidates', max }`(현황판 후보 `candidates[].pair`) |
    `{ source: 'market_watch', max }`(AI 분석 `brief.coin.watch`). `excludeAvoid: true` 면 `brief.coin.avoid` 제외.
  - 자료가 3시간보다 오래됐으면 "모름" → 시장 조건이 있는 전략은 새 매수 안 함 (이유를 기록).
- 노트북: `mpc_mw_latest/coin`, `mpc_mw_latest/brief` 두 문서만 리스너로 받아 메모리에 둔다 (읽기 하루 30번 정도).
- 모의 체결 기록에 `marketContext` {coinMood, stale, inCandidates, inWatch, briefId} 를 남긴다 → 손실 원인 분석 재료.
- 직원 화면 "프로그램이 실제로 하는 일"에 시장 조건이 보이게. 테스트 추가.

### 단계 2 — (단계 0 으로 끝남. 아래는 처음 계획) 국내 주식 모의매매 프로그램 (pm2 `mpc-stock`)
- 시세: 토스증권 Open API (`marketwatch/collector/vendor/day_trader_kr/krcommon/toss.py` 재사용, 파이썬 브리지). 주문 API 는 부르지 않는다.
- 자체 모의 장부 (Firestore `mpc_stk_` 접두사, 별도 모듈 규칙): 장 시간(평일 09:00~15:20 접속매매, 토스 장 운영일), 호가 단위,
  수수료 0.015% + 매도세 0.20% (`krx.py` 의 trade_costs), 주 단위, 유의 종목·거래정지 차단, 하루 최대 손실.
- 투자운영사업부 직원에 `market: 'kr-stock'` 직원 추가 (코인 직원과 같은 화면 구조, 규칙표는 주식용 capabilities 별도 파일 한 곳).
- 종목 고르기: 현황판 `stock.candidates` / `brief.stock.watch` / 고정 종목. 시장 조건: `stockMoodMin`.
- 첫 확인은 장중(평일)에. 실전 주문은 만들지 않는다 (모의만).

### 단계 3 — 매일 개선 루프 `improve/` 모듈 (`mpc_imp_` 접두사)
- 06:00 한국 시간 Vercel 크론(UTC 21:00): 직원별 어제 모의 거래 집계 + 거래 시점 `marketContext`·`mpc_mw_snapshots` 비교 → 손실 원인 분류
  (시장 분위기 나쁠 때 매수 / 후보 아닌 종목 / 뉴스 못 잡음 / 손절 늦음 / 과열 추격 등).
- 제안 카드 3종 (`mpc_imp_cards`), 하루 최대 3장, 거래 20번 미만 직원은 전략 제안 안 함:
  - 전략 수정: 새 규칙표(capabilities 검사 통과 필수) + 지난 N일 백테스트 전/후 숫자. 승인 → 새 승인 버전(모의에만).
  - 시장조사 수정: 설정 차이(`diffSettings`) + 근거(놓친 뉴스 등). 승인 → `saveSettings` 새 버전.
  - 개발 필요: 프로그램이 못 하는 일. 승인 → 디지스트에 올라가 다음 06:00 세션이 만든다.
- 화면: `/improve` (카드 목록, [승인] [거절] 위, 설명 아래). 투자운영사업부 화면에서 링크.
- **읽기 전용 디지스트** `GET /api/improve/digest?token=<DIGEST_TOKEN>`: 직원별 7일 성과, 반복 손실 원인, 승인된 개발 카드,
  수집기 오류, AI 분석의 research_gaps. 개인정보·키 없음. 예약 세션이 WebFetch 로 읽는다 (사장님이 DIGEST_TOKEN 을 Vercel 에 넣고
  예약 작업 설명에 주소를 적어 준다).

### 단계 4 — 백테스트
- 노트북에서 승인·제안 전략을 지난 N일 봉으로 돌려 결과를 Firestore 에 (명령 `backtest`). 시장 조건은 `mpc_mw_snapshots` 가 있는 기간만.
- 제안 카드의 "예상 효과"가 이 숫자를 쓴다.

### 그 다음 (매일)
- 디지스트를 읽고: 승인된 개발 카드 → 반복 손실 원인 → 수집기 오류 → research_gaps 순으로 고친다.
- 전략을 많이 만들기: 사장님이 알려 준 차트 전략·시장조사 전략을 직원으로 추가하는 일은 사이트에서 사장님이 하고, 세션은 프로그램이 못 하는 조건을 채운다.
