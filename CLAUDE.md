# 내 손안의 회사 — 작업 규칙

AI 부서들이 일하고, 사장님은 폰으로 확인·지시하는 1인 회사 운영 사이트.
지금은 사장님 혼자 쓴다. 수익이 나면 나중에 제품화한다.

> **새 채팅·새 세션은 `docs/HANDOFF.md`(일하는 방법) → `docs/PLAN.md`(기획서: 목표·직원·다음 순서)부터 읽는다.**
> **매매 프로그램 개발(투자운영사업부)은 `docs/DIRECTIVE.md` (경영감독 최종본, 2026-12-21)가 우선한다.**
> `docs/TRADING_PLAN.md` 의 '단계'와 이전 지시서보다 먼저 따른다. 이 파일의 모듈 경계·보안 규칙은 그대로 지킨다.

## 스택
- Next.js (App Router, JavaScript) on Vercel. GitHub `main`에 push하면 실제 사이트에 자동 배포.
- DB: Firebase Firestore (기존 focus-app 프로젝트 공유). Firebase 웹 SDK를 **서버 API에서만** 사용 (`lib/firebase.js`).
  사장님 혼자 쓰는 단계라 규칙은 열어 둠(`firestore.rules`). 다른 사람이 쓰기 전에 반드시 닫는다.
  이 사이트의 컬렉션은 전부 `mpc_` 접두사 (focus-app 데이터와 안 섞이게). 목록은 `lib/firebase.js`의 `COL`.
- AI: Claude API. 호출은 반드시 `lib/claude.js`의 `callClaude()` 하나만 거친다.
  호출마다 비용을 `mpc_ai_calls`에 기록하고, 하루 합계를 `mpc_ai_budget/{한국 날짜}`에 더한다.
  **킬 스위치:** 하루 합계가 `AI_DAILY_LIMIT_USD`(기본 $2)를 넘으면 모든 AI 호출을 막는다(429). 0 이면 전부 멈춤.
  대표는 화면의 [오늘만 한도 +$1] (`POST /api/ai-budget`)로 그날 한도를 늘릴 수 있다 (한 번 최대 $5, 하루 최대 +$10). 쓴 돈 기록은 지우지 않는다.
  웹 검색은 `webSearchTool({ maxUses })` 로 붙인다 (검색 1번 $0.01, 단가는 `lib/pricing.js`). 출처는 `sources` 로 돌려준다.
- 매매 프로그램은 전부 **사장님 노트북(Ubuntu 20.04)**에서 pm2로 돈다: 코인 `cointrade/worker`(업비트), 국내 주식 `stocktrade/worker`. 사이트와는 Firestore로만 주고받는다.
  **폴링하지 않는다:** 명령·직원 설정은 Firestore 리스너로 받고, 연결 신호만 5분마다.
  DB 무료 한도(읽기 5만/쓰기 2만 per day)를 focus-app 과 같이 쓰므로, 주기적으로 읽는 코드를 넣지 않는다.
  (바이낸스 프로그램 `worker/`(pm2 `mpc-worker`)와 사이트의 전략·프로그램·현황 탭·주문 카드는 2026-12-26 에 없앴다. 코드는 git 기록 2c6c483 에, DB 기록은 그대로)
- 전략 = 규칙표(JSON). 할 수 있는 일은 모듈마다 한 곳(`cointrade/rules.mjs`, `stocktrade/protocol.mjs`)에 정의하고, 저장할 때와 노트북이 실행할 때 둘 다 엄격하게 검사한다 (모르는 항목이 있으면 실패).

