// 업비트 실제 주문 명령 서명 (서버·노트북 전용). 서명키는 다른 실제 주문과 같은 COMMAND_SIGNING_SECRET 하나.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalString } from './protocol.mjs';

export const sign = (command, id, secret) => createHmac('sha256', secret).update(canonicalString(command, id)).digest('hex');

export function verify(command, id, secret) {
  if (!secret || !command?.signature) return false;
  const a = Buffer.from(sign(command, id, secret));
  const b = Buffer.from(String(command.signature));
  return a.length === b.length && timingSafeEqual(a, b);
}
