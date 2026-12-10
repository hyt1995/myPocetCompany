'use client';

// 비서 지침·모델. 일하는 규칙(전달·일정·실행 금지)은 프로그램이 정해서 여기서 고치지 않는다 (보기만).

import { useEffect, useState } from 'react';
import { formatTime, useApi } from '../core/client';

const MODEL_LABELS = { cheap: '가성비 (Haiku)', smart: '고성능 (Sonnet)' };

export default function SettingsPanel() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('cheap');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function apply(d) {
    setData(d);
    setPrompt(d.settings.systemPrompt);
    setModel(d.settings.model);
  }

  useEffect(() => {
    api('/api/secretary/settings')
      .then(apply)
      .catch((err) => setError(err.message));
  }, [api]);

  async function save(fields) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      apply(await api('/api/secretary/settings', { method: 'PUT', body: JSON.stringify(fields) }));
      setNotice('저장했어요.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <p className="msg error">{error}</p> : <p className="hint">불러오는 중…</p>;
  const s = data.settings;

  return (
    <>
      <section className="panel">
        <h2>비서 지침</h2>
        <p className="hint">비서의 성격·말투·챙길 것. 매번 AI 에게 보내지므로 짧을수록 비용이 적어요.</p>
        <form
          className="ask"
          onSubmit={(e) => {
            e.preventDefault();
            save({ systemPrompt: prompt, model });
          }}
        >
          <textarea rows={8} value={prompt} maxLength={8000} onChange={(e) => setPrompt(e.target.value)} />
          <label>
            모델
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {Object.entries(MODEL_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy}>
            {busy ? '저장 중…' : '저장'}
          </button>
          {!s.isDefaultPrompt && (
            <button type="button" className="secondary" disabled={busy} onClick={() => save({ resetPrompt: true })}>
              기본 지침으로 되돌리기
            </button>
          )}
        </form>
        {notice && <p className="msg">{notice}</p>}
        {error && <p className="msg error">{error}</p>}
        {s.migratedAt && (
          <p className="result-meta">
            예전 비서의 지침·대화 {s.migratedCount}개를 옮겨 왔어요 ({formatTime(s.migratedAt)}). 원본은 그대로 있어요.
          </p>
        )}
      </section>

      <details className="panel settings">
        <summary>일하는 규칙 (프로그램이 정함, 보기만)</summary>
        <div className="msg">{data.workRules}</div>
      </details>
    </>
  );
}