- 시장 현황판: `marketwatch/` (별도 모듈, `/market`). 노트북 수집기 `marketwatch/collector` (pm2 `mpc-market`, Node + 파이썬 3.8 표준 라이브러리)가
  코인(바이낸스·업비트·공포탐욕·코인게코·김프 1시간마다)·주식(토스증권 지수·수급·순위, DART, KRX — 장 전 08:30·장중 매시·16:00, 그 사이 장중 10분마다 토스·후보 뉴스만 빠른 갱신)·네이버 뉴스(+본문, 언론사별 성공·실패 기록)를 모아
  `mpc_mw_latest/*` 에 쓴다. 분위기 점수·후보는 프로그램 계산. 사이트 AI 분석(퍼플렉시티 Search + Sonnet, 08:50·12:20·16:20 크론 + 버튼)이 테마·지켜볼/피할 종목을 쓴다.
  토스·DART·KRX 코드는 day-trader-skill-kr(MIT) 그대로 (`marketwatch/collector/vendor/`). 키가 없으면 그 부분만 null.
  매매 개발 계획·매일 06:00 예약 개발 세션: `docs/TRADING_PLAN.md`, 기록 `docs/TRADING_LOG.md`.

- 국내 주식 매매: `stocktrade/` (별도 모듈, `/stocks`). 노트북 프로그램 `stocktrade/worker` (pm2 `mpc-stock`, Node)가 장 운영일 09:05~15:15 5분마다
  직원(전략 = 주식 규칙표, `stocktrade/protocol.mjs` 한 곳에서 검사·설명)별로 시장 현황판(`mpc_mw_latest/stock·brief`)을 보고 토스 현재가로 **모의매매**.
  실제 주문은 `/stocks` 의 사장님 버튼 → 확인창 → `COMMAND_SIGNING_SECRET` 서명 명령만. 노트북 `.env` `TOSS_LIVE_ENABLED`(기본 false)·`TOSS_LIVE_MAX_ORDER_KRW`(기본 50만 원)로 한 번 더 막는다.
  뉴스 속보 직원(`universe.source: news_flash`, 12/23): 시장 현황판 수집기가 장중 3분마다 속보형 검색어를 최신순으로 읽어 `mpc_mw_latest/news`(종목·호재/악재·첫 보도 시각, AI 안 씀)에 쓰면, 첫 보도 후 20분 안·아직 덜 오른 종목을 바로 산다 (모의).
  테마 수혜주(`theme_followers`, 대장이 X% 오른 뒤 덜 오른 수혜주)·대장 추종(`theme_leaders`)·거래량 급증(`entry.setup: vol`)·외국인·기관 순매수(`filters.requireNetBuy`, 토스 종목별 투자자 매매동향 잠정치) — 12/24, 모의 직원 8명.
  테마 사전(`universe.themeBookDays`, 12/26): 노트북이 AI 분석 테마를 파일 `stocktrade/worker/data/themebook.json` 에 모아 지난 N일 테마 중 대장이 오른 것의 수혜주도 본다 (`stocktrade/themebook.mjs`).
  수혜주 반응 기록(12/27, `stocktrade/react.mjs`, 판단에 안 씀): 대장이 +5% 에 닿은 테마의 수혜주 전부를 장 끝까지 하루 기록 `react` 칸에 → 디지스트 0-D.
  사는 순간(선택) `entry.setup: orb` = 시가 범위 돌파 (토스 1분봉 → 5분봉, day-trader-skill-kr 진입 타이머를 옮긴 `stocktrade/setups.mjs`, 출처 `stocktrade/THIRD_PARTY_NOTICES.md`).
  `entry.setup: vwap` = VWAP 자리 확인 (최근 5분봉 종가가 그날 VWAP 위·`vwapMaxPct`% 이하, 12/28) — 대조군·테마 대장주 단타의 쌍둥이 2명, 디지스트 0-E 쌍둥이 vs 원본.
  판단 시간은 토스 장 운영 정보(장 시작 5분 뒤~끝 15분 전, 10시 개장일 포함, `stocktrade/daywork.mjs`). 장 운영일 16:30 뒤 하루 한 번 `python3 -m stocklab marketdaily`→`marketevents`(DART 공시 이력, 1/2)→`dailybt` 자동 실행 (`worker/src/dailyjob.js`, 디지스트 0-2-하루봉, 12/30).
  하루봉 신호 직원(`universe.source: daily_signal` + `dailySpec`, 1/1): stocklab 하루봉 과거 시험이 남기는 `stocklab/data/report/dailybt_signals.json` 의 어제 종가 신호를 그 규칙표 판정이 '통과'일 때만 장 시작 뒤 20분 안에 산다 (통과 전엔 대기, `DAILY_SPEC_EMPLOYEES`).
  퇴사는 `protocol.mjs` `ROSTER_RETIRE` (사이트가 /stocks 를 열 때 한 번 끔, 규칙표·기록 그대로).
  직원은 실제 주문을 내지 않는다. 테스트 `npm run test:stocktrade`.

