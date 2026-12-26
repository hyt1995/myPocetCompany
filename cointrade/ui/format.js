// 숫자 표시
export const ok = (x) => x != null && Number.isFinite(Number(x));
export const won = (x) => (ok(x) ? `${Math.round(Number(x)).toLocaleString('ko-KR')}원` : '-');
export const price = (x) => (ok(x) ? `${Number(x).toLocaleString('ko-KR', { maximumFractionDigits: Number(x) >= 100 ? 0 : 6 })}원` : '-');
export const pct = (x) => (ok(x) ? `${x > 0 ? '+' : ''}${Number(x).toFixed(2)}%` : '-');
export const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
