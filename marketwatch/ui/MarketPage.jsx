// /market 화면: 시장 현황판 (투자운영사업부 시장조사). 숫자는 노트북 수집기, 해석은 AI 분석.

import Link from 'next/link';
import { PasscodeGate } from '../core/client';
import MarketConsole from './MarketConsole';

export default function MarketPage() {
  return (
    <main className="page">
      <Link href="/" className="back">
        ← 조직도
      </Link>
      <header className="top">
        <h1>시장 현황판</h1>
        <p>코인·국내 주식의 분위기, 오늘의 테마, 지켜볼 종목. 숫자는 프로그램이 재고 AI 는 이유만 씁니다.</p>
      </header>
      <PasscodeGate>
        <MarketConsole />
      </PasscodeGate>
    </main>
  );
}