- 코인 매매(업비트): `cointrade/` (별도 모듈, `/coins`) + 노트북 프로그램 `cointrade/worker` (pm2 `mpc-coin`). **사이트는 전략(규칙표)만 고치고, 시세·외국 뉴스·과거 시험·모의매매·주문은 전부 노트북이 한다** (AI 안 씀. 사이트의 '왜 올랐나' 버튼만 `callClaude` + 웹 검색, 누를 때만).
  전략 형식·할 수 있는 일은 `cointrade/rules.mjs` 한 곳 (편집 화면·저장 검사·노트북 실행 검사 공용). 저장하면 노트북이 리스너로 받아 과거 시험을 하지만 **참고만** (12/31 사장님: 과거 시험으로 거르지 않음, `paper.mjs BACKTEST_GATE`), 모두 모의에서 산다 (15분마다 계산). 직원 수 상한 없음. 퇴사는 시작 2주 뒤 모의 판정으로만. 웹 전략은 ① 원본·② 검증·③ 우리 맞춤 세 판.
  실제 주문은 **사장님 버튼의 시장가 매수·매도만**, 자동 매매 없음, 기본 꺼짐: 확인창 → `COMMAND_SIGNING_SECRET` 서명 → 노트북이 서명·5분·`UPBIT_LIVE_ENABLED`(기본 false)·한도·가격 2%·잔고 확인 → 한 번만 보냄 (재전송 없음, 명령 id = 업비트 identifier).
  한도·중복 판단은 노트북 장부 `cointrade/worker/data/upbit/journal.json`. 업비트 키는 노트북 `cointrade/worker/.env` 에만 (허용 IP). 테스트 `npm run test:cointrade`.

- 매일 개선 루프: `improve/` (별도 모듈, `/improve`). **계산은 노트북 프로그램 `improve/agent` (pm2 `mpc-improve`)** 가 장 운영일 15:40 에 한다
  (꺼져 있었으면 켤 때 따라잡음, `/improve` [지금 분석] 은 `mpc_imp_status/request` 리스너). 원자료 14일(장중 하루 기록·모의 체결의 entryContext)은
  노트북 파일 `stocktrade/worker/data/review/` (mpc-stock 이 씀, 14일 지나면 지움). 손실 원인을 나누고 제안 카드(전략 수정 / 시장조사 수정 / 개발 필요, 하루 최대 3장)
  + 하루 요약 + 디지스트 문서를 Firestore 에 올린다. 숫자는 프로그램(`improve/analyze.mjs`·`daily.mjs`, stocktrade `replay.mjs`), AI 안 씀.
  사장님 [승인] → 주식 규칙표 새 버전(`stocktrade/index.js`) / 조사 설정 새 버전(`marketwatch/index.js`) / 개발 카드는 디지스트로 (사이트에서, 지금처럼).
  읽기 전용 디지스트 `/api/improve/digest` (토큰 없음, 저장된 문서 `mpc_imp_digest/latest` 1개만 읽음)를 06:00·19:00 개발 세션이 읽는다. 지금은 주식만. 테스트 `npm run test:improve`.

