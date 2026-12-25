export function ProgressBar({ value, tone = 'blue' }: { value: number; tone?: 'blue' | 'dark' }) {
  const safeValue = Math.max(0, Math.min(value, 100))
  return <div className={`progress-track progress-${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(safeValue)}><div style={{ width: `${safeValue}%` }} /></div>
}
