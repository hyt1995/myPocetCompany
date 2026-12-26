# cointrade/ — 코인 매매 (업비트, 투자운영사업부)

**사이트 `/coins` 는 전략만 고친다. 시세·뉴스·과거 시험·모의매매·실제 주문은 전부 노트북 프로그램 `mpc-coin`(`cointrade/worker/`)이 한다.** 노트북 쪽은 AI 를 쓰지 않는다 (사이트의 [왜 올랐나] 버튼만 씀).

```
/coins  전략 고치기·복사·켜고 끄기 ──► mpc_coin_members ──(리스너)──► mpc-coin: 모의매매 · 과거 시험
        성적 보기               ◄── mpc_coin_status/strategies ◄──┘
        실제 매수·매도 버튼(서명) ──► mpc_coin_commands ──► mpc-coin: 확인 → 업비트 (기본 꺼짐)
        연결·잔고·체결           ◄── mpc_coin_status/{worker|account} · mpc_coin_trades
```

- **전략을 저장하면** 노트북이 모의 성적을 새 버전으로 처음부터 재고, 그 전략만 과거 시험을 다시 한다. 고친 기록은 `versions/v{n}`.
- **모의 시작:** 켜져 있으면 바로, 지금 시세로 (과거 시험은 참고용, 탈락해도 돈다. 실전 후보는 둘 다 통과해야 함). 모의에서 지면(거래 20번 또는 2주) 성적을 남기고 꺼짐.
- **뉴스:** 호재에 사고 악재에 판다. 제목 분류는 `news.mjs` (진짜 악재 = 팔기, 약한 악재 = 안 사기만, 시장 전체 악재 = 모든 코인). 지표 `news_good_min`(사는 조건만)·`news_bad_min`(사는·파는 조건). 다른 전략도 편집 화면에서 악재 매도를 더할 수 있고, 과거 시험은 그 조건만 빼고 한다.
- **거래소 경고** (`notices.mjs`, 3분마다 뉴스와 같이): 업비트 유의종목(공식 API `market_event.warning`), 바이낸스 상장폐지 공지. 경고 중인 코인은 **모든 모의 전략**이 다음 봉에 팔고 풀릴 때까지 안 산다. 바이낸스 공지 주소는 공식 API 가 아니라 공지 화면이 쓰는 주소라 막힐 수 있다 (막히면 자료 문제에 표시, 나머지는 계속). 과거 시험에는 안 쓴다.
- **들어오는 돈** (`money.mjs`, 3시간마다): 비트코인 ETF 5일 순유입(TFTC 공개 JSON, 원자료 SoSoValue — 화면에 출처 표시 필수), 스테이블코인 7일 변화(DefiLlama). 지표 `etf_5d`·`stable_7d`.
- **급증 코인** (`surge.mjs`, 5분마다): 코인이 `['@SURGE']` 인 전략은 고정 목록 대신 업비트 원화 코인 전체에서 고른다 (10분 거래대금이 앞 하루 평균의 5배 + 2억 원 + 값 1% 상승). 발견 시각을 `data/surge.json` 에 남기고 지표 `surge_min` 으로 **그 뒤에만** 산다 (사는 조건에 필수). `day_pct` = 오늘 09시보다 %. 비용은 왕복 0.4%. 과거 시험 없음, 노트북이 꺼진 동안의 급증은 못 찾는다.
- **변동성 돌파:** 지표 `vol_break`(하루 = 한국 09:00 기준)·`day_hour`(파는 조건 `>= 24` = 다음 날 09:00).
- **읽는 곳:** 외국 매체 9곳 (`NEWS_FEEDS`, 3분 또는 10분마다. 사이트가 거절하면 30분 쉼). 안 쓴 기사와 이유도 `/coins` 에 보인다.
- **오늘 오른 코인** (`movers.mjs`, 매시간 :08): 원화 코인 중 09시부터 5% 넘게 오른 상위 8개를 숫자로 가름 (시장 전체·세계 같이·국내만·신규 상장·기사·거래대금·우리 전략이 샀나). 60일 기록은 노트북 `data/movers-history.json`. [AI로 찾기] 는 사이트 `server/why.js` 가 웹 검색(최대 3번, 약 $0.1)으로 찾고 6시간 동안 저장 — 이 모듈에서 AI 를 쓰는 곳은 여기뿐, 매매에는 안 쓴다.
- **일정:** 05:20 전체 과거 시험, 15분마다(:03·:18·:33·:48) 모의 계산, 5분마다 급증 찾기, 3분마다 외국 뉴스 (새 기사가 있으면 11분 뒤 모의 계산 한 번 더). 자식 프로세스로 돌아서 주문이 기다리지 않는다.
- **실제 주문:** 사장님이 누른 시장가 매수·매도만. 자동 매매·지정가·출금 없음. 다시 보내지 않음.

