# 노트북 관리 모듈 (`ops/`)

사이트 첫 화면의 **[노트북 관리]** 칸에서 버튼으로 노트북 프로그램을 관리한다.
흐름: 사장님 지시 → Claude 가 코드 수정 → `main` 머지 → 폰에서 **[업데이트]** → 노트북이 `git pull` → 바뀐 프로그램만 재시작.

다른 기능과 섞이지 않게 분리했다 (`scripts/check-module-boundaries.mjs`).
- 첫 화면은 `ops/client.js` 하나만 가져오고, 칸 전체가 오류 경계로 감싸져 있어서 이 칸에서 오류가 나도 첫 화면의 다른 부분은 정상이다.
- 칸을 **[열기]** 해야 데이터를 읽는다. 첫 화면을 여는 것만으로는 DB 를 읽지 않는다.
- 노트북 관리 프로그램(`mpc-ops`)은 매매 프로그램(`mpc-worker`)과 **따로 도는 pm2 프로그램**이다. 매매 프로그램이 죽어도 버튼은 동작한다.

| 위치 | 내용 |
| --- | --- |
| `protocol.mjs` | 사이트·노트북 공통 약속: 버튼 목록(`ACTIONS`), 요청 검사, 서명 문자열, 로그 비밀 가리기 |
| `signing.mjs` | 명령 서명·확인 (HMAC-SHA256). 서버·노트북 전용 |
| `client.js` | **화면용 공개 입구** — `OpsSection` (첫 화면이 가져옴) |
| `ui/` | `OpsSection`(접기·오류 경계·비밀번호), `OpsPanel`(버튼·결과) |
| `server/commands.js` | 서명된 명령 만들기, 결과·노트북 상태 읽기 |
| `api/handlers.js` | `/api/ops` (GET 상태, POST 버튼), `/api/ops/[commandId]` (GET 결과) |
| `core/` | 공용 코드와의 연결선 |
| `agent/` | **노트북에서 도는 관리 프로그램** (pm2 `mpc-ops`) |
| `test/` | 진짜 git 저장소 + 가짜 pm2·npm 으로 버튼 동작 시험 (`npm run test:ops`) |

## 버튼 (정해진 것만. 명령어 직접 입력 기능은 없다)

| 버튼 | 노트북에서 하는 일 |
| --- | --- |
| 상태 보기 | 브랜치·버전, GitHub main 에 새 버전이 있는지, 직접 고친 파일, 프로그램 상태(pm2) |
| 업데이트 | `git fetch` → `git merge --ff-only origin/main` → 패키지가 바뀐 프로그램만 `npm install` → **바뀐 프로그램만** `pm2 restart` → 5초 뒤 상태 확인 |
| 되돌리기 | 마지막 업데이트 전 버전으로 (`git reset --hard 이전커밋`) → 바뀐 프로그램 재시작 |
| main 으로 바꾸기 | 노트북이 다른 브랜치에 있을 때만 보임 |
| 재시작 / 켜기 / 끄기 | `pm2 restart / start / stop` (관리 대상 프로그램만) |
| 에러 보기 | pm2 에러 로그 최근 100줄 + 일반 로그 30줄 (키처럼 보이는 값은 가림) |

- 업데이트는 **`main` 만** 받는다 (사장님이 컨펌한 코드). 노트북에서 추적 중인 파일을 직접 고쳤으면 업데이트를 멈춘다.
- 관리 프로그램 자기 코드(`ops/agent/`, `protocol.mjs`, `signing.mjs`)가 바뀌면 **문법 검사 통과 시에만** 스스로 재시작한다 (pm2 가 다시 켬). 실패하면 예전 코드로 계속 돈다.
- 재시작할 때 `--update-env` 를 쓰지 않는다. 관리 프로그램의 환경변수가 매매 프로그램 `.env` 를 덮어쓰지 않게.

## 안전장치
- 사이트 비밀번호(`guarded`) + **명령 서명** (키는 실제 주문과 같은 `COMMAND_SIGNING_SECRET` 하나. 예전에 넣은 `OPS_SIGNING_SECRET` 이 있으면 그 값이 먼저 쓰인다 — 지울 땐 Vercel·노트북 양쪽 같이). Firestore 규칙이 열려 있어도 서명 없는 명령은 노트북이 거절한다.
- 5분 지난 명령 거절. 한 번에 하나씩. 셸을 거치지 않고(`execFile`) 정해진 인자만 넘긴다.
- 결과를 Firestore 에 쓰기 전에 노트북 `.env` 의 값과 키처럼 보이는 문자열을 `***` 로 가린다.
- 실전 매매 허용·한도는 버튼으로 못 바꾼다 (노트북 `worker/.env` 에서만).