- 주식 테마 연구 도구: `stocklab/` (노트북 전용, Python 표준 라이브러리만, 우분투 20.04 기본 python3 3.8 호환 — 3.9+ 문법·API 금지).
  사이트·Vercel·Firestore 와 연결 없음. 데이터는 노트북 SQLite(`stocklab/data/research.db`), 키는 `stocklab/.env`.
  한국투자증권(시세만, 주문 없음)·DART·네이버 뉴스·빅카인즈 엑셀 → 테마 대장주 급등 이벤트의 원인 뉴스(Q1)·걸린 시간(Q2)·우리 속도로 샀다면(Q2-2, 판정)·수혜주(Q3) 보고서.
  실행 `python3 -m stocklab <명령>`, 테스트 `python3 -m unittest discover -s stocklab/tests -t .` (마케팅의 시장조사 모듈 `research/` 와는 다른 프로그램)

## 환경변수 (Vercel에만 저장, 코드·GitHub에 절대 넣지 않는다)
- `ANTHROPIC_API_KEY` — Claude API 키
- `APP_PASSCODE` — 로그인 대신 쓰는 비밀번호. 비용이 들거나 데이터를 바꾸는 API는 전부 확인
- `FIREBASE_API_KEY`, `FIREBASE_APPID` — Firebase 웹 설정 (프로젝트 ID 기본값 `focus-app-76679`, `FIREBASE_PROJECT_ID`로 변경 가능)
- `AI_DAILY_LIMIT_USD` — 하루 AI 비용 한도(달러). 없으면 2. `0` 이면 모든 AI 호출 중지 (킬 스위치)
- `CRON_SECRET` — (선택) Vercel Cron 보호용 임의 문자열. 없어도 자동 브리핑은 돈다: 그때는 한국 시간 월요일에만 받고, 한 주 1번만 실행(잠금)
- `COMMAND_SIGNING_SECRET` — 실전 주문 명령 서명키. 노트북 `.env`와 같은 값. 없으면 실제 매수/매도 버튼이 꺼짐
- 노트북 관리 버튼 명령도 `COMMAND_SIGNING_SECRET` 하나로 서명한다 (`ops/agent/.env` 에 같은 값). 따로 `OPS_SIGNING_SECRET` 을 만들지 않는다
  (예전에 넣었다면 그 값이 먼저 쓰인다 — 지울 땐 Vercel·노트북 양쪽 같이)
- 시장조사 프로그램(`research/`): `NAVER_SEARCHAD_CUSTOMER_ID`, `NAVER_SEARCHAD_ACCESS_LICENSE`, `NAVER_SEARCHAD_SECRET_KEY` (네이버 검색광고 → 도구 → API 사용 관리),
  `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` (NAVER API HUB, 네이버 클라우드 콘솔. 2026-07-31 이후 새 키는 HUB 에서만 발급).
  예전 개발자센터 키를 쓰면 `NAVER_API_LEGACY=true`. 키 상태는 `/research` 화면에서 확인 (값은 안 보여 줌)
- 시장 현황판(`marketwatch/`): `PERPLEXITY_API_KEY` (퍼플렉시티 Search API, 요청 1번 $0.005 — 회사 AI 하루 한도에 포함).
  토스·DART·KRX 키는 Vercel 이 아니라 **노트북 `marketwatch/collector/.env`** (토스는 허용 IP = 노트북 공인 IP)
- 국내 주식 매매(`stocktrade/`): Vercel 에는 `COMMAND_SIGNING_SECRET` 만 (실제 주문 서명). 토스 키·실전 스위치는 노트북 `stocktrade/worker/.env`
- 매일 개선 루프(`improve/`): Vercel 에 따로 넣을 값 없음. 노트북 `improve/agent/.env` 에 Firebase 두 값만

