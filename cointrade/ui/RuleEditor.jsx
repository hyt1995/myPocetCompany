'use client';

// 전략 고치기. 고를 수 있는 것·범위·설명은 전부 rules.mjs 표에서 나온다.

import { useState } from 'react';
import { INDICATORS, LIMITS, OPERATORS, SURGE, TIMEFRAMES, describeRules, paramsOf, validateRules } from '../rules.mjs';

const EXITS = [['stopLossPct', '손절 (%)', '꼭 필요'], ['takeProfitPct', '익절 (%)', '비우면 없음'], ['trailingStopPct', '따라가는 손절 (%)', '비우면 없음'], ['maxHoldHours', '최대 보유 (시간)', '비우면 없음']];
const str = (x) => (x == null ? '' : String(x));
const toNum = (s) => (String(s).trim() === '' ? undefined : Number(s));

// 입력칸은 글자로 들고 있다가 저장할 때 숫자로 바꾼다 ('-', '1.' 처럼 쓰는 중인 값이 지워지지 않게)
const specIn = (s) => ({ indicator: s.indicator, params: Object.fromEntries(Object.entries(paramsOf(s)).map(([k, v]) => [k, str(v)])) });
const condIn = (c) => ({ ...specIn(c), op: c.op, num: typeof c.value === 'number' ? str(c.value) : '0', other: typeof c.value === 'number' ? null : specIn(c.value) });
const specOut = (s) => { const p = Object.fromEntries(Object.entries(s.params).map(([k, v]) => [k, toNum(v)])); return { indicator: s.indicator, ...(Object.keys(p).length ? { params: p } : {}) }; };
const condOut = (c) => ({ ...specOut(c), op: c.op, value: c.other ? specOut(c.other) : toNum(c.num) });

export const formOf = (r) => ({
  coins: r.coins.join(', '), timeframe: r.timeframe,
  entry: { logic: r.entry.logic, conditions: r.entry.conditions.map(condIn) },
  exit: { ...Object.fromEntries(EXITS.map(([k]) => [k, str(r.exit[k])])), logic: r.exit.logic || 'any', conditions: (r.exit.conditions || []).map(condIn) },
});
export function rulesOf(f) {
  const exit = Object.fromEntries(EXITS.map(([k]) => [k, toNum(f.exit[k])]).filter(([, v]) => v !== undefined));
  if (f.exit.conditions.length) Object.assign(exit, { logic: f.exit.logic, conditions: f.exit.conditions.map(condOut) });
  return { coins: f.coins.toUpperCase().split(/[\s,]+/).filter(Boolean), timeframe: f.timeframe, entry: { logic: f.entry.logic, conditions: f.entry.conditions.map(condOut) }, exit };
}

// 자동 선택에는 '급증 발견 뒤' 조건이 꼭 있어야 한다 → 없으면 넣어 준다
const withSurge = (f) => ({
  ...f, coins: SURGE,
  entry: f.entry.conditions.some((c) => c.indicator === 'surge_min') ? f.entry : { logic: 'all', conditions: [condIn({ indicator: 'surge_min', op: '<=', value: 30 }), ...f.entry.conditions] },
});

const label = { display: 'block', fontSize: 13, margin: '10px 0 4px' };

function Spec({ spec, onChange, only }) {
  const def = INDICATORS[spec.indicator];
  return (
    <>
      <select aria-label="지표" value={spec.indicator} onChange={(e) => onChange(specIn({ indicator: e.target.value }))}>
        {Object.entries(INDICATORS).filter(([, d]) => !only || d.unit === only).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}
      </select>
      {Object.entries(def.params).map(([k, s]) => (
        <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginTop: 4 }}>
          <span style={{ flex: 1 }}>{s.label}</span>
          <input style={{ width: 90 }} inputMode="decimal" value={spec.params[k]} onChange={(e) => onChange({ ...spec, params: { ...spec.params, [k]: e.target.value } })} />
        </label>
      ))}
    </>
  );
}

