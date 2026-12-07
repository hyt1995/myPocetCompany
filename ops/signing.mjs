// 노트북 관리 명령 서명 (서버·노트북 전용, 화면에서 가져오지 않는다).
// 서명키: OPS_SIGNING_SECRET, 없으면 COMMAND_SIGNING_SECRET (실전 주문 서명키와 같은 값을 써도 된다).

import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalString } from './protocol.mjs';

export function signingSecret(env = process.env) {
  return env.OPS_SIGNING_SECRET || env.COMMAND_SIGNING_SECRET || '';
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
