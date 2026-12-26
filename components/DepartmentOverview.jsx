'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { formatTime } from './format';
import { useApi } from './passcode';

export default function DepartmentOverview({ dept }) {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    return api(`/api/departments/${dept.id}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [api, dept.id]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) {
    return error ? <p className="msg error">{error}</p> : <p className="hint">불러오는 중…</p>;
  }

  const { members } = data;

  return (
    <>
      {error && <p className="msg error">{error}</p>}
      {dept.links.map((l) => (
        <Link key={l.href} href={l.href} className="enter">
          {l.label} →
        </Link>
      ))}

      <section className="panel">
        <h2>직원 {members.length}명</h2>
        <div className="member-list">
          {members.map((m) => (
            <Link key={m.id} href={`/dept/${dept.id}/${m.id}`} className="member-card">
              <span className="member-name">{m.name}</span>
              <p className="hint">{m.method || m.role || '역할 미정'}</p>
            </Link>
          ))}
        </div>
        <AddMember deptId={dept.id} onAdded={load} />
      </section>

      <CommonGuideline deptId={dept.id} initial={data.settings.commonGuideline} />
    </>
  );
}

function AddMember({ deptId, onAdded }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', method: '', role: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api(`/api/departments/${deptId}/members`, { method: 'POST', body: JSON.stringify(form) });
      setForm({ name: '', method: '', role: '' });
      setOpen(false);
      await onAdded();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="add-btn" onClick={() => setOpen(true)}>
        + 직원 추가
      </button>
    );
  }

  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  return (
    <form onSubmit={submit} className="ask add-form">
      <label>
        이름
        <input value={form.name} onChange={set('name')} placeholder="예: 반도체 담당" autoFocus />
      </label>
      <label>
        맡을 일 (선택)
        <input value={form.method} onChange={set('method')} placeholder="예: 거래량 급증 종목 분석" />
      </label>
      <label>
        역할 (선택)
        <input value={form.role} onChange={set('role')} />
      </label>
      {error && <p className="msg error">{error}</p>}
      <div className="row">
        <button type="submit" disabled={saving || !form.name.trim()}>
          {saving ? '추가 중…' : '추가'}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>
          취소
        </button>
      </div>
    </form>
  );
}

function CommonGuideline({ deptId, initial }) {
  const api = useApi();
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setNotice('');
    try {
      const data = await api(`/api/departments/${deptId}`, {
        method: 'PUT',
        body: JSON.stringify({ commonGuideline: text }),
      });
      setSaved(data.settings.commonGuideline);
      setNotice(`저장됨 · ${formatTime(Date.now())}`);
    } catch (err) {
      setNotice(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel">
      <details>
        <summary>부서 공통 지침</summary>
        <form onSubmit={save} className="ask">
          <p className="hint">
            이 부서의 모든 직원이 일할 때마다 먼저 읽는 지침이에요. 리스크 원칙, 보고 형식처럼 모두에게 같은
            내용만 적으세요. 직원마다 다른 내용은 각 직원의 지침에 적어요.
          </p>
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={saving || text === saved}>
            {saving ? '저장 중…' : '공통 지침 저장'}
          </button>
          {notice && <p className="hint">{notice}</p>}
        </form>
      </details>
    </section>
  );
}
