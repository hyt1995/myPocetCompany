# 내 손안의 회사 — 전체 매뉴얼 (새 채팅은 이 문서부터)

> 마지막 정리: 2026-12-13 (일) 밤. 저장소 `hyt1995/myPocetCompany`, `main` = `740c30f` 기준.
> 이 문서는 **새 채팅이 헤매지 않고 바로 일을 시작**하도록 쓴 것이다. 순서: 목표 → 사업 기획서 → 공통 규칙 → 모듈별 매뉴얼 → 운영 → 새 채팅 시작법.
> 세부 규칙의 최종 기준은 `CLAUDE.md` (매 채팅 자동으로 읽힘)와 각 모듈의 `README.md`. 이 문서와 다르면 코드·`CLAUDE.md` 가 맞다 — 고친 사람이 이 문서도 같이 고친다.

---

## 0. 이 문서를 쓰는 법
- **새 채팅 첫 메시지 예시** (맨 아래 12장에 모듈별 템플릿이 있다):
  > "이 채팅은 `stocktrade/` 담당이야. `docs/MANUAL.md` 의 1·2·3장과 5-2절, `stocktrade/README.md` 를 읽고 시작해. 그 폴더 안에서만 고쳐."
- 한 채팅 = 한 모듈 담당이 원칙. 다른 모듈을 고쳐야 하면 그 모듈 담당 채팅에서 하거나, 사장님께 먼저 묻는다.
- 일을 끝내면: 그 모듈의 `README.md` + `CLAUDE.md` 의 해당 줄 + (구조·규칙이 바뀌었으면) 이 문서의 해당 절을 같이 고친다.

---

## 1. 우리의 목표

**한 문장:** 사장님 혼자 운영하는 "폰 안의 회사"에서, **시장조사로 시장 현황을 파악하고 그걸 바탕으로 주식·코인을 매매해 수익을 낸다.**

1. **지금 최우선 (2026-12-11 사장님 결정):** 시장조사 + 뉴스로 시장 현황을 파악 → 그 결과로 **주식·코인 매매**. 그중 **주식(토스증권) 먼저**.
2. **이번 주 (12/14 월 ~ 12/18 금):** 시장조사 기반 **주식 모의매매 5일 운영**. 그 사이에도 사장님은 언제든 `/stocks` 에서 **실제 주문** 가능.
3. **계속 진화:** 매매 결과(손실 원인)를 보고 **시장조사 설정과 매매 규칙을 계속 고친다.** Claude 가 매일 06:00 스스로 결과를 보고 개선안·코드를 만들되,
   **코드 머지와 전략·시장조사 수정의 최종 결정은 사장님.**
4. **그다음:** 코인 매매도 시장조사와 연결 → 백테스트 → 검증된 전략만 소액 실전.
5. **장기:** 마케팅사업부가 새 사업(국내 + 해외 판매)을 찾고 운영, 비서가 회사 전체를 정리. 수익이 나면 제품화.

**성공의 기준 (솔직하게):** 손실 0 은 불가능. 목표는 ① 같은 이유로 같은 손실을 반복하지 않기, ② 모의 수익률이 근거와 함께 꾸준히 좋아지기,
③ 그중 검증된 전략만 사장님 판단으로 실전에.

---

## 2. 사업 기획서 (지금까지 바뀐 것 반영)

### 2-1. 회사 개요
- **무엇:** AI 부서들이 일하고, 사장님은 폰으로 확인·지시·승인하는 1인 회사 운영 사이트. 지금은 사장님 혼자 쓴다.
- **사장님:** 한국 직장인 + 개발자. 회사에서는 폰으로만 본다. 노트북(Ubuntu 20.04)은 집에서 계속 켜 둔다.
- **일하는 방식:** 사장님이 채팅으로 지시 → Claude 가 기능 브랜치에 만들고 요약 보고 → 사장님이 Vercel 미리보기 확인 후 "머지해" → 노트북 프로그램은 폰의 [노트북 관리 → 업데이트].

### 2-2. 조직도 (부서)
| 부서 | 상태 | 하는 일 | 화면 | 담당 모듈 |
| --- | --- | --- | --- | --- |
| 비서 | 운영 | 사장님 명령을 부서에 전달·결과 정리, 일정. (다음: AI 비용·크레딧 보고, 매출·비용 장부, 아침 텔레그램 브리핑) | `/dept/secretary` | `secretary/` |
| 마케팅사업부 – 신사업팀 | 운영 | 매주 경제 브리핑 → 시장 탐색 → 팀장 지시 → 심층 조사 → 회의 → 주간 보고서. 국내 + 해외 판매(일본·동남아·중국·미국), 교육·레슨 제외 | `/dept/marketing` | `marketing/` (+ `research/`) |
| 마케팅사업부 – 운영팀 | 준비 | 승인된 사업의 SNS·판매 채널 운영 | – | `marketing/` |
| 투자운영사업부 – **시장조사** | 운영 (12/13~) | 코인·주식 시장 현황, 분위기 점수, 오늘의 테마, 지켜볼·피할 종목 | `/market` | `marketwatch/` |
| 투자운영사업부 – **주식 매매팀** | 운영 (12/14~) | 전략마다 직원 1명. 시장조사 기반 모의매매, 사장님 실제 주문 | `/stocks` | `stocktrade/` |
| 투자운영사업부 – 코인 매매팀 | 운영 | 바이낸스 현물. 전략(규칙표) 직원별 모의매매, 실전은 사장님 버튼 | `/dept/investment` | `worker/` + `lib/` |
| 회사 게시판 | 운영 | 부서 보고서(브리핑·주간 보고서·시장 분석·비서 전달 결과)를 회사 전체가 봄 | `/board` | `board/` |
| 노트북 관리 | 운영 | 폰에서 노트북 프로그램 업데이트·켜기·끄기·재시작·에러 보기 | 첫 화면 칸 | `ops/` |

**투자운영사업부 원칙:** 매매 방법(전략) 1개 = 직원 1명. 직원은 많아질 수 있다. 어떤 직원은 시장조사를 쓰고, 어떤 직원은 사장님이 알려 준 차트 전략만 쓴다.

### 2-3. 결정권 (절대 원칙)
1. **실제 돈은 사장님이 누른 서명된 명령으로만** 움직인다. AI·자동 실행은 모의매매만.
2. **코드 머지는 사장님.** Claude 는 기능 브랜치에 push 까지.
3. **전략 수정·시장조사 설정 수정의 최종 결정은 사장님.** 프로그램은 제안 카드([승인]/[거절] 버튼 위, "문제 → 바꿀 내용 → 예상 효과" 설명 아래)를 만든다.
4. 키·비밀값은 Vercel 환경변수와 노트북 `.env`(chmod 600)에만. 코드·GitHub·Firestore·채팅에 절대 넣지 않는다.

