// /improve 화면: 매일 개선 루프 (투자운영사업부). 제안 카드를 사장님이 승인·거절한다.

import Link from 'next/link';
import { PasscodeGate } from '../core/client';
import ImproveConsole from './ImproveConsole';

export default function ImprovePage() {
  return (
    <main className="page">
      <Link href="/" className="back">
        ← 조직도
      </Link>
      <header className="top">
        <h1>매일 개선 제안</h1>
        <p>매일 아침 프로그램이 모의 거래를 보고 손실 원인을 나눠, 고칠 점을 카드로 올려요. [승인]을 눌러야 적용돼요 (모의매매에만).</p>
      </header>
      <PasscodeGate>
        <ImproveConsole />
      </PasscodeGate>
    </main>
  );
}
