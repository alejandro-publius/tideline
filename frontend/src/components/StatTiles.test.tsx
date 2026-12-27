import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TidePoint } from '../lib/tides'
import StatTiles from './StatTiles'

const now = Date.parse('2026-07-09T12:00:00Z')
const render = (points: TidePoint[]) => renderToStaticMarkup(
  <StatTiles points={points} predicted={[]} product="water_level" nowMs={now} units="metric" floodMinor={1.1} />,
)

describe('observation time and coverage', () => {
  it('shows the latest flood crossing even when only an older pair is complete', () => {
    const html = render([
      { t: now - 360000, observed: 0.5, predicted: 0.45 },
      { t: now, observed: 1.3 },
      { t: now + 360000, predicted: 0.7 },
    ])
    expect(html).toContain('1.30 m')
    expect(html).toContain('Exceeded')
    expect(html).toContain('No matching prediction')
    expect(html).not.toContain('0.50 m')
    expect(html).not.toContain('above prediction')
  })

  it('distinguishes equality from crossing and zero from missing', () => {
    const html = render([{ t: now, observed: 1.1, predicted: 1.1 }])
    expect(html).toContain('Reached')
    expect(html).toContain('0.00 m')
    expect(html).toContain('at prediction')
    expect(html).not.toContain('Exceeded')
  })

  it('never infers a crossing from a prediction alone', () => {
    const html = render([{ t: now, predicted: 4 }])
    expect(html).toContain('No observations')
    expect(html).not.toContain('Exceeded')
  })
})
