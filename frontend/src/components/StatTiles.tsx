import { useMemo } from 'react'
import {
  fmtDayTime,
  fmtDuration,
  fmtLevel,
  fmtTemp,
  fmtTime,
  nextExtreme,
  type TidePoint,
  type Units,
} from '../lib/tides'
import type { Product, Reading } from '../types'

interface Props {
  points: TidePoint[]
  predicted: Reading[]
  product: Product
  nowMs: number
  units: Units
  /** NWS minor flood threshold (meters MLLW) for the selected station */
  floodMinor?: number | null
}

interface Tile {
  label: string
  value: string
  sub?: string
}

export default function StatTiles({ points, predicted, product, nowMs, units, floodMinor }: Props) {
  const tiles = useMemo<Tile[]>(() => {
    if (product === 'water_temperature') {
      const temps = points.filter((p) => p.observed !== undefined).map((p) => p.observed as number)
      if (temps.length === 0) return []
      return [
        { label: 'Current', value: fmtTemp(temps[temps.length - 1], units) },
        { label: 'Window low', value: fmtTemp(Math.min(...temps), units) },
        { label: 'Window high', value: fmtTemp(Math.max(...temps), units) },
      ]
    }

    // A missing prediction must neither suppress a flood threshold crossing
    // nor substitute a previous matched observation for the latest one.
    const latest = points.findLast((p) => p.observed !== undefined)
    const extreme = nextExtreme(predicted, nowMs)
    if (latest?.observed === undefined) {
      return points.length ? [{ label: 'Observed', value: '—', sub: 'No observations in this window' }] : []
    }
    const residual = latest.predicted == null ? null : latest.observed - latest.predicted
    const sign = residual == null || residual === 0 ? '' : residual > 0 ? '+' : '−'
    const floodTile: Tile[] = []
    if (floodMinor != null) {
      const headroom = floodMinor - latest.observed
      floodTile.push(
        headroom > 0
          ? {
              label: 'To minor flood',
              value: fmtLevel(headroom, units),
              sub: `NWS stage at ${fmtLevel(floodMinor, units)}`,
            }
          : {
              label: 'NWS minor flood stage',
              value: headroom < 0 ? 'Exceeded' : 'Reached',
              sub: `Threshold at ${fmtLevel(floodMinor, units)}`,
            },
      )
    }
    return [
      { label: 'Observed', value: fmtLevel(latest.observed, units), sub: fmtDayTime(latest.t) },
      {
        label: 'Predicted',
        value: latest.predicted == null ? '—' : fmtLevel(latest.predicted, units),
        sub: latest.predicted == null ? 'No matching prediction' : 'astronomical tide',
      },
      {
        label: 'Surge residual',
        value: residual == null ? '—' : `${sign}${fmtLevel(Math.abs(residual), units)}`,
        sub: residual == null ? 'Unknown' : residual === 0 ? 'at prediction'
          : residual > 0 ? 'above prediction' : 'below prediction',
      },
      extreme
        ? {
            label: `Next ${extreme.kind} tide`,
            value: fmtTime(extreme.t),
            sub: `${fmtDuration(extreme.t - nowMs)} · ${fmtLevel(extreme.value, units)}`,
          }
        : { label: 'Next tide', value: '—' },
      ...floodTile,
    ]
  }, [points, predicted, product, nowMs, units, floodMinor])

  if (tiles.length === 0) return null
  return (
    <div className="tiles">
      {tiles.map((tile) => (
        <div key={tile.label} className="card tile">
          <span className="tile-label">{tile.label}</span>
          <span className="tile-value">{tile.value}</span>
          {tile.sub && <span className="tile-sub">{tile.sub}</span>}
        </div>
      ))}
    </div>
  )
}