### 2-4. 시장조사 → 매매 → 개선 순환 (지금 만드는 핵심)
```
[시장조사] 노트북 수집 (시세·순위·수급·공시·뉴스 본문) → 분위기 점수·후보(프로그램 계산)
          → AI 분석 하루 3번 (퍼플렉시티 검색 + Sonnet): 테마·지켜볼/피할 종목 + 근거
[매매]     직원(전략)별 규칙표로 5분마다 판단 → 모의 체결 (거래마다 "그때 시장조사 상태" 기록)
[개선]     매일 06:00: 어제 거래·손실 원인 분석 → 제안 카드 3종 (전략 수정 / 시장조사 수정 / 개발 필요) → 사장님 승인
          매일 06:00: Claude 개발 세션이 승인된 '개발 필요'·반복 문제를 브랜치에 구현 → 사장님 머지 → [업데이트]
```
- 개선 루프(제안 카드·결과 요약 주소)는 **아직 없다** → `docs/TRADING_PLAN.md` 단계 A (12/14 06:00 세션부터 만든다).

### 2-5. 일정
| 날짜 | 할 일 |
| --- | --- |
| 12/13 (일) | ✅ 시장 현황판·주식 매매·노트북 관리 확장 머지. 노트북 설치 |
| 12/14 (월) | 주식 모의매매 첫날 (09:05~). 06:00 세션: 단계 A (개선 루프) 시작 |
| 12/15~18 | 모의매매 계속 + 개선 루프 완성 + 노트북 오류 수정 |
| 12/18 이후 | 5일 성적 보고 → 실전 후보 전략 판단 (사장님) → 코인 연결·백테스트 |

### 2-6. 비용 구조 (2026-12 기준)
| 항목 | 비용 |
| --- | --- |
| Vercel (Hobby), Firestore (무료 한도: 읽기 5만·쓰기 2만/일, focus-app 과 같이 씀), 토스·DART·KRX·네이버·업비트·바이낸스 공개 시세 | 0원 |
| AI 시장 분석 하루 3번 (Sonnet + 퍼플렉시티) | 약 $0.25~0.45/일 (한 달 $7~13) |
| 마케팅 신사업팀 한 주 | 약 $0.6~1 + 브리핑 |
| 퍼플렉시티 크레딧 | 2026-12-13 $10 충전 (요청 1번 $0.005, `/market` 에 남은 돈 표시) |
| AI 하루 한도 (킬 스위치) | `AI_DAILY_LIMIT_USD` 기본 $2, 넘으면 모든 AI·퍼플렉시티 호출 중지. 첫 화면 [오늘만 +$1] |
| 매일 06:00 개발 세션 | 사장님 Claude 요금제 사용량 (사이트 API 비용 아님) |

---

## 3. 전체 구조

```
 사장님 폰 ──────────────► 사이트 (Next.js on Vercel, GitHub main 자동 배포)
   │  화면·버튼·승인            │  API (비밀번호 guarded), AI 호출 (callClaude → 비용 기록·킬 스위치)
   │                            │  크론: 시장 AI 분석 08:50·12:20·16:20, 마케팅 브리핑 월 06~08시, 검색어 09·15·21시
   │                            ▼
   │                     Firestore (focus-app-76679, 컬렉션 전부 mpc_ 접두사, 모듈별 접두사)
   │                            ▲  리스너 (폴링 없음) · 연결 신호 5분마다
   │                            │
   │                 사장님 노트북 (Ubuntu 20.04, Node 22, pm2)
   │                   mpc-ops     노트북 관리 (폰 버튼 → git pull·재시작)  ops/agent
   │                   mpc-market  시장 현황판 수집                         marketwatch/collector
   │                   mpc-stock   국내 주식 매매 (모의 + 사장님 실제 주문)  stocktrade/worker
   │                   mpc-worker  코인 매매 (바이낸스 현물)                 worker
   │                   (stocklab  주식 테마 연구 도구, 손으로 실행, DB 연결 없음)
   │
   └── Claude 예약 작업 "투자운영사업부 매일 개발 (06:00)" (Anthropic 클라우드, 매번 새 세션)
         docs/TRADING_PLAN.md 를 읽고 다음 단계를 기능 브랜치에 → 폰 알림으로 요약
```
- 바이낸스는 Vercel 에서 막혀(451) 매매·수집은 노트북에서 한다. 토스는 **허용 IP = 노트북 공인 IP** 라서 노트북에서만 부른다.
- Vercel Hobby 크론: 크론마다 하루 1번, 시각은 그 시간대 안에서 늦어질 수 있다.

---

## 4. 공통 규칙 (모든 채팅·모든 모듈)

### 4-1. 개발 흐름
1. `git fetch origin '+refs/heads/*:refs/remotes/origin/*'` 로 최신을 받고, 최신 `main` 에서 `feat/<이름>` 브랜치.
2. 만들고 → 테스트 → 경계 검사 → push → **무엇을 바꿨는지 짧게 요약 보고** → Vercel 미리보기 성공 확인 (`gh api repos/hyt1995/myPocetCompany/commits/<sha>/status`).
3. 사장님 "머지해" → `main` 에 fast-forward 머지·push. **사장님 확인 없이 main 에 넣지 않는다.**
4. 노트북 프로그램이 바뀌었으면: 사장님께 [노트북 관리 → 업데이트] 안내. 새 패키지면 업데이트가 `npm install` 까지 한다.
5. 커밋 메시지 끝에 세션 안내(Co-Authored-By 등)가 주어지면 그대로 붙인다.

### 4-2. 모듈 경계 (가장 중요 — 서로 침범하지 않기)
- 모듈: `marketing/`, `research/`, `board/`, `ops/`, `secretary/`, `marketwatch/`, `stocktrade/`. 각자 화면·API·데이터·지침을 자기 폴더에 가진다.
- **다른 기능을 고칠 때 모듈 폴더는 건드리지 않는다. 모듈을 고칠 때는 그 폴더 안에서만 고친다.**
- 모듈 → 공용 코드(`lib/`, `components/`)는 **그 모듈의 `core/server.js`·`core/client.js` 로만** 가져온다.
- 모듈 → 다른 모듈은 **공개 입구만** (`index.js`, `client.js`). 지금 허용: 마케팅 → research·board, 비서 → marketing·board, 시장 현황판 → board.
- 공용 코드 → 모듈은 딱 세 곳: `lib/departments.js` → `marketing/department.js`·`secretary/department.js`, `app/page.jsx` → `ops/client.js`.
- `app/` 아래 Next.js 위치에는 **연결선 한 줄짜리 파일만** (예외: route 의 `dynamic`·`maxDuration` 줄).
- **데이터 경계:** 컬렉션 접두사가 모듈마다 다르다 (아래 표). 다른 모듈 컬렉션은 **읽기만** 하고, 쓰기는 그 모듈의 공개 함수로만 (`publishPost()` 등).
- 자동 검사: `scripts/check-module-boundaries.mjs` 가 `npm run build` 전에 돈다. 어기면 배포 안 됨. 새 모듈은 이 스크립트 `MODULES` 에 추가.
- 노트북 프로그램 안(`marketwatch/collector`, `stocktrade/worker`)은 같은 모듈 맨 위 공용 파일(`../../protocol.mjs` 등)만 가져온다.

