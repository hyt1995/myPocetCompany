'use client';

import { useEffect, useState } from 'react';
import ChatTab from './member/ChatTab';
import LearnTab from './member/LearnTab';
import { useApi } from './passcode';

const TABS = [
  { id: 'chat', label: '대화·지침' },
  { id: 'learn', label: '학습' },
];

export default function MemberPage({ dept, memberId }) {
  const api = useApi();
  const [member, setMember] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('chat');

  useEffect(() => {
    api(`/api/members/${memberId}`)
      .then((data) => setMember(data.member))
      .catch((err) => setError(err.message));
  }, [api, memberId]);

  if (!member) {
    return error ? <p className="msg error">{error}</p> : <p className="hint">불러오는 중…</p>;
  }

  return (
    <>
      <header className="top">
        <h1>{member.name}</h1>
        <p>{member.method || member.role || dept.name}</p>
      </header>

      {dept.learn && (
        <nav className="tabbar" aria-label="직원 메뉴">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={t.id === tab ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
      )}

      {tab === 'learn' && <LearnTab member={member} />}
      {tab === 'chat' && <ChatTab member={member} learn={dept.learn} onMemberChanged={setMember} />}
    </>
  );
}
