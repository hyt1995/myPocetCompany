# cointrade/ — 업비트 코인 실제 매매 (투자운영사업부)

사장님이 `/coins` 에서 누를 때만 업비트 원화 마켓에서 시장가로 사고판다. 자동 매매·지정가·출금은 없다. 기본 꺼짐.

```
/coins 버튼 → 현재가 확인창 → 서명된 명령 mpc_coin_commands → 노트북 mpc-worker (worker/src/upbit) → 업비트
                                                    ← mpc_coin_status (연결·잔고) · mpc_coin_trades (체결)
```

| 파일 | 내용 |
| --- | --- |
| `protocol.mjs` | 컬렉션·주문 검사·서명할 문자열 (화면·사이트·노트북 공용) |
| `signing.mjs` | HMAC 서명 (`COMMAND_SIGNING_SECRET`) |
| `server/data.js`·`api/handlers.js` | `/api/coins`: 화면 자료, 현재가(공개 시세), 명령 만들기. 업비트 키를 쓰지 않는다 |
| `ui/` | `/coins` 화면 |
| `../worker/src/upbit/client.js` | 업비트 인증·호출 (재전송 없음) |
| `../worker/src/upbit/orders.js` | 주문 1건: 확인 순서·보내기·체결 확인·중간에 꺼진 주문 마무리 |
| `../worker/src/upbit/journal.js` | 노트북 장부: 중복 방지·하루 매수 한도 |
| `../worker/src/upbit/index.js` | Firestore 연결 (명령 리스너, 5분 신호) |

`protocol.mjs` 를 바꾸면 사이트와 노트북을 같이 올려야 한다 (머지 뒤 바로 [업데이트]). 설치·켜는 순서는 `worker/README.md`.
테스트: `npm run test:cointrade`, `cd worker && npm test`.
