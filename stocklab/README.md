# 주식 테마 연구 도구 (`stocklab/`, 노트북용)

모의 주식매매를 만들기 전에 아래 세 가지를 데이터로 확인하는 도구예요.

1. 테마 대장주가 급등하기 전에 뉴스가 있었나 → 어떤 종류, 어느 언론사였나 (+ 같은 종류 뉴스가 났을 때 실제로 오른 비율)
2. 뉴스가 나오고 몇 분 만에 대장주가 +5% 에 닿았나 + **우리 속도(뉴스 → 15분 뒤)로 사도 남나** (Q2-2, 판정 있음/없음/보류)
3. 같은 테마 수혜주는 그 뒤 어떻게 움직였나 (사서 1·3·5일 들고 있으면?)

- 파이썬 기본 기능만 써요. **설치할 패키지가 없어요.** 우분투 20.04 기본 `python3`(3.8)로 돌아가요.
- 데이터는 노트북의 SQLite 파일 하나(`stocklab/data/research.db`)에 저장돼요. DB 서버 설치가 필요 없어요.
- 주식 **주문 기능은 없어요.** 시세 조회만 해요.
- 키와 데이터(`stocklab/.env`, `stocklab/data/`, `stocklab/themes.json`)는 GitHub에 올라가지 않아요.

## 데이터 출처

| 데이터 | 출처 | 기간 |
| --- | --- | --- |
| 일봉 (거래대금 포함) | 한국투자증권 Open API | 5년 |
| 1분봉 | 한국투자증권 Open API | 최근 약 1년 (그보다 오래된 건 증권사가 안 줘요 → 매일 쌓아요) |
| 공시 | DART OpenAPI | 5년 (시각은 없음, 날짜만) |
| 최근 뉴스 (시각·언론사) | 네이버 뉴스 검색 API | 검색어당 최신 1000건까지 → 매일 쌓기용 |
| 과거 뉴스 (5년) | 빅카인즈 엑셀 다운로드 | 날짜·언론사·제목·본문 (보통 시각은 없음) |

## 1. 처음 한 번 설정

저장소 맨 위 폴더(`myPocetCompany`)에서 실행해요.

```bash
git pull
python3 --version            # 3.8 이상이면 OK

cp stocklab/.env.example stocklab/.env
chmod 600 stocklab/.env
nano stocklab/.env           # 키 채우기 (아래 '키 받는 곳')

cp stocklab/themes.example.json stocklab/themes.json
nano stocklab/themes.json    # 볼 테마·종목 정하기

python3 -m stocklab init     # 설정 확인 (OK / 없음)
python3 -m stocklab stocks   # 종목 이름 → 종목코드. 못 찾은 이름은 비슷한 이름을 알려 줘요
```

### 키 받는 곳
- **한국투자증권:** KIS Developers(apiportal.koreainvestment.com) → API 신청 → 앱키·앱시크릿.
  실전 키(`KIS_ENV=real`)가 빠르고, 이 도구는 시세만 조회해요. 모의투자 키(`KIS_ENV=mock`)도 되지만 초당 1회라 느려요.
- **DART:** opendart.fss.or.kr → 인증키 신청 (무료).
- **네이버:** developers.naver.com → 애플리케이션 등록 → 사용 API '검색' → Client ID·Secret (`NAVER_API=developers`).
  네이버 클라우드의 NAVER API HUB 키를 쓰면 `NAVER_API=hub`.

## 2. 과거 데이터 받기 (처음 한 번, 이어받기 됨)

```bash
python3 -m stocklab backfill
```

5년치 일봉·공시 → 이벤트 찾기 → 최근 1년 이벤트 날의 대장주 분봉 → 보고서 순서로 해요.
중간에 끊겨도 다시 실행하면 받은 건 건너뛰고 이어서 해요.

옵션 (명령 뒤에 붙여요):
- `--threshold 5` 급등 기준 % (기본 5)
- `--gap 5` 이 거래일 안에 다시 급등하면 같은 이벤트로 봐요 (첫 급등만 보기)
- `--all-members` 이벤트 날 분봉을 테마 전 종목 받기 (수혜주 분 단위까지 보고 싶을 때, 오래 걸림)

### 빅카인즈 과거 뉴스 (5년치 뉴스 유형·언론사용)
1. bigkinds.or.kr 가입·로그인 (본인 인증)
2. 뉴스검색·분석 → 검색어에 **테마 키워드나 종목 이름** (예: `로봇 OR 휴머노이드`, `레인보우로보틱스`)
3. 기간을 1년씩 나눠서 검색해요 (한 번에 최대 2만 건)
4. [엑셀 다운로드] → 받은 파일들을 가져오기:

```bash
python3 -m stocklab bigkinds ~/다운로드/NewsResult_*.xlsx
```

제목·본문에 `themes.json` 의 종목 이름이나 테마 키워드가 나온 기사만 저장해요.

## 3. 매일 자동 수집 (장 마감 후)

```bash
timedatectl                  # Time zone 이 Asia/Seoul 인지 확인
crontab -e
```

맨 아래에 한 줄 추가 (경로는 본인 것으로):

