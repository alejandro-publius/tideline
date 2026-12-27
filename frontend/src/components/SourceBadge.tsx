import { fmtDayTime } from '../lib/tides'
import type { Series } from '../types'

/** Source timestamps describe fetches. The latest observation can be older. */
export default function SourceBadge({
  series, predictions,
}: {
  series: Series | null
  predictions?: Series | null
}) {
  if (!series) return null
  const oldData = series.source === 'stale'
  const oldTide = predictions?.source === 'stale'
  const stale = oldData || oldTide
  const cached = series.source === 'cache' || predictions?.source === 'cache'
  const tone = stale ? 'stale' : cached ? 'cache' : 'live'
  const label = stale
    ? oldData && oldTide ? 'Stale readings and predictions' : oldData ? 'Stale readings' : 'Stale predictions'
    : cached ? 'Includes cached data' : 'Fetched from NOAA'
  const timestamps = [series, predictions]
    .filter((s) => s && (!stale || s.source === 'stale'))
    .map((s) => Date.parse(s?.fetched_at ?? ''))
  const oldest = Math.min(...timestamps)
  return (
    <span className={`badge badge--${tone}`} role="status">
      <span className="badge-dot" aria-hidden="true" />
      {label}
      {Number.isFinite(oldest) && (
        <time dateTime={new Date(oldest).toISOString()}>· fetched {fmtDayTime(oldest)}</time>
      )}
    </span>
  )
}