| 파일 | 내용 |
| --- | --- |
| `rules.mjs` | **할 수 있는 일 표**: 지표·범위·봉·검사·사람 말 설명. 편집 화면과 노트북이 같이 쓴다. 지표를 더하려면 여기 + `indicators.mjs` 또는 `features.mjs` |
| `presets.mjs` | 기본 전략 38개 (처음 켤 때 직원으로 만듦. 그 뒤 고치는 곳은 사이트) |
| `backtest.mjs`·`paper.mjs`·`features.mjs`·`indicators.mjs`·`news.mjs` | 계산 (순수 로직) |
| `protocol.mjs`·`signing.mjs` | 컬렉션·주문 검사·결과 문서 모양·서명 |
| `server/`·`api/`·`ui/` | `/api/coins`, `/coins` 화면 (`RuleEditor.jsx` = 전략 고치기) |
| `worker/src/index.js` | 노트북 본체 |
| `worker/src/upbit/` | 업비트 인증·주문 1건·장부 |

## 노트북 설치 (머지 뒤 한 번)
1. 첫 화면 노트북 관리 → [업데이트].
2. `mpc-coin` [켜기]. `cointrade/worker/.env` 가 없으면 `worker/.env` 에서 Firebase·서명키·업비트 키·한도만 옮겨 만든다.
   **실전 스위치 `UPBIT_LIVE_ENABLED` 는 옮기지 않는다** (항상 꺼진 채 시작). 직접 만들려면 `.env.example` 참고.
3. `/coins` 에서 전략 38개와 잔고가 보이는지 확인. 첫 과거 시험은 자료를 받느라 오래 걸린다.
4. 실제 주문을 켜려면 노트북 `cointrade/worker/.env` 의 `UPBIT_LIVE_ENABLED=true` → [재시작] → 소액으로 확인.
   업비트 키 권한은 자산조회·주문조회·주문하기만 (출금 끔), 허용 IP = 노트북 공인 IP. 매수 한도 `UPBIT_LIVE_MAX_ORDER_KRW`(5만)·`UPBIT_LIVE_MAX_DAILY_KRW`(20만).

- 예전 바이낸스 프로그램 `mpc-worker` 는 없앴다. [업데이트] 뒤 pm2 등록이 자동으로 지워진다. **노트북의 `worker/` 폴더(`.env`·`data`)는 `mpc-coin` 을 켜고 `/coins` 를 확인할 때까지 지우지 않는다** (키와 주문 장부를 거기서 옮긴다).
- 처음 켤 때 예전 자료(`worker/data`)를 복사해 온다. 실제 주문 장부를 못 옮기면 주문을 막는다.
- 장부 `worker/data/upbit/journal.json` 을 지우지 않는다 (중복 주문 방지·하루 한도의 기준).
- `rules.mjs`·`protocol.mjs` 를 바꾸면 머지 뒤 바로 [업데이트].

손으로 돌리기: `cd cointrade/worker && npm run backtest | paper | news`, `node src/surge-cli.js`. 테스트: `npm run test:cointrade`.
