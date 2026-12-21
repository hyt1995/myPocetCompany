# 다른 저장소에서 옮긴 것 (stocktrade/)

## day-trader-skill-kr (MIT)

- 원본: https://github.com/sinkytiger/day-trader-skill-kr — 커밋 `7abdd656b8e3d8fb7d3b673310aac1b6208f73e8` (2026-12-16) 기준
- 옮긴 곳:
  - `worker/src/toss.js` — `krcommon/toss.py` (토큰·호출 간격·재시도). 시장 현황판 `marketwatch/collector/vendor/day_trader_kr/krcommon/toss.py` 와 같은 원본.
    오늘 1분봉(`minuteBars`)은 `krcommon/bars.py` 의 받기·쌓기 방식(끝난 지 60초 지난 봉은 다시 안 받음, 커서가 과거로 안 가면 멈춤)을 메모리 캐시로 줄인 것.
  - `setups.mjs` — `trader-kr-entry/entry.py` 의 `evaluate()` (시가 범위 돌파, 거래량 배수) 와 `krcommon/bars.py` 의 `session_slots()` (1분봉 → 5분봉).
    바꾼 것: 진입 금지 시각(09:15·14:50) 대신 규칙표의 사는 시간, 신호가 10분보다 오래되면 안 삼, 기준 가격(level) 셋업·감시 루프·파일 출력은 옮기지 않음.
  - `risk.mjs` — `trader-kr-risk/check.py` 의 종목 상태 부분 (`status_reasons()`·`active()`·`BLOCK_WARNINGS`, 날짜 읽기는 `krcommon/krx.py` 의 `parse_day()`),
    `worker/src/toss.js` 의 `stockInfo()`·`warnings()` 는 `krcommon/toss.py` 의 `stocks()`·`warnings()`.
    바꾼 것: VI·거래정지·정리매매·상장 상태·상태 모름은 항상 막고, 투자경고 등 나머지 유의사항은 규칙표 `filters.excludeWarnings` 일 때만 막음
    (원본은 투자주의 등 목록 밖 유의사항은 경고만 — 우리는 그 칸의 원래 뜻대로 같이 막음). ETF·우선주·상한가·호가창·DART·손실 한도 점검은 아직 안 옮김.
    무작위 종목 상태 600개로 원본 `status_reasons()` 와 막는 판정이 같은지 확인 (2026-12-20, ETF·우선주 제외).
  - `exits.mjs` — `trader-kr-exit/exit.py` 의 `compute()` (손절가·목표가·순손익비·거절 조건) 와 `krcommon/krx.py` 의 `round_tick()`·`price_limits()`·`cost_per_share()`.
    바꾼 것: 범위 손절이 규칙표 `exit.stopLossPct` 보다 멀면 안 삼, `minRewardRisk` 미달이면 안 삼 (원본은 trader-kr-risk 가 막음), 상한가는 전일 종가로 추정.
    ATR·직접 정한 가격 손절, plan.json 파일은 옮기지 않음. 무작위 6,000경우로 원본과 결과가 같은지 확인 (2026-12-21).
    원본 최신 `3b0d463`(12/21, v0.22.0) 까지 우리가 옮긴 파일들은 고정 커밋과 바뀐 것이 없음.
  - 원본처럼 주문은 내지 않는다 (직원은 모의매매만). 한국투자증권 주문(trader-kr-broker)은 옮기지 않았다.
- 원본 라이선스:

```
MIT License

Copyright (c) 2026 Jake Schincariol
Copyright (c) 2026 sinkytiger (Korean market port)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