## 규칙
- 로그인은 없다. API 라우트는 `lib/http.js`의 `guarded()`로 감싸서 비밀번호를 먼저 확인한다.
- 모델 차등: 단순 작업·자료 정리는 `MODELS.cheap`(Haiku), 전략 만들기 등 판단은 `MODELS.smart`(Sonnet).
- 모델 단가는 `lib/pricing.js` 한 곳에서 관리한다.
- **실제 돈은 사장님이 [실제 매수/매도] 버튼으로 보낸 서명된 명령으로만 움직인다.**
  자동 실행 모드는 정지/모의만 있다. AI 직원은 주문을 내지 않는다.
  (사장님 결정 2026-12-21, `docs/DIRECTIVE.md` 8-2: 직원 자동 실전은 실전 후보 기준 통과 + 그 직원에 대한 사장님 서명 승인 +
  안전장치 전부(1회 금액·하루 손실·하루 주문 수 한도, 노트북 `.env` 실전 스위치, 사이트 [즉시 정지], 모든 실제 주문 기록·알림, 재전송 없음)를
  갖춘 기능이 머지된 뒤에만, 기본 꺼짐으로 허용한다. 그 전까지는 위 규칙 그대로.)
- 작업은 기능별 브랜치(`feat/...`)에 push → Vercel 미리보기로 확인 → 사장님 컨펌 후 `main`에 머지.
- push 전에 무엇을 바꿨는지 짧게 요약해서 보고한다.
- 화면은 폰 우선. 부서는 이름이 적힌 사각형 카드로 보여준다.
- **새 기능에 새 인증 토큰을 만들지 않는다. 서명은 실제 주문과 노트북 명령에만, `COMMAND_SIGNING_SECRET` 하나로.
  읽기 전용 주소는 토큰 없이, 저장된 요약만 보여 줘서 DB 한도를 지킨다.** (사이트 비밀번호 `APP_PASSCODE` 는 그대로)

## 데이터 구조 (Firestore)
- `mpc_departments/{deptId}` — 부서 공통 지침
- `mpc_members/{id}` — 공용 직원 (이름, 역할, 맡은 일, 모델, 지침)
  - `messages`, `results` — 업무 채팅, 결과물(승인/수정 지시)
  - `materials` — 학습 자료 (사진·URL·글을 넣을 때 한 번만 AI가 정리한 summary 저장, 원본 사진은 저장 안 함). 대화할 때 읽는다
- 안 쓰는 예전 기록(바이낸스): `mpc_commands`, `mpc_trades`, `mpc_positions`, `mpc_worker`, `mpc_members/*/strategies`·`proposals` — 지우지 않고 남겨 둠
- 부서의 기본 직원은 `lib/departments.js`의 `defaultMembers`로 처음 열 때 생성된다.
- 마케팅사업부: `mpc_mkt_members` (직원, teamId), `mpc_mkt_settings/department` (부서 공통 지침), `mpc_mkt_research` (키워드 조사 안건),
  `mpc_mkt_work/{팀}_{주}` (팀 주간 업무, 예: newbiz_2026-W48), `mpc_mkt_trends/{날짜}` (구글 트렌드 급상승 검색어 하루 기록) — `marketing/` 모듈만 쓴다
- 회사 게시판: `mpc_board_posts` (부서 보고서, 같은 id 면 덮어씀) — `board/` 모듈만 쓴다. 다른 모듈은 `publishPost()` 로만 쓴다
- 비서: `mpc_sec_settings/main` (지침·모델), `mpc_sec_commands` (명령·결과표, 명령 1개 = 문서 1개), `mpc_sec_schedule` (일정) — `secretary/` 모듈만 쓴다.
  예전 비서 `mpc_members/secretary-1` 의 지침·대화는 처음 열 때 옮겼고 원본은 남겨 둠
- AI 비용: `mpc_ai_calls` (호출 기록), `mpc_ai_budget/{YYYY-MM-DD}` (하루 합계, 킬 스위치) — `lib/claude.js` 만 쓴다
- 노트북 관리: `mpc_ops_commands` (버튼 명령·결과), `mpc_ops_status/agent` (관리 프로그램 연결 신호) — `ops/` 모듈만 쓴다
- 시장조사 프로그램: `mpc_rsh_runs` (조사 1번 = 문서 1개: 키워드·결과 rows·진행 cursor) — `research/` 모듈만 쓴다
- 국내 주식 매매: `mpc_stk_members` (+ `versions/v*`), `mpc_stk_ledger`, `mpc_stk_positions`, `mpc_stk_trades`, `mpc_stk_commands`, `mpc_stk_account/live`, `mpc_stk_status/worker` — `stocktrade/` 모듈만 쓴다.
  장중 하루 기록(5분 가격·후보·분위기·직원별 매수/안 산 이유)과 모의 체결 사본은 **노트북 파일** `stocktrade/worker/data/review/{days,fills}/` (14일, `stocktrade/review.mjs`). `mpc_stk_days` 는 12/18 부터 안 씀 (예전 문서는 처음 한 번 파일로 옮길 때만 읽음)
