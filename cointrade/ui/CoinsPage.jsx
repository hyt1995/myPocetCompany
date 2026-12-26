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
        <p>실제 돈은 사장님이 누를 때만 움직여요. 전략은 여기서 고치고, 계산과 매매는 노트북이 해요.</p>
      </header>
      <PasscodeGate>
        <CoinsConsole />
      </PasscodeGate>
    </main>
  );
}