```
10 16 * * 1-5 cd /home/사용자/myPocetCompany && /usr/bin/python3 -m stocklab daily >> stocklab/data/daily.log 2>&1
```

평일 16:10 에 최근 일봉·공시, 최근 5거래일 분봉(빠진 날만), 네이버 뉴스를 받고 보고서를 다시 만들어요.
노트북이 꺼져 있던 날은 다음 실행 때 채워요 (분봉은 1년 안이면 받을 수 있어요). 절전 모드는 꺼 두세요.

## 4. 결과 보기

```bash
python3 -m stocklab report   # 보고서 다시 만들기
python3 -m stocklab status   # 저장된 양
cat stocklab/data/report/summary.md
```

`stocklab/data/report/` 의 파일들:

| 파일 | 내용 |
| --- | --- |
| `summary.md` | 요약 (Q1 원인 뉴스 유형·언론사·비교군 적중률 / Q2 걸린 시간 / Q3 수혜주 수익률) |
| `q1_events.csv` | 이벤트별 첫 원인 후보 (시각, 유형, 언론사, 제목) |
| `q1_event_news.csv` | 이벤트 전후 기사·공시 전체 (위치: 전날 장 마감 후 / 당일 급등 전 / 급등 후 …) |
| `q1_hit_rate.csv` | 이 유형 뉴스·공시가 난 날 그 종목이 실제로 +5% 간 비율 |
| `q2_lag.csv` | 원인 뉴스 시각 → 처음 +5% 닿은 분, 걸린 분 |
| `q2_entry.csv` | 뉴스 N분 뒤에 샀다면: 살 때 이미 오른 정도, 목표·손절·15:10 정리 결과, 비용 뺀 순수익 (A 급등한 날 / B 뉴스 난 모든 날 / C 대장주 급등 뒤 덜 오른 같은 테마 종목) |
| `q3_followers.csv` | 이벤트별 테마 종목들의 당일·1~5일 뒤 수익률, 거래대금 배수, 같은 기사 동반 여부 |

CSV 는 엑셀·LibreOffice 로 바로 열려요 (한글 깨짐 방지 처리됨).

### Q2-2 와 판정 읽는 법
- 지연(뉴스 → 매수 분)을 0·5·10·15·30분으로 바꿔 가며 분봉으로 따라가요. 그 분 시가에 사서 목표 +4% · 손절 −2.5% · 15:10 정리
  (주식 단타 직원 기본값과 같음, 한 분봉에서 둘 다 닿으면 손절), 비용 0.43% (수수료·매도세·모의 체결 ±0.1%) 를 빼요.
- **판정은 B(뉴스가 난 모든 날) 기준**이에요. A(급등한 날만)는 결과를 알고 고른 날이라 실제보다 좋게 나와요 — 비교용 상한선.
- 판정 = 지연 15분(지금 장중 뉴스 후보 10분 + 판단 5분)에서 30건 이상 + 평균 순수익 > 0 + 날짜순 앞 절반·뒤 절반 둘 다 > 0 이면 "있음".
  30건 미만이면 "보류". 프로그램 계산 참고용이고, 단계 E(뉴스 → 종목 직원)를 만들지는 사장님이 정해요.
- B·C 는 그날 그 종목 분봉이 있어야 나와요. 매일 수집(`daily`)이 최근 5거래일 분봉을 전 종목 받으니 날이 갈수록 늘어요.
  C 를 과거까지 보려면 `python3 -m stocklab minutes --all-members` (오래 걸림).
- 옵션: `--delays 0,5,10,15,30` `--our-delay 15` `--tp 4` `--sl 2.5` `--trade-cost 0.43`

## 알아 둘 점
- **뉴스 유형**은 제목 키워드 규칙(`stocklab/classify.py`)으로 나눠요. AI 비용이 0원인 대신 틀린 분류가 섞여요.
  규칙을 고친 뒤 `python3 -m stocklab relabel` 로 다시 분류할 수 있어요.
- **대장주** = 그날 테마 안에서 거래대금 1위. 테마 구성(`themes.json`)이 결과를 크게 좌우해요.
- 지금 테마 목록을 과거에 그대로 쓰기 때문에, 그때는 테마가 아니던 종목이 섞일 수 있어요.
- 분봉 시각은 증권사가 주는 체결 시각 그대로예요 (`YYYYMMDDHHMM`).
- 테스트: `python3 -m unittest discover -s stocklab/tests -t .`

## 직원 규칙 과거 시험 (2026-12-24, `strategies.py` · `backtest.py`)

```bash
python3 -m stocklab backtest          # 시험만 (report·daily 끝에도 자동으로 돌아요)
python3 -m stocklab minutes --all-members   # 수혜주 분봉까지 받기 → 수혜주 규칙 시험 건수가 늘어요 (오래 걸림)
```

