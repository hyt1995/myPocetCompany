// 읽기 전용 디지스트: GET /api/improve/digest  (&format=json 이면 JSON). 토큰 없음.
// 노트북 mpc-improve 가 만들어 둔 문서 mpc_imp_digest/latest 1개만 읽는다 → 열 때마다 Firestore 읽기 1번.
// 06:00·19:00 개발 세션이 WebFetch 로 읽는다. 키·계좌번호·실계좌 금액은 들어 있지 않다 (모의 성적·프로그램 상태만).

import { doc, getDoc } from 'firebase/firestore';
import { COLLECTIONS, DIGEST_DOC } from '../protocol.mjs';
import { requireDb } from '../core/server';

export const readDigestDoc = async () => {
  const s = await getDoc(doc(requireDb(), COLLECTIONS.digest, DIGEST_DOC));
  return s.exists() ? s.data() : null;
};
