# marketwatch/ — 시장 현황판 (투자운영사업부 시장조사)

시장조사 결과를 가지고 코인·주식 매매 직원들이 일한다. 이 모듈은 그 **시장조사**를 맡는다.
숫자(분위기 점수·등락률·거래대금·후보)는 프로그램이 계산하고, AI 는 "왜 오르는지·무엇을 볼지"만 쓴다.

```
노트북 수집기 mpc-market (marketwatch/collector)          사이트 (Vercel)
  코인: 바이낸스·업비트·공포탐욕·코인게코·김프 ── 1시간 ──┐
  주식: 토스증권(지수·수급·순위·유의) + DART + KRX ─ 장 전·장중·장 후 ─┤→ Firestore mpc_mw_latest/*
        + 장중 빠른 갱신 10분 (토스·후보 뉴스만, AI 없음) ──────────┤
  뉴스: 네이버 뉴스(검색어 + 급등 종목 이름) + 본문 ────────┘         │
                                                                     ▼
                                    /market 화면 ← AI 분석 (퍼플렉시티 검색 + Sonnet) 하루 3번 + 버튼
                                                     → mpc_mw_latest/brief, 회사 게시판
                                    매매 직원 (다음 단계): 분위기 점수·후보·피할 종목을 전략 조건으로
```

## 파일
| 파일 | 내용 |
| --- | --- |
| `protocol.mjs` | 컬렉션 이름, 조사 설정 기본값·검사(`cleanSettings`, 엄격), 수집기가 할 수 있는 일(`CAPABILITIES`) |
| `compute.mjs` | 분위기 점수, 코인·주식 후보, 김프, 시간표(`nextRunAt`), 기사 본문·RSS·뉴스 정리 (순수 함수) |
| `brief.mjs` | AI 재료 만들기(출처 번호), AI 결과 검사(재료에 없는 종목 버림), 게시판 글 (순수 함수) |
| `server/` | 화면 데이터·갱신 요청·조사 설정 저장(`data.js`), 퍼플렉시티(`perplexity.js`), AI 분석(`analyze.js`) |
| `api/` | `/api/market` 핸들러, `/api/market/cron/[job]` 크론 |
| `ui/` | `/market` 화면 |
| `collector/` | 노트북 수집기 (Node + 파이썬). `vendor/day_trader_kr` = day-trader-skill-kr(MIT) 의 토스·DART·KRX 코드 그대로 |
| `test/` | `npm run test:marketwatch` (JS + 파이썬) |

## 장중 빠른 갱신 (2026-12-17)
- 조사 설정 `stock.intradayEveryMin` (기본 10분, 0 = 끔): 09:20~15:20 사이 매시 10분 전체 갱신 사이사이에 `kr_snapshot.py --fast`
  (토스 지수·수급·순위·유의사항만) + 후보 종목 뉴스. 공시·KRX 는 마지막 전체 갱신 것. `mpc_mw_latest/stock` 의 `mode`('fast'|'full')·`fullAt`.
  순위를 못 받으면 이전 자료를 덮어쓰지 않는다. 휴장일이면 아무것도 안 함.
- 후보마다 `firstSeenAt` (오늘 장중 처음 후보가 된 시각, 수집기 메모리 — 다시 켜면 그때부터).
- 뉴스 하루 장부 `collector/src/newsbook.js`: 같은 후보는 30분 안에 다시 검색 안 함(새 후보는 바로), 설정 검색어는 전체 갱신 때만,
  본문은 기사마다 한 번만 시도, 기사마다 `seenAt`(수집기가 처음 본 시각).
- 본문 읽기: 네이버 뉴스 주소 → 실패하면 언론사 원문 주소, 글자 인코딩(EUC-KR 등) 확인, 언론사 CMS 본문 영역 여러 개.
  언론사별 성공·실패(이유: http 403·시간 초과·본문 못 찾음) 하루 기록 → `mpc_mw_status/collector.newsBody`, `/market` 수집기 칸, 개선 루프 디지스트.
- AI 분석 재료의 기사 본문은 16건까지 (후보 뉴스 먼저) — 본문이 늘어도 비용이 예전과 비슷하게.