function Conditions({ title, block, onChange }) {
  const { logic, conditions } = block;
  const set = (i, c) => onChange({ ...block, conditions: conditions.map((x, j) => (j === i ? c : x)) });
  return (
    <div>
      <b style={{ display: 'block', marginTop: 14 }}>{title}</b>
      {conditions.length > 1 && (
        <select aria-label="조건 묶기" value={logic} onChange={(e) => onChange({ ...block, logic: e.target.value })} style={{ marginTop: 4 }}>
          <option value="all">아래 조건이 모두 맞으면</option>
          <option value="any">아래 조건 중 하나라도 맞으면</option>
        </select>
      )}
      {conditions.map((c, i) => {
        const def = INDICATORS[c.indicator];
        const peers = def.unit ? Object.values(INDICATORS).filter((d) => d.unit === def.unit).length : 0;
        return (
          <div key={i} style={{ border: '1px solid rgba(128,128,128,.35)', borderRadius: 10, padding: 10, marginTop: 8 }}>
            {/* 지표를 바꾸면 비교할 숫자를 비운다: 뜻이 다른 예전 숫자가 남지 않게 */}
            <Spec spec={c} onChange={(s) => set(i, { ...s, op: c.op, num: s.indicator === c.indicator ? c.num : '', other: INDICATORS[s.indicator].unit === def.unit ? c.other : null })} />
            <p className="hint" style={{ margin: '4px 0' }}>{def.help}</p>
            {peers > 1 && (
              <select aria-label="비교 대상" value={c.other ? 'other' : 'num'} onChange={(e) => set(i, { ...c, other: e.target.value === 'other' ? specIn({ indicator: 'ema' }) : null })}>
                <option value="num">숫자와 비교</option>
                <option value="other">다른 선과 비교</option>
              </select>
            )}
            <div style={{ marginTop: 4 }}>
              {c.other ? <Spec spec={c.other} only={def.unit} onChange={(s) => set(i, { ...c, other: s })} /> : <input aria-label="비교할 숫자" placeholder={`${def.range[0]} ~ ${def.range[1]}`} inputMode="text" value={c.num} onChange={(e) => set(i, { ...c, num: e.target.value })} />}
            </div>
            <div className="row" style={{ marginTop: 4 }}>
              <select aria-label="비교 방법" value={c.op} onChange={(e) => set(i, { ...c, op: e.target.value })}>
                {Object.entries(OPERATORS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
              </select>
              <button type="button" className="secondary" onClick={() => onChange({ ...block, conditions: conditions.filter((_, j) => j !== i) })}>조건 빼기</button>
            </div>
          </div>
        );
      })}
      {conditions.length < LIMITS.conditions && (
        <button type="button" className="secondary" style={{ width: '100%', marginTop: 8 }} onClick={() => onChange({ ...block, conditions: [...conditions, condIn({ indicator: 'breakout', op: '>', value: 0 })] })}>
          + 조건 더하기
        </button>
      )}
    </div>
  );
}

export default function RuleEditor({ member, busy, onSave, onCancel }) {
  const start = validateRules(member.rules);
  const [f, setF] = useState(() => (start.ok ? formOf(start.rules) : null));
  const [reason, setReason] = useState('');
  if (!f) return <p className="msg error">이 전략은 형식이 깨져서 화면에서 고칠 수 없어요. 다른 직원을 복사해 주세요.</p>;
  const v = validateRules(rulesOf(f));
  const same = v.ok && JSON.stringify(v.rules) === JSON.stringify(start.rules);
  return (
    <div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, margin: '10px 0 4px' }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={f.coins === SURGE} onChange={(e) => setF(e.target.checked ? withSurge(f) : { ...f, coins: '' })} />
        거래대금이 갑자기 늘어난 코인 자동 선택 (업비트 전체)
      </label>
      {f.coins !== SURGE && <label style={label}>코인 (쉼표로 나눠 적기)</label>}
      {f.coins !== SURGE && <textarea rows={2} aria-label="코인" value={f.coins} onChange={(e) => setF({ ...f, coins: e.target.value })} />}
      <label style={label}>봉 (얼마마다 볼지)</label>
      <select aria-label="봉" value={f.timeframe} onChange={(e) => setF({ ...f, timeframe: e.target.value })}>
        {Object.entries(TIMEFRAMES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
      </select>
      <Conditions title="사는 조건" block={f.entry} onChange={(entry) => setF({ ...f, entry })} />
      <b style={{ display: 'block', marginTop: 14 }}>파는 방법</b>
      {EXITS.map(([k, t, hint]) => (
        <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, marginTop: 6 }}>
          <span style={{ flex: 1 }}>{t}</span>
          <input style={{ width: 110 }} inputMode="decimal" placeholder={hint} value={f.exit[k]} onChange={(e) => setF({ ...f, exit: { ...f.exit, [k]: e.target.value } })} />
        </label>
      ))}
      <Conditions title="파는 조건 (없어도 됨)" block={f.exit} onChange={(exit) => setF({ ...f, exit })} />
      <div style={{ marginTop: 14 }}>
        {v.ok ? (
          <details>
            <summary>이렇게 움직여요</summary>
            {describeRules(v.rules).map((t, i) => <div key={i} style={{ fontSize: 14, paddingLeft: t.startsWith('·') ? 10 : 0 }}>{t}</div>)}
          </details>
        ) : v.problems.map((p) => <p key={p} className="msg error">{p}</p>)}
      </div>
      <input aria-label="고친 이유" placeholder="고친 이유 (기록에 남아요)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ marginTop: 8 }} />
      <p className="hint">저장하면 모의 성적은 처음부터 다시 재요. 과거 시험을 보며 숫자를 자꾸 맞추면 과거에만 맞는 전략이 되기 쉬워요.</p>
      <div className="row">
        <button type="button" disabled={busy || !v.ok || same} onClick={() => onSave(v.rules, reason)}>{busy ? '저장 중…' : '저장'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>취소</button>
      </div>
    </div>
  );
}