| 모듈 | 컬렉션 접두사 | 쓰는 곳 |
| --- | --- | --- |
| 공용 (코인 매매·직원) | `mpc_departments`, `mpc_members`, `mpc_commands`, `mpc_trades`, `mpc_positions`, `mpc_worker` | `lib/`, `worker/` |
| AI 비용 | `mpc_ai_calls`, `mpc_ai_budget` | `lib/claude.js` 만 |
| 마케팅 | `mpc_mkt_` | `marketing/` |
| 시장조사 프로그램 | `mpc_rsh_` | `research/` |
| 게시판 | `mpc_board_` | `board/` (다른 모듈은 `publishPost()`) |
| 노트북 관리 | `mpc_ops_` | `ops/` |
| 비서 | `mpc_sec_` | `secretary/` |
| 시장 현황판 | `mpc_mw_` | `marketwatch/` (매매 프로그램은 읽기만) |
| 국내 주식 매매 | `mpc_stk_` | `stocktrade/` |

### 4-3. 돈·보안
- 실제 주문 = 사장님 버튼 → 확인창 → `COMMAND_SIGNING_SECRET` HMAC 서명 → 노트북이 서명·만료·실전 스위치(.env)·금액 한도를 **다시** 확인.
- 실전 스위치 기본값은 꺼짐 (`BINANCE_TESTNET=true`, `LIVE_TRADING_ENABLED` 꺼짐, `TOSS_LIVE_ENABLED=false`). **노트북 `.env` 에서만** 바꾼다. 코드 기본값을 켜는 쪽으로 바꾸지 않는다.
- 주문 API 는 실패해도 **다시 보내지 않는다** (중복 주문 방지).
- 바이낸스 키: 출금 OFF, IP 제한. 토스 키: 허용 IP = 노트북 공인 IP.
- 사장님 예전 파이썬 봇 파일(평문 키·하드코딩 Fernet 키)은 절대 커밋하지 않는다.
- GitHub 아이디·비밀번호를 묻지 않는다 (Claude GitHub 앱으로만). 사장님께 키를 채팅으로 보내라고 하지 않는다.
- Firestore 규칙은 지금 열려 있음 (사장님 혼자). **다른 사람이 쓰기 전에 반드시 닫는다.**

### 4-4. AI 비용
- Claude 호출은 **`lib/claude.js` 의 `callClaude()` 하나**로만. 호출마다 `mpc_ai_calls` 기록 + `mpc_ai_budget/{한국 날짜}` 합계 + 킬 스위치.
- Claude 가 아닌 유료 API(퍼플렉시티 등)는 부르기 전 `checkAiBudget()`, 성공 후 `chargeExternal()` 로 같은 장부·한도에.
- 단가는 `lib/pricing.js` 한 곳 (Sonnet 입력 $2·출력 $10 /100만 토큰, Haiku $0.1·$0.5, 웹 검색 $0.01, 퍼플렉시티 $0.005/요청).
- 모델 차등: 자료 정리·단순 작업 `MODELS.cheap`(Haiku), 판단·글 `MODELS.smart`(Sonnet).
- **숫자는 프로그램이 계산하고 AI 는 해석만.** AI 가 쓴 종목·출처는 재료에 있는 것만 남긴다 (검사 코드로).

### 4-5. DB 무료 한도
- 주기적으로 읽는 코드 금지. 노트북 프로그램은 리스너 + 타이머. 화면은 열 때 한 번 읽고, 사장님이 버튼을 누른 뒤에만 결과를 짧게 기다린다.
- 연결 신호는 5분마다 1번 쓰기. 12분 안에 신호가 있으면 '연결됨'.

### 4-6. 노트북 제약
- Ubuntu 20.04, Node 22(nvm), pm2. 파이썬은 기본 python3 **3.8** — 3.9+ 문법·API 금지, 표준 라이브러리만 (`stocklab/`, `marketwatch/collector/py/`).
- 노트북 잠자기 끄기. `pm2 save` + `pm2 startup` 으로 재부팅 자동 시작.
- 이 작업 공간(클라우드)에서는 바깥 API(토스·DART·Firestore 등)를 부를 수 없다 → 가짜 응답 테스트로 확인하고, 실제 확인은 노트북에서. npm 설치도 막혀 있을 수 있다 → `node --test`, `node --check`, `/opt/npm-tools/node_modules/esbuild/bin/esbuild` 로 번들 확인.

### 4-7. 사장님과 말하기
- 한국어, 쉬운 말. 사장님은 폰으로 읽는다: 결론 먼저, 짧게, 할 일은 번호로.
- 모르는 것·확인 못 한 것은 그렇게 말한다. 수익을 약속하지 않는다.
- 화면은 폰 우선, 부서는 이름 적힌 사각형 카드.

---

## 5. 모듈별 매뉴얼

### 5-1. 시장 현황판 `marketwatch/` — 투자운영사업부 시장조사팀
**목적:** 매매 직원들이 쓰는 시장 현황을 만든다. 숫자는 프로그램, 해석은 AI.

**화면 `/market`** (첫 화면·투자운영사업부에서 링크)
- 수집기(노트북) 연결 상태, 키 상태(토스·DART·KRX·뉴스·퍼플렉시티), 마지막 수집 경고. [지금 갱신] [AI 분석 지금]
- AI 분석: 퍼플렉시티 크레딧(충전·쓴 돈·남은 돈·요청 수, [충전 기록]), 한 줄 요약, 국내 주식(테마 TOP5 대장·수혜, 지켜볼/피할 종목), 코인, 오늘 조심할 것, 조사에서 부족했던 점, 근거 링크
- 국내 주식: 분위기 점수, 코스피·코스닥, 외국인·기관 순매수, 후보, 중요 공시, KRX 통계, 뉴스
- 코인: 분위기 점수, BTC, 공포탐욕, 김치프리미엄, BTC 비중, 후보, 급락, 뉴스
- 조사 설정 v{n}: 코인·주식 뉴스 검색어, 본문 읽을 기사 수, 퍼플렉시티 검색어 수, 조사 방향 메모 → 저장하면 새 버전, 수집기가 리스너로 바로 받음

