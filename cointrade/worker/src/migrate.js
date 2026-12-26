// 처음 켤 때 한 번: 예전 위치(worker/data)의 자료를 옮겨 온다 (복사, 원본은 그대로).
// 실제 주문 장부를 못 옮기면 이유를 돌려주고 주문을 막는다 — 빈 장부로 시작하면 하루 한도·중복 방지가 풀린다.

import { cpSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function migrate({ from, to, log = () => {} }) {
  for (const d of ['candles', 'binance', 'news']) {
    try {
      if (!existsSync(resolve(to, d)) && existsSync(resolve(from, d))) { cpSync(resolve(from, d), resolve(to, d), { recursive: true }); log(`예전 자료 옮김: ${d}`); }
    } catch (e) { log(`예전 자료 ${d} 를 못 옮김 (새로 받음): ${e.message}`); }
  }
  const a = resolve(from, 'upbit', 'journal.json');
  const b = resolve(to, 'upbit', 'journal.json');
  if (existsSync(b) || !existsSync(a)) return '';
  try {
    mkdirSync(dirname(b), { recursive: true });
    copyFileSync(a, b);
    log('실제 주문 장부 옮김');
    return '';
  } catch (e) {
    return `예전 주문 장부를 못 옮겼어요 (${e.message}). 옮길 때까지 실제 주문을 막아요.`;
  }
}
