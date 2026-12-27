import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Series } from '../types'
import SourceBadge from './SourceBadge'

const observation: Series = {
  station_id: '9414290', product: 'water_level', source: 'noaa',
  fetched_at: '2026-08-09T12:15:00.000Z', readings: [],
}
const prediction: Series = {
  ...observation, product: 'predictions', fetched_at: '2026-08-08T09:00:00.000Z',
}

describe('paired series freshness', () => {
  it('surfaces a stale forecast even with a fresh observation', () => {
    const html = renderToStaticMarkup(
      <SourceBadge series={observation} predictions={{ ...prediction, source: 'stale' }} />,
    )
    expect(html).toContain('Stale predictions')
    expect(html).toContain(prediction.fetched_at)
    expect(html).not.toContain(observation.fetched_at)
    expect(html).not.toContain('Fetched from NOAA')
  })

  it('describes both stale inputs using the earlier timestamp', () => {
    const html = renderToStaticMarkup(
      <SourceBadge series={{ ...observation, source: 'stale' }} predictions={{ ...prediction, source: 'stale' }} />,
    )
    expect(html).toContain('Stale readings and predictions')
    expect(html).toContain(prediction.fetched_at)
  })

  it('keeps the cache warning even without a usable fetch time', () => {
    const html = renderToStaticMarkup(
      <SourceBadge series={{ ...observation, source: 'cache', fetched_at: null }} />,
    )
    expect(html).toContain('Includes cached data')
    expect(html).not.toContain('<time')
  })

  it('does not show a source while switching stations', () => {
    expect(renderToStaticMarkup(<SourceBadge series={null} predictions={prediction} />)).toBe('')
  })
})
