# 비서 모듈 (`secretary/`)

사장님이 직접 알아보거나 부서 화면에 들어가지 않아도 되게, 명령을 받아 **부서에 전달하고 결과를 정리**한다. 일정도 관리한다.
비서는 전달·정리만 한다. 매매 주문·프로그램 켜고 끄기 같은 **최종 실행은 사장님**이 각 화면의 버튼으로 한다.

다른 부서를 고쳐도 이 폴더는 바뀌지 않고, 이 폴더를 고쳐도 다른 부서는 바뀌지 않게 나눠 두었다 (`scripts/check-module-boundaries.mjs`).

## 하는 일
| 기능 | 내용 |
| --- | --- |
| 명령 전달 | "투자부에 전략 점검시켜" → 비서(AI)가 맞는 부서·직원을 골라 지시문을 쓰고, 프로그램이 전달해 답을 받아 온다. 한 명령에 최대 3번 |
| 명령·결과표 | 명령 1개 = 기록 1개 (명령 · 비서 답 · 부서별 답 전문 · 출처 · 비용 · 상태). 비서 화면 [명령·결과표] 탭 |
| 회사 게시판 | 부서에 전달한 명령은 결과를 게시판에 글(종류 `note`, id `secretary-{명령 id}`)로 올린다. 일정·잡담은 안 올린다 |
| 일정 | 사이트 안에 저장 (구글 캘린더 안 씀). 비서에게 말로 시키거나 [일정] 탭에서 직접 추가·수정·완료·삭제 |
| 지침 | 성격·말투·모델은 [지침] 탭에서 고친다. 일하는 규칙(전달·일정·실행 금지)은 `prompts.js` 의 `WORK_RULES` (화면에서 못 고침) |

### 부서별 전달 방법 (`server/directory.js`)
- **공용 직원 부서** (투자운영사업부 등, `ownModule` 아님): 직원 화면의 업무 채팅과 같은 함수 `runMemberTask` (`lib/memberTask.js`).
  `[비서 전달]` 이 붙은 지시가 그 직원 대화·결과물에도 남는다. 매매 지시면 직원이 확인 카드를 만들고, 실행은 사장님이 직원 화면에서.
  새 공용 부서를 만들면 자동으로 연결된다.
- **마케팅사업부**: 마케팅 공개 입구 `marketing/index.js` 의 `askMarketingMember` — 직원 한 명이 한 번 답한다 (웹 검색 최대 3번).
  주간 업무 단계는 건드리지 않는다 (필요하면 직원이 신사업팀 화면에서 할 단계를 알려 준다).
- **다른 모듈 부서**: 그 모듈에 공개 입구를 만들고 `OWN_MODULE_ADAPTERS` 에 한 줄 추가.

### 한 명령 처리 순서 (`server/turn.js`)
1. 명령 기록을 '진행 중'으로 먼저 저장 (중간에 실패해도 표에 남는다)
2. 비서(AI) 한 번: 지침 + 오늘·달력(날짜·요일은 프로그램이 계산) + 부서·직원 목록 + 다가오는 30일 일정 + 최근 명령 6개 → 도구 고르기
3. 프로그램이 도구 실행: 부서 전달, 일정 추가·수정·삭제. 날짜·시각 형식이 틀리면 저장하지 않는다 (엄격)
4. 비서 답 = 비서가 쓴 한두 줄 + 프로그램이 붙인 결과. 비용 = 비서 + 부서 직원 합계
5. 부서에 전달했으면 게시판에 올리고 기록 저장

AI 호출은 전부 `callClaude()` → 비용 기록·하루 한도(킬 스위치)가 그대로 적용된다. 비서 기본 모델은 Haiku.

## 폴더
| 위치 | 내용 |
| --- | --- |
| `department.js` | 조직도에 보이는 비서 정보. 공용 코드(`lib/departments.js`)가 가져가는 유일한 파일 |
| `fields.js` | 순수 로직: 컬렉션 이름, 한국 날짜·달력, 일정 값 검사, 명령 상태, 예전 대화 묶기, 게시판 글 만들기 |
| `prompts.js` | 기본 지침, 일하는 규칙, 도구 정의, 지침 조립 (순수) |
| `core/server.js`, `core/client.js` | **공용 코드·다른 모듈과의 연결선.** callClaude·guarded·requireDb, 공용 직원(`listMembers`·`runMemberTask`), 마케팅·게시판 공개 입구 |
| `server/` | `turn.js`(명령 처리), `directory.js`(부서 연결), `commands.js`, `schedule.js`, `settings.js`(지침 + 예전 비서 옮기기) |
| `api/` | API 처리 함수 |
| `ui/` | 비서 화면: 대화 · 명령·결과표 · 일정 · 지침 |
| `test/` | 순수 로직 테스트 (`npm run test:secretary`) |

Next.js 위치에는 **연결선 한 줄짜리 파일**만 있다.
- `app/dept/secretary/page.jsx` → `ui/SecretaryPage.jsx`
- `app/api/secretary` (POST, 첫 화면 비서 카드 빠른 질문 — 비밀번호를 본문으로 받음) → `api/quick.js`
- `app/api/secretary/chat` (POST) → `api/chat.js`
- `app/api/secretary/commands` (GET) → `api/commands.js`
- `app/api/secretary/schedule` (GET ?from=&to=, POST), `schedule/[itemId]` (PATCH, DELETE) → `api/schedule.js`
- `app/api/secretary/settings` (GET, PUT) → `api/settings.js`

## 데이터 (Firestore, 전부 `mpc_sec_`)
- `mpc_sec_settings/main` — systemPrompt, model, migratedAt, migratedCount
- `mpc_sec_commands/{명령 id}` — text, at, status(running/done/partial/failed), reply, actions[], costUsd, model, sources, error, source(office/home/legacy), boardPostId, doneAt
  - actions: `{ type: 'relay', department, departmentName, memberId, memberName, instruction, status, reply, error, link, costUsd, sources }`
    / `{ type: 'schedule', op: add|update|delete, itemId, summary, status, error }`
- `mpc_sec_schedule/{id}` — title, date(YYYY-MM-DD), time·endTime(HH:MM 또는 null), memo, done, source(chat/screen), createdAt, updatedAt

읽기: 화면을 열 때 명령 50개, 일정은 고른 기간만. 명령 1개에 일정 30일치 + 명령 7개 + 부서 직원 목록. 주기적으로 읽지 않는다 (폴링 없음).

### 예전 비서에서 옮긴 것 (처음 열 때 한 번)
- 지침·모델: `mpc_members/secretary-1` (고친 적 없는 예전 기본 지침이면 새 기본 지침). 부서 공통 지침이 있으면 앞에 붙인다.
- 대화: `mpc_members/secretary-1/messages` 최근 200개 → 명령 기록 `legacy-{메시지 id}` (표에 '예전 대화'로 보임)
- 원본은 지우지 않는다.

## 경계 규칙 (빌드 전에 자동 검사)
1. `secretary/` 안의 파일은 `secretary/` 안의 파일만 가져온다. 바깥은 `secretary/core/` 로만.
2. 다른 모듈은 공개 입구만: `marketing/index.js`, `board/index.js`.
3. 공용 코드는 비서 코드를 가져오지 않는다. 예외: `lib/departments.js` → `secretary/department.js`.

## 다음에 붙일 것
AI 비용·크레딧 보고 → 매출·비용 장부 → 아침 브리핑·예외 알림(텔레그램) → 간편 모드
