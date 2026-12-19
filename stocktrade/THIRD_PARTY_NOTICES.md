# 다른 저장소에서 옮긴 것 (stocktrade/)

## day-trader-skill-kr (MIT)

- 원본: https://github.com/sinkytiger/day-trader-skill-kr — 커밋 `7abdd656b8e3d8fb7d3b673310aac1b6208f73e8` (2026-12-16) 기준
- 옮긴 곳:
  - `worker/src/toss.js` — `krcommon/toss.py` (토큰·호출 간격·재시도). 시장 현황판 `marketwatch/collector/vendor/day_trader_kr/krcommon/toss.py` 와 같은 원본.
    오늘 1분봉(`minuteBars`)은 `krcommon/bars.py` 의 받기·쌓기 방식(끝난 지 60초 지난 봉은 다시 안 받음, 커서가 과거로 안 가면 멈춤)을 메모리 캐시로 줄인 것.
  - `setups.mjs` — `trader-kr-entry/entry.py` 의 `evaluate()` (시가 범위 돌파, 거래량 배수) 와 `krcommon/bars.py` 의 `session_slots()` (1분봉 → 5분봉).
    바꾼 것: 진입 금지 시각(09:15·14:50) 대신 규칙표의 사는 시간, 신호가 10분보다 오래되면 안 삼, 기준 가격(level) 셋업·감시 루프·파일 출력은 옮기지 않음.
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
