# improve/ — 매일 개선 루프 (투자운영사업부)

모의 거래를 매일 보고 **손실 원인을 나누고**, 고칠 점을 **제안 카드**로 올린다. 사장님이 [승인]해야 적용된다.
지금은 국내 주식(`stocktrade/`) 먼저. 코인(`worker/`)은 TRADING_PLAN 단계 1 뒤에 붙인다.
숫자는 전부 프로그램이 계산한다 (`analyze.mjs`). AI 를 쓰지 않아 비용 0.

```
05:30 크론(/api/improve/cron) 또는 /improve [지금 분석]
  └ stocktrade 공개 입구 getReviewData(14일)  ── 모의 매도 체결의 entryContext (산 때 분위기·자료 나이·AI 분석·등락률·후보 순위)
  └ marketwatch 공개 입구 getSettingsDoc       ── 조사 설정 (stock.moverNews)
  → analyze.mjs: 거래 펼치기 → 손실 원인 → 직원 요약 → 제안 (전략 / 시장조사 / 개발) → 카드 고르기(최대 3장)
  → mpc_imp_cards (카드), mpc_imp_runs/{날짜} (요약), mpc_imp_status/run (하루 1번 잠금)
/improve [승인] → 전략: stocktrade saveRules(새 버전, by improve-card, 카드 만든 버전과 같을 때만)
               → 시장조사: marketwatch saveSettings(새 버전)
               → 개발: 디지스트에 올라가 다음 06:00 개발 세션이 만든다 → 머지 뒤 [완료 처리]
/api/improve/digest?token=DIGEST_TOKEN → 읽기 전용 요약 (마크다운, &format=json)
```

## 파일
| 파일 | 내용 |
| --- | --- |
| `protocol.mjs` | 컬렉션, 기간·한도 숫자, 카드 종류·상태, 손실 원인 이름 |
| `analyze.mjs` | 순수 계산: `roundTrip` `lossCauses` `summarize` `strategyProposals` `researchProposals` `devProposals` `planCards` |
| `server/run.js` | 하루 분석(`runDaily`), 화면 데이터, 카드 결정(`decideCard`) |
| `server/digest.js` | 디지스트 (토큰 확인, 마크다운) |
| `api/handlers.js` | `/api/improve`, `/api/improve/digest`, `/api/improve/cron` |
| `ui/` | `/improve` 화면 (카드: 버튼 위 → 문제 → 바꿀 내용 → 예상 효과) |
| `core/` | 연결선: 공용 코드 + `stocktrade/index.js`·`marketwatch/index.js` 공개 입구만 |

## 카드 규칙
- **전략 수정**: 규칙표의 '사기 전에 거르는' 칸 하나 (분위기 최소, 등락률 최소·최대, 자료 나이, 사기 끝 시각, AI 지켜볼 종목만).
  지난 14일 기록에 "그 조건이었다면 안 샀을 거래"를 빼 본 숫자. 직원당 거래 20번 이상, 빠질 거래 3번 이상·합쳐서 손실·평균보다 낮은 승률,
  남는 거래 40% 이상일 때만. 가장 많이 아끼는 한 칸만, 직원당 열린 카드 1장. 새 규칙표는 주식 규칙표 검사를 통과해야 카드가 된다.
  팔 조건(목표·손절·보유일)은 가격 흐름 기록이 없어 아직 못 낸다 → 개발 카드 `dev:exit-backtest`.
- **시장조사 수정**: 뉴스를 안 찾아본 후보(순위 > `stock.moverNews`)를 산 거래가 3번 이상·손실·승률이 더 낮으면 `moverNews` 를 늘린다.
- **개발 필요**: 사자마자 손절 반복(`dev:intraday-entry`), 오래된 자료 반복(`dev:faster-stock-collect`), 팔 조건 손실이 대부분(`dev:exit-backtest`),
  현재가·전일 종가 못 받음(`dev:quote-gaps`, 장부의 `dayStats`).
- 하루 최대 3장 (전략 → 개발 → 시장조사 순), 열린 카드가 6장 넘게 쌓이면 덜 낸다. 3일 지나면 만료. 거절한 같은 제안은 7일 쉰다.
- 실제 주문에는 영향이 없다 (주식 직원은 모의매매만).

## 손실 원인
분위기 약할 때 매수(50 미만) · 오래된 자료(60분 초과) · 추격(등락률이 규칙 범위 위쪽 1/3) · AI 분석 없이 · 사자마자 손절(30분 안) · 손절 · 시간 정리 손실 · 최고가 대비 하락 손실 · 비용 수준(−0.6% 안).
같은 원인 3번 이상 + 손실의 30% 이상이면 '반복'.

## 설정
- Vercel `DIGEST_TOKEN` (16자 이상 임의 글자) — 있으면 디지스트가 켜진다. 예약 개발 세션 설명에 `https://<사이트>/api/improve/digest?token=<값>` 을 적는다.
- 크론 `vercel.json` `/api/improve/cron` "30 20 * * *" (한국 05:30). `CRON_SECRET` 이 있으면 확인, 없어도 하루 1번 잠금.

테스트: `npm run test:improve`