**노트북 수집기 `mpc-market` (`marketwatch/collector`, Node + 파이썬 3.8)**
| 무엇 | 언제 | 어디서 |
| --- | --- | --- |
| 코인: 바이낸스 USDT 24시간(거래대금 상위·급등락), 업비트 원화 상위, 공포탐욕, 코인게코 시총·BTC 비중, 김프, 영문 RSS | 매시 5분 | 공개 API (키 없음) |
| 주식: 지수·전일 대비, 시장 투자자별 순매수, 실시간 거래대금 순위, 하루 상승·하락률 순위, 유의사항, 장 운영일 | 평일 08:30, 09:10~15:10 매시, 16:00 | 토스 Open API (`py/kr_snapshot.py`) |
| 공시: 오늘 중요 공시(실적·증자·CB·거래정지·최대주주 등), 후보 종목 공시 | 주식과 같이 | DART (키 있을 때) |
| KRX: 전 거래일 오른·내린 종목 수, 거래대금·상승률 상위 | 주식과 같이 | KRX Open API (키 있을 때) |
| 뉴스: 설정 검색어 + 급등 종목·코인 이름으로 네이버 뉴스, 앞쪽 기사 본문 최대 1,500자 | 매 수집 | 네이버 키 있으면 공식, 없으면 k-skill 무료 프록시 |
- 토스·DART·KRX 코드는 **day-trader-skill-kr (MIT, 커밋 279c1cb) 의 krcommon 그대로** `collector/vendor/day_trader_kr/` (출처·라이선스 파일 포함). 고칠 땐 그대로 두고 `py/` 에서 감싼다.
- 키가 없으면 그 부분만 null + 화면에 이유. 오류가 나도 나머지는 계속.

**계산 (프로그램, `compute.mjs`)**
- 코인 분위기 0~100 = 공포탐욕 35% + BTC 24h 25% + 상위 코인 중 오른 비율 25% + 전체 시총 24h 15%
- 주식 분위기 0~100 = 지수 변화 35% + 오른 종목 비율 35% (KRX 있으면 전 종목, 없으면 거래대금 상위) + 외국인+기관 순매수 30% (1,000억 = +10점)
- 없는 부분은 빼고 다시 나눈다. 25 미만 매우 나쁨 · 45 미만 나쁨 · 55 이하 보통 · 75 이하 좋음 · 그 위 과열
- 주식 후보 = 하루 상승률 상위 ∩ 실시간 거래대금 상위, 점수 = 등락률 + 거래대금 순위 가산
- 코인 후보 = 거래대금 상위 N(최소 거래대금 이상) 안에서 오른 코인

**AI 분석 (`server/analyze.js`, `brief.mjs`)** — 크론 08:50·12:20·16:20 (2시간 안 재실행 무시) + 버튼
1. 퍼플렉시티 Search: 후보 종목 "○○ 주가 오늘 상승 이유", 코인 "… crypto price today why", 시황 — 검색어 5개 = 요청 1번 $0.005
2. 재료(숫자·공시·뉴스 본문·퍼플렉시티 본문)에 출처 번호(r/d/n/p) → Sonnet 이 JSON 으로: headline, coin{view,watch,avoid}, stock{view,themes,watch,avoid}, risks, research_gaps
3. **검사:** 재료에 없는 종목·출처 번호는 버린다 (`parseBrief`). 매수 추천·목표가 금지.
4. 저장 `mpc_mw_latest/brief` + `mpc_mw_briefs/{날짜_시각}` + 게시판 `market-brief-{날짜}` (같은 날 덮어씀)

**데이터** `mpc_mw_latest/{coin|stock|brief}`, `mpc_mw_snapshots`(갱신 기록 — 손실 원인 분석용), `mpc_mw_briefs`, `mpc_mw_status/{collector|request|perplexity}`, `mpc_mw_settings/{current|v*}`

**키** 노트북 `marketwatch/collector/.env`: Firebase, `TOSS_CLIENT_ID/SECRET`, `DART_API_KEY`, `KRX_API_KEY`, (선택) `NAVER_CLIENT_ID/SECRET`·`NAVER_API_LEGACY`. Vercel: `PERPLEXITY_API_KEY`.

**이 모듈 규칙**
- 할 수 있는 일·못 하는 일·바꿀 수 있는 설정은 `protocol.mjs` 의 `CAPABILITIES` 한 곳. 수집 동작을 바꾸면 같이 고친다.
- 조사 설정 검사는 엄격(`cleanSettings`, 모르는 항목 실패). 설정 변경 = 새 버전 + 이유 기록. 시장조사 수정 제안 카드가 생기면 승인 시 `saveSettings` 로.
- 매매 모듈이 읽는 칸(`mood.score`, `candidates[].symbol/pair/name/price/changePct/warnings`, `brief.stock.watch/avoid`, `brief.coin.watch/avoid`)의 이름을 바꾸면 **매매 모듈이 깨진다** → 바꾸지 말고 더하기만. 바꿔야 하면 `stocktrade/`·`worker` 담당과 같이.
- 테스트 `npm run test:marketwatch` (JS + 파이썬 가짜 토스 응답).

**고도화 방향:** 개별 종목 외국인·기관 수급, 테마 사전(종목↔테마), 뉴스 본문 더 넓게(언론사 원문), 증권사 리포트, 급등 시각 ↔ 뉴스 시각 맞추기(stocklab Q1·Q2 결과 이식), 김프·펀딩비 등 코인 지표.

### 5-2. 국내 주식 매매 `stocktrade/` — 투자운영사업부 주식 매매팀
**목적:** 시장조사 결과로 직원(전략)들이 모의매매, 사장님은 실제 주문.

**화면 `/stocks`**
- 프로그램(노트북) 연결·오늘 개장·마지막 판단·오류, [지금 판단 (모의)], 시장 현황판 링크
- 직원 카드 (모의 수익률 순): 수익률·평가금액·실현 손익·승패·보유·마지막 판단, [자동 모의매매] 켜기/끄기, [전략·거래 보기] → 설명, "프로그램이 실제로 하는 일"(코드가 만든 설명), 안 산 종목과 이유, 최근 거래, **규칙표 고치기(사장님 결정 → 새 버전)**, [모의 장부 새로 시작]
- [+ 직원 추가]: 기본 전략 복사 (꺼진 채 시작)
- 실제 계좌(토스): 매수 가능 금액·보유·손익, [계좌 새로고침], [팔기 채우기], **실제 주문**(종목·매수/매도·수량·시장가/지정가) → 확인창 → 결과, 최근 실제 주문·[취소]

