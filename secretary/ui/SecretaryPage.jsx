// /dept/secretary 화면 (공용 부서 화면 app/dept/[id] 대신 이 화면이 열린다)

import Link from 'next/link';
import { PasscodeGate } from '../core/client';
import { secretaryDepartment } from '../department';
import SecretaryOffice from './SecretaryOffice';

export default function SecretaryPage() {
  return (
    <main className="page">
      <Link href="/" className="back">
        ← 조직도
      </Link>
      <header className="top">
        <h1>{secretaryDepartment.name}</h1>
        <p>{secretaryDepartment.role}</p>
      </header>

      <PasscodeGate>
        <SecretaryOffice />
      </PasscodeGate>
    </main>
  );
}