## Firestore
- `mpc_ops_commands/{id}` — `action, args{app}, status(pending→running→done|failed|rejected), createdAt, expiresAt, signature, result{ok, summary, output}`
- `mpc_ops_status/agent` — 5분마다 연결 신호 + 브랜치·버전·프로그램 상태
- 사이트는 칸을 열 때 1번(상태 + 최근 5개), 버튼을 누른 뒤 결과가 나올 때까지만 3초마다 읽는다 (최대 1.5분, 업데이트류 6분).

## 노트북 설치 (처음 한 번)

```bash
cd ~/myPocetCompany
git checkout main && git pull           # (지금 다른 브랜치면 먼저 main 으로)
cd ops/agent
npm install
cp .env.example .env && chmod 600 .env
nano .env                               # FIREBASE_*, COMMAND_SIGNING_SECRET (Vercel 과 같은 값)
pm2 start npm --name mpc-ops -- start
pm2 save
pm2 startup                             # 처음 한 번, 화면에 나오는 sudo 명령 실행 (재부팅 후 자동 시작)
pm2 logs mpc-ops --lines 20             # '노트북 관리 프로그램 시작' 이 보이면 OK
```

Vercel 에는 이미 실제 주문용 `COMMAND_SIGNING_SECRET` 이 있으니 같은 값을 노트북 `.env` 에 넣으면 끝 (새 키를 만들지 않는다).
처음이라 둘 다 없으면: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 로 만들어 Vercel·노트북 `.env` 들에 같은 값.

### 관리 프로그램이 죽었을 때
버튼이 안 되면 노트북에서 직접: `pm2 logs mpc-ops` 로 오류 확인 → `cd ~/myPocetCompany && git pull && pm2 restart mpc-ops`.

## 관리하는 프로그램 (2026-12-13~, mpc-improve 는 12-18~)
코인 매매 `mpc-worker`(worker/), 시장 현황판 수집 `mpc-market`(marketwatch/collector/), 주식 매매 `mpc-stock`(stocktrade/worker/),
매일 개선 루프 `mpc-improve`(improve/agent/) 는 `.env` 에 안 적어도 항상 관리한다 (`plan.js` 의 `KNOWN_APPS`, `.env` `MANAGED_APPS` 는 더하기만).
- [업데이트]: 바뀐 프로그램만 재시작. 모듈 맨 위 공용 파일(예: `marketwatch/compute.mjs`, `stocktrade/engine.mjs`)이 바뀌어도 그 모듈 프로그램을 재시작한다.
  다른 모듈의 노트북 공개 입구를 쓰는 프로그램은 `APP_DEPS` 에 적은 파일이 바뀌어도 재시작한다 (mpc-improve: `improve/core/laptop.mjs`, `stocktrade/laptop.mjs`·그 안 파일, `marketwatch/laptop.mjs`·`protocol.mjs`).
- pm2 에 아직 없는 프로그램: 그 폴더에 `.env` 가 있으면 [켜기]·[재시작]·[업데이트] 때 처음 켠다 (`npm install` → `pm2 start npm --name … --cwd … -- start` → `pm2 save`). `.env` 가 없으면 안내만 한다.

## package-lock.json (2026-12-23)
- 노트북에서 `npm install` 을 하면 npm 버전 차이로 `package-lock.json` 이 다시 써질 수 있어요. 이건 사람이 고친 게 아니라서
  [업데이트]·[되돌리기]·[main 으로 바꾸기] 는 **내용만 바뀐 package-lock.json 을 GitHub 버전으로 되돌리고 계속** 해요 (설치된 패키지는 그대로).
- 관리 프로그램이 직접 npm install 한 뒤에도 그 폴더의 package-lock.json 을 되돌려서 다음 업데이트가 막히지 않게 해요.
- 다른 추적 파일을 노트북에서 고쳤으면 지금처럼 멈춰요.
