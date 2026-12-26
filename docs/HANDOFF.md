# 새 채팅 작업 매뉴얼 (투자운영사업부 개발, 2026-12-25)

새 채팅에서 이 저장소 작업을 이어받을 때 이 순서대로 하면 된다. "무엇을 왜"는 `docs/PLAN.md`.

## 0. 새 채팅에 붙여 넣을 첫 메시지
```
너는 내 1인 회사 "내 손안의 회사"의 투자운영사업부 매매 프로그램 개발자야.
저장소 hyt1995/myPocetCompany 를 push 권한으로 붙여서 clone 하고,
docs/HANDOFF.md → docs/PLAN.md → docs/DIRECTIVE.md → CLAUDE.md → docs/TRADING_LOG.md 맨 위 순서로 읽어.
그다음 디지스트 https://my-pocet-company.vercel.app/api/improve/digest 를 WebFetch 로 읽고,
지금 상태와 오늘 할 일 1개를 결론부터 짧게 말해줘. 코드는 내가 하라고 하기 전엔 고치지 마.
```

## 1. 읽는 순서와 각 문서의 역할
| 문서 | 역할 |
|---|---|
| `docs/PLAN.md` | 목표·원칙·직원 표·지금 숫자·열린 문제·다음 순서 (기획서) |
| `docs/DIRECTIVE.md` | 경영감독 지시서 (12/21 최종본 + 12/22 #10). **TRADING_PLAN 보다 우선** |
| `CLAUDE.md` | 저장소 전체 규칙: 스택, 환경변수, 모듈 경계, 데이터 구조, 금지 사항 |
| `docs/TRADING_LOG.md` | 개발 기록 (최신이 위). 맨 위 기록의 브랜치가 머지 대기인지 먼저 본다 |
| `docs/TRADING_PLAN.md` | 예전 단계 계획 (참고용) |
| 모듈 README | `stocktrade/`·`marketwatch/`·`improve/`·`ops/`·`stocklab/`·`cointrade/` 각 폴더의 README.md — 구조·명령·한계 |
| 디지스트 | 매일 05:50·18:40 갱신. 직원별 오늘 거래·막은 이유·판정·과거 시험·노트북 오류 |

## 2. 일하는 순서 (예약 세션과 같음)
1. 디지스트·TRADING_LOG 먼저. 못 읽으면 개발하지 말고 "못 읽음 + 실제 오류"만 보고.
2. 숫자로 '돈을 가장 크게 막는 문제' 1개를 고르고 이유를 숫자로.
3. **열린 브랜치 1개 원칙**: main 에 안 들어간 기능 브랜치(TRADING_LOG 맨 위)가 있으면 그 위에서. 없으면 최신 main 에서 `feat/trading-<이름>`.
4. 개발: 새 직원은 `stocktrade/protocol.mjs` 의 `PRESETS` + `ROSTER_ADDITIONS`(켠 채 자동 등록). 규칙표 칸을 늘리면 `validateRules`·`describeRules`·`CAPABILITIES`·테스트를 같이.
   이미 있는 직원 규칙을 바꿀 땐 `RULE_PATCHES`(한 번만, 새 버전, 이유 기록) — 사장님 지시가 있을 때만.
5. 확인: `node scripts/check-module-boundaries.mjs` + 관련 `npm run test:*` (+ `cd worker && npm test`, `python3 -m unittest discover -s stocklab/tests -t .`).
6. TRADING_LOG 맨 위에 기록(본 숫자·바꾼 것·이유·효과 재는 법·사장님 할 일·확인 못 한 위험) → 커밋 → push → Vercel 미리보기 성공 확인.
7. 보고(폰용, 결론 먼저): ① 어떤 숫자를 보고 무엇을 했나 ② 효과를 어떻게 잴 건가 ③ 머지 대기 목록 ④ 사장님 할 일 ⑤ 확인 못 한 위험.
8. **main 머지는 사장님이 "머지해" 할 때만.** 머지는 fast-forward 로 `git push origin <브랜치>:refs/heads/main`.

## 3. 배포와 노트북 반영
- main 에 push → Vercel 실제 사이트 자동 배포 (2~3분). 브랜치 push → 미리보기.
- **미리보기 사이트에서 `/stocks` 를 열지 않는다** — 미리보기도 실제 Firestore 를 써서, 머지 전에 직원이 생기거나 규칙 패치가 들어간다.
- 노트북 프로그램 코드는 사장님이 첫 화면 **노트북 관리 → [업데이트]** 를 눌러야 바뀐다 (main 만 ff pull, 바뀐 프로그램만 재시작).
- **규칙표 형식을 바꾸는 변경은 노트북 업데이트 전까지 위험하다**: 사이트(새 규칙)와 노트북(옛 검사)이 어긋나면 노트북이 그 직원을 '규칙표 검사 실패'로 멈춘다.
  → 머지 직후 사장님께 [업데이트]를 바로 누르라고 말한다 (장중이면 더 급함).
- 새 직원·규칙 패치는 머지 후 실제 사이트 `/stocks` 를 한 번 열 때 생긴다.

## 4. 사장님이 노트북에서 하는 일 (자주 묻는 것)
| 일 | 방법 |
|---|---|
| 코드 반영 | 노트북 관리 [업데이트] (재시작은 자동) |
| 키 넣기 | 각 폴더 `.env` (GitHub 에 안 올라감): 수집기 `marketwatch/collector/.env`(토스·DART·KRX·NAVER), 주식 `stocktrade/worker/.env`(토스·실전 스위치), 코인 `cointrade/worker/.env`(업비트·실전 스위치), 개선 `improve/agent/.env`(Firebase), 관리 `ops/agent/.env`(서명키), 코인 `worker/.env`(업비트·서명키·실전 스위치) |
| 키만 바꾼 뒤 | 그 프로그램만 [재시작] |
| npm install | 각 프로그램 폴더 안에서만. **저장소 맨 위에서 하지 않기** (맨 위 package-lock.json 이 바뀌면 [업데이트]가 막힘) |
| 업데이트가 lock 때문에 막혔을 때 | `git checkout -- package-lock.json` 후 다시 [업데이트] |
| 과거 시험 | `python3 -m stocklab backtest` (주식), `python3 -m stocklab report` (Q2-2), 수혜주 분봉 `python3 -m stocklab minutes --all-members` |
| 용량 정리 | `pm2 flush`, `npm cache clean --force`, `sudo journalctl --vacuum-size=200M` (데이터 폴더·.env·node_modules 는 지우지 않기) |

## 5. 겪었던 문제와 답 (같은 실수 반복 금지)
- **클라우드 세션의 셸은 허용 목록만 접속**: 토스·업비트·네이버 등은 셸(curl)로 안 됨. 사이트(my-pocet-company.vercel.app)는 사장님이 허용 도메인에 추가함. 웹 페이지는 WebFetch.
- **GitHub 태그 만들기·브랜치 삭제는 이 환경에서 403** → 사장님이 GitHub 에서 직접. 지울 브랜치 목록만 정리해 드린다.
- 실제 주문·외부 시세 호출은 이 환경에서 시험할 수 없다 → "노트북에서 처음 돈다"를 위험에 적는다.
- 디지스트는 05:50·18:40 에만 갱신. 즉시 보려면 `/improve` [지금 분석].
- 노트북은 파이썬 3.8 (stocklab·수집기 파이썬은 3.9+ 문법 금지), Node 22.
- 예약 작업 설명을 바꾸는 건 사장님이 직접 요청했을 때만 (자동 안전장치가 막음).
- 사장님은 길고 조심스러운 계획보다 **바로 만들어서 모의로 돌리는 것**을 원한다. 묻는 건 꼭 필요한 한 가지만.

## 6. 지금 열린 것 (2026-12-25)
- 머지됨(12/26): `feat/coin-notice-flows` 거래소 경고·ETF/스테이블코인 자금·변동성 돌파. `feat/coin-paper-now` 코인 모의는 과거 시험을 안 기다리고 바로 시작·15분마다. `feat/coin-news-sell` 외국 뉴스 호재에 사고 악재에 팔기(모의). 그 앞 `feat/coin-module` — 코인 매매를 `cointrade/`(노트북 mpc-coin)로 분리, 사이트는 전략 편집만. 바이낸스 `mpc-worker` 삭제. `feat/coin-flow`(전략 20개)·`feat/trading-laptop-version` 포함. 머지 뒤 [업데이트] → mpc-coin [켜기].
- main 에 머지됨: `feat/upbit-manual` — 업비트 수동 실제 주문 `/coins` (기본 꺼짐).
- 12/25 밤 main 에 머지됨: `feat/trading-scoreboard` — 판정 성적표(0-A)·뉴스 보도 후 몇 분 성적(0-B)·수급 404 다시 안 묻기·코인 과거 시험 매일 05:20 자동·
  코인 모의 직원(과거 시험 통과 규칙표만, 매시간, 디지스트 0-4)·코인 일봉 추세 후보 3개와 대조군 비교 + 이 문서들.
- 지워도 되는 옛 브랜치(사장님이 GitHub 에서): `feat/ops-lockfile`(필요 없어짐), `feat/trading-theme-followers`(메모뿐), 그리고 main 에 다 들어간 브랜치들.
  미머지지만 보관할 가치 있는 것: `feat/trading-improve-stock`(단계 B 기록), `feat/manual`, `feat/handoff-doc`, `feat/secretary-handoff`, `feat/stock-research` — 지우기 전 태그 권장.
- 예약 작업: "투자운영사업부 아침 개발" 매일 06:00, "저녁 개발" 18:48 (둘 다 같은 순서, 결과는 폰 알림).
