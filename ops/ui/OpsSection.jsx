'use client';

// 첫 화면의 [노트북 관리] 칸. 눌러서 펼쳐야 데이터를 읽는다.
// 이 칸에서 오류가 나도 첫 화면의 다른 부분은 그대로 보이게 오류 경계로 감싼다.

import { Component, useState } from 'react';
import { PasscodeGate } from '../core/client';
import OpsPanel from './OpsPanel';

class Boundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error('[노트북 관리]', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="msg error">
          노트북 관리 화면에 오류가 났어요. 다른 기능은 그대로 쓸 수 있어요.
          <br />
          <small>{String(this.state.error?.message || this.state.error)}</small>
          <div className="result-actions">
            <button type="button" className="secondary" onClick={() => this.setState({ error: null })}>
              다시 시도
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function OpsSection() {
  const [open, setOpen] = useState(false);
  return (
    <section className="panel" aria-label="노트북 관리">
      <div className="section-head">
        <h2>노트북 관리</h2>
        <button type="button" className="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? '접기' : '열기'}
        </button>
      </div>
      {!open && <p className="hint">업데이트(git pull → 재시작) · 켜기/끄기 · 에러 보기</p>}
      {open && (
        <Boundary>
          <PasscodeGate>
            <OpsPanel />
          </PasscodeGate>
        </Boundary>
      )}
    </section>
  );
}
