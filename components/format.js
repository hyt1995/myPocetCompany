// 화면 표시용 숫자·시간 포맷

export function formatTime(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCost(value) {
  if (typeof value !== 'number') return '비용 계산 불가';
  return `$${value.toFixed(4)}`;
}
