import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SeriesSource } from '../types'
import SourceBadge from './SourceBadge'

const render = (source: SeriesSource) =>
  renderToStaticMarkup(
    <SourceBadge
      series={{
        station_id: '9414290',
        product: 'water_level',
        readings: [],
        source,
        fetched_at: null,
      }}
    />,
  )

describe('data source', () => {
  it('marks synthetic data even when the fetch log is missing', () => {
    const html = render('demo')
    expect(html).toContain('Synthetic demo')
    expect(html).not.toMatch(/NOAA|Cached|Live/)
  })

  it('retains distinct labels for normal cache states', () => {
    expect(render('noaa')).toContain('Live from NOAA')
    expect(render('cache')).toContain('Cached')
    expect(render('stale')).toContain('NOAA unreachable')
  })
})
