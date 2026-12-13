// 실제 주문 명령 서명 (서버·노트북 전용, 화면에서 가져오지 않는다).
// 서명키: COMMAND_SIGNING_SECRET (코인 실전 주문과 같은 값). Vercel 과 노트북 stocktrade/worker/.env 에 같은 값.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalString } from './protocol.mjs';

export function signingSecret(env = process.env) {
  return env.COMMAND_SIGNING_SECRET || '';
}

export function sign(command, id, secret) {
  return createHmac('sha256', secret).update(canonicalString(command, id)).digest('hex');
}

export function verify(command, id, secret) {
  if (!secret || !command?.signature) return false;
  const a = Buffer.from(sign(command, id, secret));
  const b = Buffer.from(String(command.signature));
  return a.length === b.length && timingSafeEqual(a, b);
}