- 주식 모의 직원과 같은 사는 조건·팔기(+4% / -2.5% / 15:10, 비용 0.43%)를 저장된 분봉에 적용: 대장 추종, 수혜주 A·B·C(거래량 3배)·D(2일 보유), 참고용 테마 추격.
- 미래를 미리 보지 않게: 대장 = **전 거래일** 거래대금 1위, 5분마다 그 시각 전에 끝난 분봉으로 판단, 산 값 = 다음 분봉 시가.
- 결과: `data/report/strategies.md` · `strategies_trades.csv` · `strategies_summary.json` (노트북 mpc-improve 가 읽어 디지스트 "0-2" 에 넣음).
- 판정: 거래 100번 이상 + 비용 뺀 평균·앞 절반·뒤 절반 모두 플러스 (지시서 3-4). 수급·뉴스 속보·AI 분석 조건은 과거 자료가 없어 빠짐.

## 하루봉 과거 시험 (2026-12-28, `dailybt.py` · `dailybt_run.py` · `specs/daily/*.json`)

**처음 한 번 — 전 종목 일봉 받기 (토스증권, 한국투자증권 키 필요 없음):**

```bash
touch stocklab/.env && chmod 600 stocklab/.env
grep '^TOSS_CLIENT_' marketwatch/collector/.env >> stocklab/.env   # 시장 현황판과 같은 토스 키 (화면에 안 보임)
python3 -m stocklab marketdaily        # 코스피·코스닥 보통주 전부 5년 일봉 → market_daily 표. 30분~1시간, 끊기면 다시 하면 이어서
```

- 장 끝난 뒤 돌린다 (장중엔 mpc-stock 과 토스 토큰을 다퉈 서로 401 이 날 수 있음).
- 두 번째부터는 종목당 최근 1쪽만 받아 몇 분이면 끝. 테마 종목 표(`daily`)·KIS 수집·이벤트는 안 건드림.
- `market_daily` 가 있으면 `dailybt` 는 그것(시장 전체)으로, 없으면 테마 종목 `daily` 로 시험. 전 종목 5년이면 규칙표 하나에 노트북에서 몇 분, 메모리 약 1.2GB.

**공시 이력 (2027-01-02, '공시 다음 날' 규칙표용 — 예: `buyback_next_open` 자기주식 취득 결정):**

```bash
grep '^DART_API_KEY' marketwatch/collector/.env >> stocklab/.env   # 시장 현황판과 같은 DART 키 (없으면 marketevents 는 건너뜀)
python3 -m stocklab marketevents       # DART 시장 전체 주요사항보고서 5년 → market_events 표 (달마다 이어받기, 정정 공시 뺌)
```

- mpc-stock 자동 실행이 `marketdaily` → `marketevents` → `dailybt` 순서로 돈다. `marketevents` 가 실패해도 과거 시험은 그대로 돌고 '공시' 규칙표만 '자료 없음'.
- 조건 `{"type": "event", "match": "공시 이름 일부", "days": 1}`: 그날(쉬는 날 공시는 다음 거래일) 받은 공시 → 그날 종가 신호 → 다음 날 시가에 삼. DART 는 시각을 안 줘서 장 뒤 공시도 다음 날 아침에 산 것으로 본다.
- 한계: 장 운영일 16:30 실행 뒤에 올라온 그날 공시는 그날 밤 '내일 살 후보'에서 빠진다 (과거 시험엔 들어감 → 모의 거래가 시험보다 적을 수 있음).

```bash
python3 -m stocklab dailybt                          # specs/daily/*.json 전부
python3 -m stocklab dailybt stocklab/specs/daily/gh52_swing.json   # 규칙표 하나
cat stocklab/data/report/dailybt.md
```

- 규칙표(JSON) 하나 → stocklab DB 일봉 전 종목으로 결과. 조건: near_high · breakout · above_ma · ma_order · ret · near_ma · volume_x · rsi (모르는 칸이 있으면 실패).
  팔기: tp · sl · max_days · below_ma. 순위: rank.by (near_high·ret·volume_x·value) + order. 동시 보유·하루 새로 사기 상한.
- 미래 안 봄: 신호는 그날 종가까지, 산 값 = 다음 날 시가. 한 봉에서 목표·손절 같이 닿으면 손절 먼저. 시험 끝까지 안 끝난 거래는 안 셈.
- 판정 (코인 과거 시험과 같은 기준): 거래 100번+ · 비용 0.43% 뺀 평균·앞·뒤 절반 > 0 · **대조군**(같은 종목·같은 팔기, 아무 날이나)보다 나음 · **그냥 보유보다 돈이 더 불어남** ·
  **운 보정**(지금까지 시험한 서로 다른 규칙표 수 N 으로 t 기준을 높임, `data/report/dailybt_tests.json`).
  참고 칸: **하락장 구간**(종목 전체 같은 비중 지수 < 120일선인 날 산 거래) · **그냥 들고 있었으면**(같은 기간 전 종목 같은 비중 보유) · 보유일.
- ⚠ 상장 폐지 종목은 DB 에 없음 → 보고서에 '빠짐' 표시 (결과가 좋게 나올 수 있음).
- 결과: `data/report/dailybt.md` · `dailybt_summary.json` · `dailybt_trades.csv`. 종목 300개·5년 기준 규칙표 하나에 약 20초.