**노트북 `mpc-stock` (`stocktrade/worker`, Node)**
- 장 운영일(토스 장 운영 정보) **09:05~15:15, 5분마다(+20초)** 직원별 판단 (`engine.mjs` `decideTick`).
- 시세: 토스 현재가. 전일 종가가 응답에 없으면 일봉(하루 한 번 기억). 장 전 현황판 숫자로 전일 종가를 거꾸로 구하지 않는다.
- 시장 현황판 `mpc_mw_latest/stock·brief` 를 **리스너로 읽기만**.
- 모의 체결: 살 때 현재가 +0.1%(호가 올림), 팔 때 −0.1%(호가 내림), 수수료 0.015%, 매도세 0.20%, 주 단위.
- 거래마다 `context`(그때 분위기 점수·자료 나이·AI 분석 id) 기록 → 개선 루프 재료.
- 직원을 꺼도 보유 종목의 팔기는 계속한다.
- 실제 주문: 서명·5분 만료·`TOSS_LIVE_ENABLED`·1번 한도 `TOSS_LIVE_MAX_ORDER_KRW` 확인 → 토스 `POST /api/v1/orders` (헤더 `X-Tossinvest-Account` = 계좌 `accountSeq`, clientOrderId = 명령 id) → 4초 간격 최대 6번 상태 확인 → 체결이면 `mpc_stk_trades`(mode live) → 계좌 새로고침. **재전송 없음.**
- `npm run check`: 토스 연결·현재가·장 운영·계좌 읽기 점검.

**주식 규칙표 v1 (`protocol.mjs` 의 `RULE_FIELDS` 한 곳 → 검사 `validateRules`·설명 `describeRules`)**
| 묶음 | 칸 |
| --- | --- |
| universe | `source` market_candidates / market_watch / fixed, `symbols`(fixed 만), `max` 1~10 |
| filters | `stockMoodMin`(null 가능), `minChangePct`·`maxChangePct`, `excludeWarnings`, `excludeAiAvoid`, `requireAiWatch`, `maxDataAgeMin` 15~240 |
| entry | `windowStart`·`windowEnd` (09:00~15:15), `maxNewPerDay` |
| sizing | `perTradeKrw` 10만~5천만, `maxPositions` |
| exit | `takeProfitPct`, `stopLossPct`, `trailingStopPct`(0=안 씀), `closeAt`(09:05~15:15, null 가능), `maxHoldDays`(0 = 단타, closeAt 필수) |
- 모르는 칸·범위 밖·앞뒤 모순이면 저장도 실행도 안 함 (사이트 저장 때·노트북 실행 때 둘 다).

**기본 직원 3명 (모의 자금 각 1,000만 원)**
| | 테마 대장주 단타 | AI 관심종목 스윙 | 강세장 초기 진입 |
| --- | --- | --- | --- |
| 종목 | 후보 위 3 | AI 지켜볼 종목 | 후보 위 5 |
| 분위기 | ≥45 | ≥50 | ≥55 |
| 등락률 | +3~15% | −3~+10% | +1~6% |
| 시간 | 09:10~13:30 | 09:30~14:30 | 09:05~11:00 |
| 금액 | 200만 | 300만 | 250만 |
| 팔기 | +4 / −2.5 / 15:10 정리 | +8 / −4 / 고점 −3 / 3일 | +5 / −2 / 고점 −2 / 1일 |
- 이 숫자들은 **검증 전 출발점**이다. 5일 모의 결과로 고친다.

**데이터** `mpc_stk_members`(+`versions/v*`), `mpc_stk_ledger`, `mpc_stk_positions`, `mpc_stk_trades`, `mpc_stk_commands`(live_order·cancel_order·refresh_account·reset_paper·tick_now), `mpc_stk_account/live`, `mpc_stk_status/worker`

**키** 노트북 `stocktrade/worker/.env`: Firebase, 토스 2개, `COMMAND_SIGNING_SECRET`(실전), `TOSS_LIVE_ENABLED=false`, `TOSS_LIVE_MAX_ORDER_KRW=500000`. Vercel: `COMMAND_SIGNING_SECRET`. 토스 Open API 키에 주문 권한 필요.

**이 모듈 규칙**
- 프로그램이 할 수 있는 일은 `protocol.mjs` `CAPABILITIES`. 동작을 바꾸면 `RULE_FIELDS`·`describeRules`·`CAPABILITIES`·테스트를 같이.
- 직원(전략)은 실제 주문을 내지 않는다. 자동 실전 매매 기능을 만들지 않는다.
- 토스 클라이언트(`worker/src/toss.js`)는 day-trader-skill-kr toss.py 를 Node 로 옮긴 것 (토큰 캐시·호출 간격·401 재발급·GET 만 재시도).
- 확인 못 한 것: 토스 주문·계좌 응답을 실제로 못 받아 봄. `GET /api/v1/orders?status=OPEN` 파라미터 이름 추정. `/api/v1/prices` 전일 종가 칸 이름 추정(없으면 일봉).
- 테스트 `npm run test:stocktrade`.

**고도화 방향:** 개선 루프(단계 A), 분봉 지표 조건(이동평균·거래량 급증·눌림목), 테마 대장주 vs 수혜주 구분 매매, 장 시작 동시호가 대응, 백테스트, 실전 전략 승격 절차(모의 N일·승률 기준 + 사장님 승인).

### 5-3. 코인 매매 `worker/` + `lib/` — 투자운영사업부 코인 매매팀
**목적:** 바이낸스 현물. 직원(전략)별 규칙표로 모의매매, 실전은 사장님 버튼.
- 화면 `/dept/investment`: 직원 목록(모의 수익률 순), [+ 직원 추가], 부서 공통 지침, 노트북 연결 상태, **시장 현황판·국내 주식 매매 링크**.
  직원 화면 탭: 학습(사진·URL·글 → AI 요약 1번) → 전략(버전·승인) → 프로그램(모드, 지금 실행, 모의/실제 매매) → 현황 → 대화·지침.
- 전략 = 규칙표(JSON). 할 수 있는 일 = `lib/capabilities.js` = `worker/src/capabilities.js` (**글자 하나까지 같은 파일, 같이 고친다**, worker 테스트가 확인).
  전략 AI 는 이 설명을 받고 요청이 실행 가능한지 먼저 판단 → 못 하면 '실행 불가'(승인 불가). 엄격 검사(사이트 승인 때·노트북 실행 때).
  `describeRules` = 코드가 만든 "프로그램이 실제로 하는 일".
