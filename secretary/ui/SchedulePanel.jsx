'use client';

// 일정: 이번 주 / 앞으로 30일 / 지난 30일. 추가·수정·완료·삭제.
// 비서에게 말로 시켜도 되고("금요일 7시 회식 추가해"), 여기서 직접 넣어도 된다.

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../core/client';
import { addDays, dateLabel, kstDate, weekRange } from '../fields.js';

const VIEWS = [
  { id: 'week', label: '이번 주' },
  { id: 'next', label: '앞으로 30일' },
  { id: 'past', label: '지난 30일' },
];

function rangeOf(view, today) {
  if (view === 'week') return { from: today, to: weekRange(today).to };
  if (view === 'next') return { from: today, to: addDays(today, 30) };
  return { from: addDays(today, -30), to: addDays(today, -1) };
}

const EMPTY = { title: '', date: '', time: '', endTime: '', memo: '' };

export default function SchedulePanel() {
  const api = useApi();
  const [today] = useState(() => kstDate());
  const [view, setView] = useState('week');
  const [items, setItems] = useState(null);
  const [form, setForm] = useState({ ...EMPTY, date: today });
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    const { from, to } = rangeOf(view, today);
    setItems(null);
    setError('');
    return api(`/api/secretary/schedule?from=${from}&to=${to}`)
      .then((data) => setItems(view === 'past' ? [...data.items].reverse() : data.items))
      .catch((err) => {
        setItems([]);
        setError(err.message);
      });
  }, [api, view, today]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = JSON.stringify({ ...form, time: form.time || null, endTime: form.endTime || null });
      if (editingId) await api(`/api/secretary/schedule/${editingId}`, { method: 'PATCH', body });
      else await api('/api/secretary/schedule', { method: 'POST', body });
      setForm({ ...EMPTY, date: form.date });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleDone(item) {
    try {
      await api(`/api/secretary/schedule/${item.id}`, { method: 'PATCH', body: JSON.stringify({ done: !item.done }) });
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, done: !item.done } : x)));
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(item) {
    if (!window.confirm(`'${item.title}' 일정을 지울까요?`)) return;
    try {
      await api(`/api/secretary/schedule/${item.id}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((x) => x.id !== item.id));
    } catch (err) {
      setError(err.message);
    }
  }

  function edit(item) {
    setEditingId(item.id);
    setForm({ title: item.title, date: item.date, time: item.time || '', endTime: item.endTime || '', memo: item.memo || '' });
  }

  // 날짜별로 묶기
  const groups = [];
  for (const item of items || []) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.date) last.items.push(item);
    else groups.push({ date: item.date, items: [item] });
  }

  return (
    <>
      <section className="panel">
        <h2>일정</h2>
        <div className="seg" role="tablist">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className={v.id === view ? 'seg-btn active' : 'seg-btn'}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>

        {error && <p className="msg error">{error}</p>}
        {items === null && <p className="hint">불러오는 중…</p>}
        {items && items.length === 0 && <p className="hint">일정이 없어요.</p>}

        {groups.map((g) => (
          <div key={g.date} style={{ marginTop: 14 }}>
            <h3 style={{ margin: 0, fontSize: 14 }}>{dateLabel(g.date, today)}</h3>
            <ul className="cmd-list">
              {g.items.map((item) => (
                <li key={item.id} className={item.done ? 'cmd done' : 'cmd'}>
                  <label className="check" style={{ flex: 1, alignItems: 'flex-start' }}>
                    <input type="checkbox" checked={item.done} onChange={() => toggleDone(item)} />
                    <span style={{ textDecoration: item.done ? 'line-through' : 'none' }}>
                      <strong>{item.time ? `${item.time}${item.endTime ? `~${item.endTime}` : ''} ` : ''}</strong>
                      {item.title}
                      {item.memo && <span className="hint" style={{ display: 'block' }}>{item.memo}</span>}
                    </span>
                  </label>
                  <span className="chips" style={{ marginTop: 0 }}>
                    <button type="button" className="chip" onClick={() => edit(item)}>
                      수정
                    </button>
                    <button type="button" className="chip chip-bad" onClick={() => remove(item)}>
                      삭제
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="panel">
        <h2>{editingId ? '일정 수정' : '일정 추가'}</h2>
        <form className="ask" onSubmit={save}>
          <input
            placeholder="제목 (예: 치과)"
            value={form.title}
            maxLength={80}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <label>
            날짜
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <div className="row">
            <label style={{ flex: 1 }}>
              시작 (선택)
              <input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </label>
            <label style={{ flex: 1 }}>
              끝 (선택)
              <input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
            </label>
          </div>
          <textarea
            rows={2}
            placeholder="메모 (선택)"
            maxLength={500}
            value={form.memo}
            onChange={(e) => setForm({ ...form, memo: e.target.value })}
          />
          <button type="submit" disabled={busy || !form.title.trim() || !form.date}>
            {busy ? '저장 중…' : editingId ? '수정 저장' : '추가'}
          </button>
          {editingId && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setEditingId(null);
                setForm({ ...EMPTY, date: today });
              }}
            >
              수정 취소
            </button>
          )}
        </form>
      </section>
    </>
  );
}
