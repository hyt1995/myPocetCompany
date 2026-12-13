// /stocks 화면: 국내 주식 매매 (투자운영사업부). 직원(전략)별 모의매매 + 사장님 실제 주문.

import Link from 'next/link';
import { PasscodeGate } from '../core/client';
import StocksConsole from './StocksConsole';

export default function StocksPage() {
  return (
    <main className="page">
      <Link href="/" className="back">
        ← 조직도
      </Link>
      <header className="top">
        <h1>국내 주식 매매</h1>
        <p>시장 현황판을 보고 직원(전략)들이 모의매매해요. 실제 주문은 사장님이 이 화면에서 누를 때만 나가요.</p>
      </header>
      <PasscodeGate>
        <StocksConsole />
      </PasscodeGate>
    </main>
  );
}