- 스케줄: `lib/schedule.js` = `worker/src/schedule.js` (같은 파일). 직원별 알람(타이머), 폴링 없음.
- 채팅 확인 카드: 직원은 Claude 도구(`lib/proposals.js`)로 '제안'만. 사장님 [실행] → 명령. 실전은 확인창 + 서명, 30분 지나면 실행 불가.
- 규격 `WORKER_PROTOCOL.md` (바꾸면 문서·`lib/`·`worker/src/` 같이). RSI·이동평균 = 예전 파이썬 GetRSI/GetMA 와 같은 값(테스트).
- 실전: 기본 테스트넷(`BINANCE_TESTNET=true`), 실전 허용 꺼짐 — 노트북 `.env` 에서만. 한 코인은 한 직원만 실전.
- 키 노트북 `worker/.env`: Firebase(**FIREBASE_API_KEY·FIREBASE_APPID 꼭 — 없으면 시작하자마자 종료 → pm2 재시작 반복**), 바이낸스, `COMMAND_SIGNING_SECRET`.
- 사장님 결정: 재시작 반복 시 백오프 같은 worker 재시작 동작은 **바꾸지 않는다**.
- 다음 (`docs/TRADING_PLAN.md` 단계 1): 규칙표에 시장 조건(코인 분위기 점수, 현황판 후보·AI 지켜볼/피할 코인), 거래에 marketContext 기록.

### 5-4. 노트북 관리 `ops/`
**목적:** 회사에서 폰으로 노트북 프로그램 관리 (사장님이 노트북 코드를 직접 고치는 기능은 만들지 않는다 — 사장님 결정).
- 첫 화면 [노트북 관리] 칸 (오류 경계라 여기 오류가 나도 첫 화면 정상). 버튼: 상태 보기 · 업데이트 · 되돌리기 · (main 으로 바꾸기) · 프로그램별 재시작·켜기·끄기·에러 보기.
- 노트북 `mpc-ops` (`ops/agent`): 정해진 버튼만, 명령 서명 확인(`OPS_SIGNING_SECRET`, 없으면 `COMMAND_SIGNING_SECRET`), 5분 만료.
- **업데이트** = `main` 만 ff-only pull (노트북에서 추적 파일을 고쳤으면 거절) → 패키지 바뀐 폴더만 `npm install` → **바뀐 프로그램만 재시작**(`--update-env` 안 씀) → 5초 뒤 상태. 자기 코드가 바뀌면 `node --check` 통과 시에만 스스로 재시작. 되돌리기 = 직전 커밋.
- 관리 대상: 항상 `mpc-worker`·`mpc-market`·`mpc-stock` (`plan.js` `KNOWN_APPS`) + `.env` `MANAGED_APPS` 추가분. 모듈 맨 위 공용 파일이 바뀌어도 그 프로그램 재시작.
- pm2 에 없는 프로그램: 그 폴더 `.env` 가 있으면 [켜기]·[재시작]·[업데이트] 때 `npm install` → `pm2 start npm --name … --cwd … -- start` → `pm2 save`.
- 로그·결과의 비밀값은 `.env` 파일들에서 읽어 가린다 (`SECRET_FILES`).
- 데이터 `mpc_ops_commands`, `mpc_ops_status/agent`. 테스트 `npm run test:ops` (진짜 git + 가짜 pm2/npm).

### 5-5. 비서 `secretary/` (다른 채팅 담당)
- 명령 전달(부서·직원 골라 지시, 한 명령 최대 3번) · 명령·결과표 · 일정(사이트 안 저장, 구글 캘린더 안 씀) · 지침. 전달·정리만, 최종 실행은 사장님.
- 공용 직원 부서는 `lib/memberTask.js` `runMemberTask`, 마케팅은 `marketing/index.js` `askMarketingMember`. 다른 모듈 부서는 그 모듈 공개 입구 + `OWN_MODULE_ADAPTERS`.
- 부서 전달 결과는 게시판(note). 데이터 `mpc_sec_`. 테스트 `npm run test:secretary`. 구조 `secretary/README.md`.
- 다음: **AI 비용·크레딧 보고** (`mpc_ai_budget` 활용, 퍼플렉시티는 `mpc_mw_status/perplexity` 를 시장 현황판 공개 입구로 받아야 함 — 지금은 공개 입구 없음, 만들 때 marketwatch 담당과 같이) → 매출·비용 장부 → 아침 텔레그램 브리핑.
- 참고: `docs/SECRETARY.md` 는 머지 안 된 브랜치 `feat/secretary-handoff` 에만 있고, 비서 모듈 분리 전 내용이라 오래됐다.

### 5-6. 마케팅사업부 `marketing/` + 시장조사 프로그램 `research/` (다른 채팅 담당)
- 신사업팀 주간 업무 6단계: ① 월요일 경제 브리핑 v2(자동, 월 06·07·08시, 11장, 숫자는 프로그램, 팀장 80점 검수 후 게시판) ② 시장 탐색 ③ 팀장 지시(+사장님 지시·수정 지시) ④ 심층 조사 ⑤ 회의(최대 3라운드, 카톡식 회의실에서 사장님 발언 시 최대 5) ⑥ 주간 보고서(매주 필수). 단계마다 [초기화].
- 자료는 Haiku + 웹 검색, 글은 직원 모델. 국내 + 해외 판매, 교육·레슨 제외. 업무 정의 문서: https://claude.ai/artifact/XKFZLd4FKotxQXoN5hRLEA
- `research/` = 네이버 숫자를 재는 고정 프로그램(AI 없음): 검색광고 키워드도구·데이터랩·블로그 수 → 기회 점수, 줄 세우기 기준은 조사마다(`SORT_KEYS`). `/research`.
- 데이터 `mpc_mkt_`, `mpc_rsh_`. 테스트 `npm run test:marketing`, `npm run test:research`. 구조는 각 README.
- **시장 현황판(`/market`)과는 완전히 다른 프로그램**이다 (사업 아이템용 키워드 숫자 vs 매매용 시장 현황).

### 5-7. 회사 게시판 `board/`
- `/board`. 글은 부서 모듈이 `publishPost()` 로만 (같은 id 면 덮어씀). 종류 `POST_KINDS`(briefing, note 등). 화면에서 직접 쓰기 없음.
- 지금 올라오는 것: 경제 브리핑, 주간 보고서, 비서 전달 결과, **시장 현황판 AI 분석**(`market-brief-{날짜}`).

