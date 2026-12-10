'use client';

// 비서 화면: 대화 · 명령·결과표 · 일정 · 지침
// 대화와 명령·결과표는 같은 데이터(명령 기록)를 다르게 보여 준다. 화면을 열 때 한 번 읽는다 (폴링 없음).

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../core/client';
import ChatPanel from './ChatPanel';
import CommandTable from './CommandTable';
import SchedulePanel from './SchedulePanel';
import SettingsPanel from './SettingsPanel';

const TABS = [
  { id: 'chat', label: '대화' },
  { id: 'table', label: '명령·결과표' },
  { id: 'schedule', label: '일정' },
  { id: 'settings', label: '지침' },
];

export default function SecretaryOffice() {
  const api = useApi();
  const [tab, setTab] = useState('chat');
  const [commands, setCommands] = useState(null); // 최신 → 오래된 순
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    return api('/api/secretary/commands')
      .then((data) => setCommands(data.commands || []))
      .catch((err) => setError(err.message));
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const addCommand = useCallback((command) => {
    setCommands((prev) => [command, ...(prev || []).filter((c) => c.id !== command.id)]);
  }, []);

  return (
    <>
      <nav className="tabbar" aria-label="비서 메뉴">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={t.id === tab ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      {error && <p className="msg error">{error}</p>}

      {tab === 'chat' && <ChatPanel commands={commands} onCommand={addCommand} onOpenTable={() => setTab('table')} />}
      {tab === 'table' && <CommandTable commands={commands} onReload={load} />}
      {tab === 'schedule' && <SchedulePanel />}
      {tab === 'settings' && <SettingsPanel />}
    </>
  );
}