- 코인 매매: `mpc_coin_members` (전략, + `versions/v*`), `mpc_coin_commands`, `mpc_coin_trades` (문서 id = 명령 id), `mpc_coin_status/{worker|account|strategies|movers}`, `mpc_coin_why` ('왜 올랐나' AI 답) — `cointrade/` 모듈만 쓴다
- 시장 현황판: `mpc_mw_latest/{coin|stock|brief}`, `mpc_mw_snapshots`, `mpc_mw_briefs`, `mpc_mw_status/{collector|request}`, `mpc_mw_settings/{current|v*}` — `marketwatch/` 모듈만 쓴다 (매매 프로그램은 읽기만)
- 매일 개선 루프: `mpc_imp_cards` (제안 카드), `mpc_imp_runs/{날짜}` (하루 분석 요약), `mpc_imp_digest/latest` (디지스트), `mpc_imp_status/{run|request|agent}` (잠금·노트북 요청·노트북 상태) — `improve/` 모듈만 쓴다.
  주식·현황판 자료는 각 모듈의 공개 입구로만 읽고 바꾼다 (사이트 `stocktrade/index.js`·`marketwatch/index.js`, 노트북 `stocktrade/laptop.mjs`·`marketwatch/laptop.mjs` ← `improve/core/laptop.mjs`)

## 부서
- 비서 (`/dept/secretary`): **별도 모듈 `secretary/`** (구조는 `secretary/README.md`). 탭: 대화 · 명령·결과표 · 일정 · 지침.
  사장님 명령을 부서 직원에게 전달하고 답을 받아 온다(전달·정리만, 최종 실행은 사장님). 공용 직원 부서는 `lib/memberTask.js` 의 `runMemberTask`(직원 업무 채팅과 같은 함수),
  마케팅은 `marketing/index.js` 의 `askMarketingMember`. 부서에 전달한 명령은 회사 게시판에도 올린다(종류 note). 일정은 사이트 안에 저장(구글 캘린더 안 씀).
  첫 화면 비서 카드 빠른 질문(`/api/secretary`)도 같은 처리 → 명령·결과표에 남는다.
- 마케팅사업부 (`/dept/marketing`): **별도 모듈 `marketing/`** (아래 '분리된 모듈' 참고). 부서 안에 팀이 계속 생긴다 (`marketing/org.js`).
  - 신사업팀 (`/dept/marketing/team/newbiz`, 운영 중): 팀원1 데이터 분석가 · 팀원2 사업 기획자 · 팀장, 감사는 사장님.
    주간 업무: ① 월요일 경제 브리핑(자동, 월 06~08시. v2 = 11장 보고서, 숫자는 프로그램, 팀장 80점 검수) ② 시장 탐색 ③ 팀장 지시(+사장님 지시, 나온 지시를 사장님 수정 지시로 고치기) ④ 심층 조사(최신 팀장 지시로) ⑤ 회의(최대 3라운드, 카톡식 회의실에서 사장님이 멈추고 발언 가능 → 최대 5라운드) ⑥ 주간 보고서(매주 필수). 단계마다 [초기화].
    자료는 Haiku+웹 검색, 글은 직원 모델. 브리핑·보고서는 회사 게시판에 올라간다. 국내 + 해외 판매(일본·동남아·중국·미국). 교육·레슨 제외.
    업무 정의 문서: https://claude.ai/artifact/XKFZLd4FKotxQXoN5hRLEA
  - 운영팀 (준비 중): 승인된 사업의 SNS·판매 채널 운영.