### 5-8. 주식 테마 연구 도구 `stocklab/` (노트북 손 실행)
- 사이트·Firestore 연결 없음. 노트북 SQLite. 키 `stocklab/.env` (한국투자증권 시세, DART, 네이버, 빅카인즈 엑셀).
- 질문: Q1 대장주 급등의 원인 뉴스, Q2 뉴스→+5% 까지 걸린 시간, Q3 수혜주 수익률. `python3 -m stocklab <명령>`, 테스트 `python3 -m unittest discover -s stocklab/tests -t .`
- 결과는 시장 현황판·주식 전략 개선의 근거로 쓸 수 있다 (이식은 marketwatch/stocktrade 담당이 각자 폴더에서).

---

## 6. 노트북 운영 매뉴얼

### 6-1. 프로그램 4개
| pm2 이름 | 폴더 (`.env` 위치) | 처음 설치 |
| --- | --- | --- |
| `mpc-ops` | `ops/agent/` | `npm install` → `.env` → `pm2 start npm --name mpc-ops -- start` |
| `mpc-market` | `marketwatch/collector/` | `npm install` → `.env` → `npm run once` → 폰 [켜기] 또는 `pm2 start npm --name mpc-market -- start` |
| `mpc-stock` | `stocktrade/worker/` | `npm install` → `.env` → `npm run check` → 폰 [켜기] 또는 `pm2 start npm --name mpc-stock -- start` |
| `mpc-worker` | `worker/` | `npm install` → `.env` → `pm2 start npm --name mpc-worker -- start` |
- `.env` 만들기: 그 폴더에서 `cp .env.example .env && chmod 600 .env && nano .env` (Ctrl+O, Enter, Ctrl+X).
- Firebase 두 값(`FIREBASE_API_KEY`, `FIREBASE_APPID`)은 네 `.env` 모두 같은 값.
- 한 번만: `pm2 save` + `pm2 startup`(나오는 sudo 줄 실행). 노트북 잠자기 끄기.
- `mpc-ops` 만 켜져 있으면 나머지는 폰에서 켜기·끄기·재시작·업데이트·에러 보기 가능. `.env` 는 노트북에서만 만든다.

### 6-2. 잘 도는지 보기
- 노트북: `pm2 list` (online, ↺ 재시작 횟수가 계속 늘면 문제) → `pm2 logs <이름> --lines 30 --nostream`
- 폰: [노트북 관리](노트북 연결됨 + 프로그램별 켜짐/꺼짐/오류/아직 안 켬, [상태 보기]) · `/market` 수집기 연결 · `/stocks` 프로그램 연결 · 투자운영사업부 노트북 연결
- 사이트·DB 확인: `/api/health` → `"firestore":"ok"`

### 6-3. 자주 생기는 문제
| 증상 | 원인·해결 |
| --- | --- |
| 재시작 횟수가 계속 늘어남 | `.env` 에 Firebase 값이 없음 (`설정 오류: FIREBASE_API_KEY 가 없어요`). 값 넣고 `pm2 reset <이름> && pm2 restart <이름>` |
| 토스 403 / "허용 IP" | 토스증권 설정 > Open API > 허용 IP 에 `curl https://api.ipify.org` 결과 등록. 집 IP 가 바뀌면 다시 |
| [업데이트] 거절 "노트북에서 고친 파일" | 노트북에서 추적 파일을 고침. `git status` 로 보고 되돌리기(`git checkout -- <파일>`) |
| 화면 "연결 안 됨" | 노트북 꺼짐·잠자기·인터넷 끊김, 또는 그 프로그램 꺼짐 (`pm2 list`) |
| AI 분석 429 | 오늘 AI 한도 초과 → 첫 화면 [오늘만 +$1] 또는 내일 |
| 실제 주문 버튼 꺼짐 | 화면에 이유가 나온다: 노트북 연결, `TOSS_LIVE_ENABLED`, 노트북·Vercel `COMMAND_SIGNING_SECRET` |

---

## 7. 키·환경변수 전체 표
| 이름 | 어디에 | 무엇 |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Vercel | Claude API |
| `APP_PASSCODE` | Vercel | 사이트 비밀번호 (모든 비용·데이터 변경 API 확인) |
| `FIREBASE_API_KEY`, `FIREBASE_APPID` (`FIREBASE_PROJECT_ID`) | Vercel + 노트북 `.env` 4개 | Firestore |
| `AI_DAILY_LIMIT_USD` | Vercel | 하루 AI 한도 (기본 2, 0 = 전부 중지) |
| `CRON_SECRET` | Vercel (선택) | 크론 보호 |
| `COMMAND_SIGNING_SECRET` | Vercel + `worker/.env` + `stocktrade/worker/.env` | 실제 주문 서명 (같은 값) |
| `OPS_SIGNING_SECRET` | Vercel + `ops/agent/.env` | 노트북 관리 버튼 서명 (없으면 COMMAND_SIGNING_SECRET) |
| `PERPLEXITY_API_KEY` | Vercel | 퍼플렉시티 Search |
| `NAVER_SEARCHAD_*` 3개, `NAVER_CLIENT_ID/SECRET`, `NAVER_API_LEGACY` | Vercel (+ 선택 `marketwatch/collector/.env`) | 마케팅 시장조사 / 뉴스 |
| `COINGECKO_API_KEY` | Vercel (선택) | 브리핑 코인 |
| `TOSS_CLIENT_ID/SECRET` | `marketwatch/collector/.env` + `stocktrade/worker/.env` | 토스 (허용 IP = 노트북) |
| `TOSS_LIVE_ENABLED`, `TOSS_LIVE_MAX_ORDER_KRW` | `stocktrade/worker/.env` | 주식 실제 주문 스위치·1번 한도 |
| `DART_API_KEY`, `KRX_API_KEY` | `marketwatch/collector/.env` | 공시·KRX |
| 바이낸스 키, `BINANCE_TESTNET`, `LIVE_TRADING_ENABLED` | `worker/.env` | 코인 실전 |
| `MANAGED_APPS`, `SECRET_FILES`, `PM2_BIN` 등 | `ops/agent/.env` (선택) | 노트북 관리 |
| (예정) `DIGEST_TOKEN` | Vercel | 06:00 개발 세션이 읽을 결과 요약 주소 보호 |

---

## 8. 매일 운영 루틴

