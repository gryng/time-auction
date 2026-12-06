export function formatMs(ms: number, precisionMs: 10 | 100 | 1000 = 100): string {
  const safe = Math.max(0, ms);
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');

  if (precisionMs === 1000) {
    return `${mm}:${ss}`;
  }
  if (precisionMs === 10) {
    const centis = Math.floor((safe % 1000) / 10);
    return `${mm}:${ss}.${String(centis).padStart(2, '0')}`;
  }
  const tenths = Math.floor((safe % 1000) / 100);
  return `${mm}:${ss}.${tenths}`;
}

export function formatDurationJa(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s}秒`;
  if (s === 0) return `${m}分`;
  return `${m}分${s}秒`;
}
