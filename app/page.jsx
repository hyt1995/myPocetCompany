import Link from 'next/link';
import OrgChart from '../components/OrgChart';
import { departments } from '../lib/departments';
import { OpsSection } from '../ops/client';

export default function Home() {
  // 배포 버전 표시: 폰에서 새 버전이 올라왔는지 확인하는 용도.
  const version = (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7);
  const builtAt = new Date().toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const aiCount = departments.reduce((sum, d) => sum + (d.defaultMembers || []).length, 0);

  return (
    <main className="page">
      <header className="top">
        <h1>내 손안의 회사</h1>
        <p>
          부서 {departments.length}개 · AI {aiCount}명
        </p>
      </header>

      <OrgChart departments={departments} />

      <Link href="/market" className="enter">
        시장 현황판 (코인·주식 분위기, 오늘의 테마) →
      </Link>

      <Link href="/stocks" className="enter">
        국내 주식 매매 (모의매매·실제 주문) →
      </Link>

      <Link href="/coins" className="enter">
        코인 매매 (업비트 실제 주문) →
      </Link>

      <Link href="/board" className="enter">
        회사 게시판 (부서 보고서) →
      </Link>

      {/* 노트북 관리: 별도 모듈 ops/. 오류가 나도 이 칸 안에서만 표시된다 */}
      <OpsSection />

      <footer className="foot">
        배포 버전 {version} · {builtAt}
      </footer>
    </main>
  );
}