- 회사 게시판 (`/board`): 부서 보고서를 회사 전체가 본다. 별도 모듈 `board/`.
- 시장조사 프로그램 (`/research`): 키 상태·연결 테스트·직접 조사·조사 기록. 마케팅사업부 화면에서 링크.
- 투자운영사업부 (`/dept/investment`): 매매는 `/stocks`(국내 주식)·`/coins`(업비트 코인)에서. 부서 화면은 바로가기 + 공용 직원(대화·지침·학습, 주문·전략 변경은 못 함) + 부서 공통 지침.

## 분리된 모듈 (marketing/, research/, board/, ops/, secretary/, marketwatch/, stocktrade/, improve/, cointrade/)
- **다른 기능을 고칠 때 모듈 폴더는 건드리지 않는다. 모듈을 고칠 때는 그 폴더 안에서만 고친다.**
- `marketing/` = 마케팅사업부 (화면·API·데이터·지침). 구조는 `marketing/README.md`.
- `research/` = 시장조사 프로그램 (네이버 숫자를 재는 고정 프로그램, AI 없음). 구조는 `research/README.md`.
  할 수 있는 일·못 하는 일은 `research/capabilities.js` 한 곳. 동작을 바꾸면 같이 고친다.
  줄 세우기 기준(정렬·거르기·보고서 줄 수)은 조사마다 고른다 (`SORT_KEYS`, `research/ranking.js`). AI 표에는 기준을 통과한 상위 N줄만 넘긴다.
- 공용 코드는 각 모듈의 `core/server.js`·`core/client.js` 로만 가져온다. 공용 코드 사용법이 바뀌면 이 파일들만 고친다.
- `board/` = 회사 게시판 (글 저장·목록·화면, 마크다운 표시기). 구조는 `board/README.md`.
- `ops/` = 노트북 관리 (첫 화면 [노트북 관리] 칸: 업데이트=git pull→바뀐 프로그램만 재시작, 켜기·끄기·재시작·에러 보기·되돌리기). 구조는 `ops/README.md`.
  노트북 쪽은 `ops/agent/` (pm2 `mpc-ops`, 매매 프로그램과 따로). 정해진 버튼만, 서명 확인, 업데이트는 `main` 만.
  관리 대상은 항상 `mpc-market`·`mpc-stock`·`mpc-improve`·`mpc-coin` (`ops/agent/src/plan.js` 의 `KNOWN_APPS`, 다른 모듈 파일 의존은 `APP_DEPS`, 없앤 프로그램은 `RETIRED_APPS` → 관리 프로그램이 켜질 때 pm2 등록을 지움). pm2 에 없으면 그 폴더 `.env` 가 있을 때 [켜기]로 처음 등록.
  첫 화면(`app/page.jsx`)은 `ops/client.js` 만 가져오고(경계 검사 예외 목록에 있음), 칸 전체가 오류 경계라 여기서 오류가 나도 첫 화면은 정상.
- `secretary/` = 비서 (명령 전달·명령·결과표·일정·지침). 구조는 `secretary/README.md`.
- 모듈끼리는 공개 입구만: 마케팅 → `research/index.js`·`research/client.js`·`board/index.js`·`board/client.js`,
  비서 → `marketing/index.js`·`board/index.js`, 개선 루프 → `stocktrade/index.js`·`marketwatch/index.js`·각 `client.js` (노트북 프로그램 improve/agent 는 `core/laptop.mjs` → 각 `laptop.mjs`),
  주식 매매 화면 → `improve/client.js` (각 모듈의 `core/` 를 거쳐서).
- 공용 코드가 모듈을 가져오는 곳은 `lib/departments.js` → `marketing/department.js`·`secretary/department.js` (조직도 등록), `app/page.jsx` → `ops/client.js` (노트북 관리 칸)뿐.
  부서 정보의 `ownModule: true` → 공용 직원 코드(`lib/members.js`, `/api/departments`, `/api/members`, `app/dept/[id]`)는 그 부서를 다루지 않는다.