| 시각 (한국) | 누가 | 무엇 |
| --- | --- | --- |
| 06:00 | Claude 예약 작업 | `docs/TRADING_PLAN.md` 다음 단계 → 기능 브랜치 → 폰 알림 요약 (승인 없이 자동 실행 설정, 머지는 안 함) |
| 06:00대 | (예정) 사이트 개선 루프 | 어제 결과 → 손실 원인 → 제안 카드 |
| 출근길 | 사장님 | 06:00 요약 확인 → 미리보기 → "머지해" → [노트북 관리 → 업데이트], (예정) 제안 카드 승인/거절 |
| 08:30 / 09:10~15:10 매시 / 16:00 | `mpc-market` | 주식 수집 (코인은 매시 5분, 24시간) |
| 08:50 / 12:20 / 16:20 | 사이트 크론 | AI 시장 분석 → `/market`·게시판 |
| 09:05~15:15 5분마다 | `mpc-stock` | 직원별 모의매매 |
| 아무 때나 | 사장님 | `/market` 보고서, `/stocks` 성적·실제 주문 |

---

## 9. 지금 상태와 다음 할 일 (2026-12-13 밤)
- ✅ main: 시장 현황판, 국내 주식 매매, 노트북 관리 확장, 퍼플렉시티 크레딧 장부
- ✅ 노트북: `mpc-ops` 켜짐, `marketwatch/collector/.env` 작성됨(토스·DART), `stocktrade/worker/.env` 작성 중. KRX 키 없음(null 로 동작)
- ⏳ 확인 필요: `worker/.env` 에 Firebase 값 넣었는지(재시작 25,864회 원인 추정), `pm2 startup` 했는지, 토스 실제 응답
- 다음 (`docs/TRADING_PLAN.md`):
  - 단계 A: 주식 매일 개선 루프 (`improve/` 모듈 예정, `mpc_imp_`): 손실 원인 분류, 제안 카드 3종(버튼 위·설명 아래), 읽기 전용 디지스트 + `DIGEST_TOKEN` → 06:00 예약 작업 설명에 주소 추가
  - 단계 1: 코인 ↔ 시장조사 연결 (capabilities v2)
  - 단계 4: 백테스트
- 기록: `docs/TRADING_LOG.md` (최신이 위)

## 10. 주요 결정 기록
| 날짜 | 결정 |
| --- | --- |
| 11월 | 로그인 없이 비밀번호, 모듈 분리 원칙, AI 하루 한도(킬 스위치), 실전은 사장님 서명 버튼만 |
| 12/7~8 | 노트북 관리(ops) — 정해진 버튼만, 서명 유지(사장님 "그대로 하는 게 낫겠어"). 노트북 코드를 회사에서 직접 고치는 기능은 안 만듦. 주식 연구 도구 이름 `stocklab/` |
| 12/8 | worker 재시작 반복에 백오프 넣지 않음 (사장님 "원하지 않아") |
| 12/10 | 비서 별도 모듈 (다른 채팅) |
| 12/11 | 최우선 = 시장조사 기반 주식·코인 매매. 손실 원인이 정보 부족이면 시장조사 설정도 바꿀 수 있게. 머지·전략 결정은 사장님. 매일 06:00 작업. 코인은 바이낸스 유지 + 업비트 자료 참고 |
| 12/12 | 남의 스킬 활용: day-trader-skill-kr(토스·DART·KRX 코드), k-skill 네이버 뉴스 프록시(검색어가 그 서버로 가는 것 수용). tossctl(비공식, 약관 위험)은 안 씀. 증권사 = 토스증권 |
| 12/13 | 퍼플렉시티 Search 도입($10 충전). **주식 먼저: 토스로 5일 시장조사 기반 모의매매, 중간에 언제든 실제 주문.** 노트북 프로그램 전부 폰에서 관리 |

---

## 11. 새 모듈을 만들 때 체크리스트
1. 폴더 `<모듈>/` + `core/server.js`·`core/client.js` (공용 코드 연결선) + 공개 입구 `client.js`(·`index.js`)
2. `app/` 에 연결선 한 줄 파일만
3. `scripts/check-module-boundaries.mjs` `MODULES` 에 추가 (dir, label, wires, entries)
4. 컬렉션 접두사 `mpc_<짧은이름>_` (공용 `COL` 에 넣지 않음)
5. 순수 로직 분리 + `<모듈>/test/*.test.mjs` + `package.json` `test:<모듈>`
6. 노트북 프로그램이면 `.env.example`, `.gitignore`(`.env`, `data/`, `node_modules/`), ops `KNOWN_APPS`·`SECRET_FILES`
7. `README.md`, `CLAUDE.md`(데이터·모듈·환경변수·테스트 줄), 이 문서 5장에 절 추가

---

## 12. 새 채팅 시작 템플릿
각 채팅의 첫 메시지로 그대로 쓴다. (공통: "저장소 hyt1995/myPocetCompany. `docs/MANUAL.md` 1~4장 먼저 읽기. 그 폴더 안에서만 고치고, 다른 모듈이 필요하면 공개 입구로만, 바꿔야 하면 나한테 먼저 물어봐.")

- **시장조사 (marketwatch)**: "이 채팅은 시장 현황판 `marketwatch/` 담당. MANUAL 5-1, `marketwatch/README.md`, `docs/TRADING_PLAN.md` 읽고 시작. 매매 모듈이 읽는 칸 이름은 바꾸지 마."
- **주식 매매 (stocktrade)**: "이 채팅은 국내 주식 매매 `stocktrade/` 담당. MANUAL 5-2, `stocktrade/README.md`, `docs/TRADING_PLAN.md`·`TRADING_LOG.md` 읽고 시작. 실전 기본값은 꺼진 채로."
- **개선 루프 (improve, 예정)**: "이 채팅은 매일 개선 루프 `improve/` 담당. MANUAL 2-4·5-1·5-2, `docs/TRADING_PLAN.md` 단계 A 읽고 시작. 제안 카드는 버튼 위·설명 아래, 승인은 사장님."
- **코인 매매 (worker)**: "이 채팅은 코인 매매 `worker/`·`lib/` 투자 부분 담당. MANUAL 5-3, `WORKER_PROTOCOL.md`, `worker/README.md` 읽고 시작. capabilities 두 파일은 같이."
- **노트북 관리 (ops)**: "이 채팅은 `ops/` 담당. MANUAL 5-4·6장, `ops/README.md` 읽고 시작. 버튼은 정해진 것만."
- **비서 (secretary)**: "이 채팅은 `secretary/` 담당. MANUAL 5-5, `secretary/README.md` 읽고 시작. 다음 할 일은 AI 비용·크레딧 보고."
- **마케팅 (marketing/research)**: "이 채팅은 `marketing/`(+`research/`) 담당. MANUAL 5-6, 두 README 읽고 시작."
- **게시판 (board)**: "이 채팅은 `board/` 담당. MANUAL 5-7, `board/README.md`."
