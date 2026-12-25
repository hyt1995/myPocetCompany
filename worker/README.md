# 노트북 매매 프로그램

사이트(내 손안의 회사)와 Firestore로 연결되는 바이낸스 **현물** 매매 프로그램.
사이트의 버튼·채팅 카드 명령을 받아 처리하고, 자동 실행이 켜진 직원의 승인 전략을 **스케줄대로 모의매매**한다.

평소에는 아무것도 하지 않고 기다린다. Firestore 리스너가 '새 명령'이나 '직원 설정 변경'을 알려줄 때와,
스케줄 알람이 울릴 때만 움직인다. DB를 주기적으로 확인하지 않아서, 아무 일 없을 때 DB 사용은 5분마다 연결 신호 1건뿐이다.
실제 주문은 사장님이 사이트에서 누른 **서명된 명령**만, 이 노트북의 실전 설정을 통과할 때만 나간다.

연결 규격: 저장소 루트의 `WORKER_PROTOCOL.md`

## 코인 규칙표 과거 시험 (업비트 공개 캔들, 2026-12-24)

```bash
cd ~/myPocetCompany/worker
npm run backtest            # 코인 8개, 후보 규칙표 25개(코인 최대 16개), 1시간봉 1년·4시간봉 3년·일봉 5년 (처음 15분 안팎). --days 180 = 모든 봉을 이 기간으로
```

- 업비트 **공개 캔들**만 받는다 (키·계좌·주문 없음, Firebase·AI 안 씀). 받은 캔들은 `worker/data/candles/` 에 두고 다음엔 모자란 부분만.
- 후보 규칙표: `src/coinPresets.js` (지금 규칙 검사 통과, 아직 직원 아님). 판단은 `src/strategy.js` 그대로, 시험 방법은 `src/backtest.js` 맨 위 설명.
- 비용: 업비트 원화 마켓 수수료 0.05% + 체결 손해 0.05% 가정 (한쪽) = 왕복 약 0.2%. `--fee`·`--slip` 으로 바꿈.
- 결과: `worker/data/backtest/coin_summary.json` → 노트북 mpc-improve 가 다음 디지스트 "0-3" 에 표로.
  '아무 때나 샀다면'(대조군: 조건 없이 사고 손절·익절·평균 보유시간은 같게)과 '최근 1년' 평균도 같이 적는다 — 판정은 안 바꾸고 옆에서 비교.
  판정 '통과'(거래 100번 이상 + 비용 뺀 평균·앞 절반·뒤 절반 모두 플러스)만 코인 모의 직원 후보가 된다.

## 코인 전략 자료와 후보 (2026-12-26)

- 후보: `src/coinPresets.js`(추세) + `src/coinFlowPresets.js`(자본 유입·하락장 쉬기·큰손/개미·외국 뉴스). 규칙표의 `x:이름` 자료 정의는 `src/coinFeatures.js` 의 `FEATURES` 한 곳.
- 자료 받기 `src/coinData.js`: 모두 공개·키 없음, `data/binance/` 에 저장. 바이낸스를 못 받으면 그 자료를 쓰는 직원만 안 산다. 큰손·개미 지난 파일은 처음에 오래 걸려 8분마다 끊고 다음에 이어 받는다.
- 외국 뉴스 `npm run coinnews`: RSS 를 mpc-improve 가 3분마다. 기록 `data/news/coin.json` (제목·처음 본 시각). 제목을 규칙으로만 분류.
- 모의 시작: 과거 시험 '탈락'만 제외. 모의에서 탈락하면 자동으로 꺼짐(비교용 제외). 성적은 `/coins` 와 디지스트 0-4.

## 코인 모의 직원 (업비트 '앞으로 시험', 2026-12-25 저녁)

```bash
cd ~/myPocetCompany/worker
npm run coinpaper           # 보통은 mpc-improve 가 매시간 :03 에 자동으로 (손으로 칠 필요 없음)
```

- **누가 직원이 되나:** `src/coinPresets.js` 후보 중 과거 시험(`data/backtest/coin_summary.json`) 판정이 **'탈락'이 아닌** 규칙표 + 뉴스형 + 비교용. 처음 본 시각이 시작 시각.
  한 번 시작하면 판정(거래 20번 또는 시작 뒤 2주)까지 그대로 (다음 날 과거 시험이 '탈락'이 돼도 표에만 적고 계속). 규칙표 숫자를 고치면 새 버전으로 다시 시작.
- **어떻게:** 과거 시험과 같은 계산(`src/backtest.js` `simulate`)을 시작 시각 뒤의 실제 업비트 봉에만. 봉 끝 확인 → 다음 봉 시가, 손절·익절은 봉 저가·고가, 왕복 비용 약 0.2%.
  시작 시각 앞 500봉은 지표 계산에만. 매번 시작 시각부터 다시 계산하므로 노트북이 꺼져 있던 동안도 켜면 같은 결과로 따라잡는다.