- Next.js 위치(`app/dept/marketing/`, `app/api/marketing/`, `app/research/`, `app/api/research/`, `app/board/`, `app/api/board/`, `app/api/ops/`, `app/dept/secretary/`, `app/api/secretary/`)에는 연결선 한 줄짜리 파일만 둔다.
  (예외: route 파일의 `dynamic`·`maxDuration` 설정 줄)
- `marketwatch/` = 시장 현황판 (수집기·화면·AI 분석·조사 설정). 구조는 `marketwatch/README.md`. 게시판은 `board/index.js` 공개 입구로만.
- `stocktrade/` = 국내 주식 매매 (노트북 프로그램·화면·규칙표·실제 주문). 구조는 `stocktrade/README.md`. 시장 현황판 문서는 읽기만 (컬렉션 이름은 `MARKET_DOCS`).
- `improve/` = 매일 개선 루프 (손실 원인·제안 카드·디지스트). 구조는 `improve/README.md`.
- `cointrade/` = 업비트 코인 매매 (전략 편집 화면·노트북 프로그램·주문). 구조는 `cointrade/README.md`.
- 컬렉션 접두사: 마케팅 `mpc_mkt_`, 시장조사 `mpc_rsh_`, 게시판 `mpc_board_`, 노트북 관리 `mpc_ops_`, 비서 `mpc_sec_`, 시장 현황판 `mpc_mw_`, 국내 주식 매매 `mpc_stk_`, 개선 루프 `mpc_imp_`, 업비트 코인 매매 `mpc_coin_`. 공용 `COL` 에 넣지 않는다.
- Vercel Cron: `vercel.json` → `/api/market/cron/analyze-1·2·3` (시장 현황판 AI 분석, 한국 08:50·12:20·16:20, 2시간 안 재실행 무시),
  `/api/marketing/cron/[job]`. (매일 개선 분석 크론은 12/18 에 없앰 — 노트북 mpc-improve 가 15:40 에 한다) 브리핑 weekly·weekly-2·weekly-3 (월 06·07·08시 한국, 함수 300초 안에서 이어서 진행), 검색어 기록 trends-1·2·3 (매일 09·15·21시).
  보호: `CRON_SECRET` 이 있으면 그 값, 없으면 브리핑은 월요일에만 + 주 1회 잠금, 검색어는 2시간 간격. Hobby 는 크론마다 하루 1번까지.
- 브리핑 시세는 키 없는 공개 데이터: Frankfurter(환율), 업비트·코인게코(코인), 구글 트렌드 RSS(검색어). `COINGECKO_API_KEY` 는 선택.
- 경계 검사 `scripts/check-module-boundaries.mjs` 가 `npm run build` 전(prebuild)에 돈다. 어기면 배포되지 않는다.
  새 모듈을 만들면 이 스크립트의 `MODULES` 에 추가한다.
- 테스트: `npm run test:marketing`, `npm run test:research`, `npm run test:board`, `npm run test:ops`, `npm run test:secretary`, `npm run test:marketwatch`, `npm run test:stocktrade`, `npm run test:improve`

## 다음 할 일
- 투자운영사업부: `docs/PLAN.md` 7장 순서 (판정 성적표로 직원 판정 → 업비트 코인 모의 직원 → 과거 시험으로 손절·수혜주 확인 → 실험 직원 AI 수정 → 실전 후보·소액 실전). 매일 06:00·18:48 예약 세션이 이어서 한다.
- 신사업팀 첫 주 돌려 보기 → 보고서 품질 보고 지시문(`marketing/teams/newbiz/prompts.js`) 다듬기 → 운영팀
- 비서: (완료) 모듈 분리·명령 전달·명령·결과표·일정 → API 크레딧·토큰 비용 보고 (충전액 $8 − 누적 비용, `mpc_ai_budget` 활용) → 매출·비용 장부 → 아침 텔레그램 브리핑