## Firestore (`mpc_mw_`)
`latest/{coin|stock|brief}`, `snapshots/*` (갱신 기록), `briefs/*` (AI 분석 기록), `status/{collector|request}`, `settings/{current|v1..}`.

## 퍼플렉시티 크레딧
`mpc_mw_status/perplexity`: 충전 기록(`credits`, 첫 기록 2026-12-13 $10) + 쓴 돈(`spentUsd`, 요청마다 +$0.005)·요청 수. `/market` AI 분석 칸에 남은 돈이 보이고, 새로 충전하면 화면에서 기록한다.

## 비용
- 수집기: 무료 (공개 API·본인 키). Firestore 쓰기 하루 약 100번 + 장중 빠른 갱신 하루 약 31번 × 3 (최신·기록·상태).
- AI 분석 1번: 퍼플렉시티 2요청($0.01) + Sonnet 약 $0.06~0.14 (재료가 많을 때 입력 3~5만 토큰). 하루 3번(주말 포함) ≈ $0.2~0.45. 회사 AI 하루 한도(킬 스위치)에 같이 들어간다.

## 노트북 설치 (처음 한 번)
```bash
cd ~/myPocetCompany && git pull
cd marketwatch/collector
npm install
cp .env.example .env && chmod 600 .env   # Firebase(worker/.env 와 같은 값), 토스·DART·KRX 키 넣기 (없는 키는 비워 둬도 됨)
npm run once                              # 한 번 모아 보기 (점검)
pm2 start npm --name mpc-market -- start
pm2 save
```
노트북 관리 버튼으로도 켜고 끄려면 `ops/agent/.env` 의 `MANAGED_APPS=mpc-worker:worker,mpc-market:marketwatch/collector` 후 `pm2 restart mpc-ops`.

## 키
- 노트북 `marketwatch/collector/.env`: `TOSS_CLIENT_ID`·`TOSS_CLIENT_SECRET` (허용 IP = 노트북 공인 IP), `DART_API_KEY`, `KRX_API_KEY`, (선택) `NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`
- Vercel: `PERPLEXITY_API_KEY`
- 키가 없으면 그 부분만 null 로 두고 화면에 "키 없음"으로 보인다 (오류 아님).

## 공개 입구
- `client.js` (화면 링크), `index.js` (서버: 조사 설정 읽기·새 버전, 최신 문서, 수집기 상태 — 개선 루프 `improve/` 가 쓴다).
  `laptop.mjs` (노트북 프로그램용, Firebase 없음: 조사 설정·수집기 상태 문서 모양 — 노트북 mpc-improve 가 `improve/core/laptop.mjs` 로 읽기만).

## 뉴스 속보 (2026-12-23, `newsflash.mjs` · `collector/src/flash.js` · `collector/py/corp_names.py`)
- 장 운영일 08:30~15:10, `stock.flashEveryMin`(기본 3분)마다 속보형 검색어(특징주·단독·공급계약·수주·품목허가·임상·최대 실적·흑자전환·인수·기술이전·상한가·급등·유상증자)를 **최신순**으로 검색.
  처음 본 기사만 → 제목에서 상장 종목 이름(DART 고유번호 파일, 하루 1번 `collector/data/corp_names.json`) + 호재/악재·강도(규칙, AI 안 씀).
- 종목별 신호(첫 보도 시각·제목·강도·그날 악재 여부)를 `mpc_mw_latest/news` 에 쓴다 (새 신호가 생길 때만). 주식 매매 `news_flash` 직원이 읽는다.
- 네이버 키가 없으면(무료 프록시) 10분마다·검색어 6개로 줄인다 → **빠르게 하려면 `collector/.env` 에 NAVER_CLIENT_ID·SECRET** (하루 2.5만 번 한도, 3분마다 14개 ≈ 1,900번).
- 이름 찾기 한계: 제목에 종목 이름이 그대로 있어야 함. 흔한 두 글자 이름(대상 등)은 빼 둠(`AMBIGUOUS`). 잘못 산 게 보이면 거기에 더한다.
