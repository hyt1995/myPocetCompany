// /coins 화면: 업비트 코인 실제 매매 (투자운영사업부). 사장님이 누를 때만 주문한다.

import Link from 'next/link';
import { PasscodeGate } from '../core/client';
import CoinsConsole from './CoinsConsole';

export default function CoinsPage() {
  return (
    <main className="page">
      <Link href="/" className="back">
        ← 조직도
      </Link>
      <header className="top">
        <h1>코인 매매 (업비트)</h1>
        <p>사장님이 누를 때만 실제 돈으로 사고팔아요. 자동 매매는 없어요.</p>
      </header>
      <PasscodeGate>
        <CoinsConsole />
      </PasscodeGate>
    </main>
  );
}