- **판정:** 거래 20번이면 판 거래로, 그 전에 2주가 되면 보유 중인 것까지(지금 종가) 넣어서. 앞·뒤 절반 중 한쪽이 비면 보류. 플러스여도 같은 기간 '아무 때나' 산 대조군보다 못하면 실전 후보가 아니다.
- **안 하는 것:** 실제 주문·키·계좌·Firebase·AI. 바이낸스 mpc-worker 와 따로 (사이트 직원 화면에는 아직 안 보이고 디지스트 "0-4" 에만).
- 파일: 명부 `data/coinpaper/state.json`, 결과 `data/coinpaper/summary.json`, 캔들은 과거 시험과 같은 `data/candles/` (새 봉만 더 받음).

## 업비트 실제 주문 (사이트 `/coins`, 2026-12-25 밤, 기본 꺼짐)

사장님이 누른 시장가 매수·매도만. 코드는 `src/upbit/`, 약속·서명은 저장소 `cointrade/`.

1. 업비트 → Open API 관리: 권한은 **자산조회·주문조회·주문하기만** (출금 끔), 허용 IP 에 이 노트북 공인 IP (`curl -4 ifconfig.me`).
2. `worker/.env` 에 `UPBIT_ACCESS_KEY`, `UPBIT_SECRET_KEY`. `COMMAND_SIGNING_SECRET` 은 Vercel 과 같은 값.
3. 노트북 관리에서 mpc-worker [재시작] → `/coins` 에 잔고가 보이는지 확인 (아직 주문은 꺼짐).
4. `.env` 의 `UPBIT_LIVE_ENABLED=true` → [재시작] → 6,000원쯤 사고 [전부 팔기] 로 확인.

- 매수 한도: `UPBIT_LIVE_MAX_ORDER_KRW`(기본 5만 원)·`UPBIT_LIVE_MAX_DAILY_KRW`(기본 20만 원). 매도는 한도 없음, 계좌에 있는 그 코인을 판다. 손절 주문은 안 걸림.
- 응답이 끊기면 다시 보내지 않고 조회만 한다. 확인이 안 되면 '모름'으로 두고 한도에는 쓴 것으로 센다.
- 장부 `data/upbit/journal.json` 을 지우지 않는다 (중복 주문 방지·하루 한도의 기준).
- 바로 멈추기: 노트북 관리에서 mpc-worker [끄기].

## 처음 설치 (Ubuntu 20.04)

```bash
# 1. Node.js 22 설치 (nvm)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22

# 2. 프로그램 설치
cd ~/myPocetCompany        # 저장소를 클론한 폴더
git pull
cd worker
npm install
npm test                   # 지표·계산·서명 테스트 (외부 연결 없음)

# 3. 설정
cp .env.example .env
nano .env                  # FIREBASE_API_KEY, FIREBASE_APPID 부터 채우기

# 4. 실행
npm start
```

실행하면 사이트의 투자운영사업부 화면에 **"노트북 매매 프로그램 연결됨"**이 떠요.

## 켜 두기 (꺼져도 자동 재시작, 부팅 시 자동 실행)

```bash
npm install -g pm2
pm2 start npm --name mpc-worker -- start
pm2 save
pm2 startup            # 화면에 나오는 sudo 명령을 그대로 한 번 실행
pm2 logs mpc-worker    # 로그 보기
```

노트북 절전을 꺼 두세요. 노트북이 잠들면 자동 실행과 명령 처리가 멈춰요.
(실전으로 산 코인의 손절 주문은 바이낸스에 걸려 있어서 노트북이 꺼져도 작동해요.)

## 업데이트

```bash
cd ~/myPocetCompany && git pull && cd worker && npm install && pm2 restart mpc-worker
```

## 실전 켜는 순서 (천천히)

1. **모의매매로 충분히 확인** — 사이트에서 직원 모드를 '모의', 자동 실행 켜기
2. `COMMAND_SIGNING_SECRET` 을 Vercel 과 `.env` 에 같은 값으로 넣기 (`openssl rand -hex 32`)
3. **테스트넷**: https://testnet.binance.vision 에서 키 발급 → `.env` 에 넣고 `BINANCE_TESTNET=true`, `LIVE_TRADING_ENABLED=true`
   → 사이트에서 [실제 매수/매도] 눌러 보기 (결과에 `[테스트넷]` 표시)
4. **실전**: 바이낸스 실계정 키 (출금 OFF, 집 공인 IP 등록) → `BINANCE_TESTNET=false`, 한도를 작게
5. 설정을 바꾼 뒤에는 `pm2 restart mpc-worker`

## 주의
- **한 코인은 한 직원만 실전 매매하세요.** 실전 매수·매도 때 그 코인에 걸린 주문을 모두 취소하고 손절을 다시 걸어서,
  두 직원이 같은 코인을 실전으로 가지면 서로의 손절 주문을 지울 수 있어요. 바이낸스에서 직접 건 같은 코인 주문도 취소돼요.
  (모의매매는 상관없어요)
- 매도는 이 프로그램이 실전으로 산 수량 안에서만 해요. 계정에 따로 가진 같은 코인은 팔지 않아요.
- 전략 판단은 **완성된 봉** 기준이에요. 지금 만들어지는 봉은 쓰지 않아요.
- 모의매매 체결가는 지금 시세, 수수료 0.1%로 계산해요.
- 키는 `.env` 에만 두세요. 코드나 GitHub에 쓰지 마세요.
