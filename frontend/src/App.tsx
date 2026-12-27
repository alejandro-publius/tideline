import { useEffect, useMemo, useState } from 'react'
import { fetchAnomalies, fetchOverview, fetchPredictions, fetchReadings, fetchStations } from './api'
import AnomalyFeed from './components/AnomalyFeed'
import Controls from './components/Controls'
import ReadingsChart from './components/ReadingsChart'
import SourceBadge from './components/SourceBadge'
import StationMap from './components/StationMap'
import StatTiles from './components/StatTiles'
import { mergeSeries } from './lib/tides'
import { DEFAULT_STATION, readUrlState, writeUrlState } from './lib/urlState'
import type { Anomaly, Product, Series, Station, StationOverview } from './types'

const REFRESH_INTERVAL_MS = 5 * 60_000
const ANOMALY_LIMIT = 12

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Request failed')

const initialState = readUrlState(window.location.search)

interface SeriesResult {
  selection: string
  tick: number
  observed: Series | null
  predicted: Series | null
  error: string | null
}

/** Shimmer placeholders shown only on the very first load (no data yet). */
function LoadingSkeleton() {
  return (
    <>
      <div className="tiles" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card tile">
            <span className="skeleton" style={{ width: 84, height: 12 }} />
            <span className="skeleton" style={{ width: 100, height: 24 }} />
            <span className="skeleton" style={{ width: 64, height: 12 }} />
          </div>
        ))}
      </div>
      <div className="card chart-card" aria-label="Loading chart">
        <div className="skeleton" style={{ width: '100%', height: 320 }} />
      </div>
    </>
  )
}

export default function App() {
  const [stations, setStations] = useState<Station[]>([])
  const [stationsError, setStationsError] = useState<string | null>(null)
  const [overview, setOverview] = useState<StationOverview[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(initialState.station)
  const [product, setProduct] = useState<Product>(initialState.product)
  const [hours, setHours] = useState(initialState.hours)
  const [units, setUnits] = useState(initialState.units)
  const [refreshTick, setRefreshTick] = useState(0)

  const [nowMs, setNowMs] = useState(Date.now)
  const [result, setResult] = useState<SeriesResult | null>(null)
  // Keep a previous chart during a refresh of the same view only. A new
  // station or product must never inherit its predecessor's label or units.
  const selection = JSON.stringify([selectedId, product, hours])
  const active = result?.selection === selection ? result : null
  const observed = active?.observed ?? null
  const predicted = active?.predicted ?? null
  const loading = active?.tick !== refreshTick
  const seriesError = active?.error

  const [anomalies, setAnomalies] = useState<Anomaly[]>([])
  const [anomaliesLoading, setAnomaliesLoading] = useState(true)
  const [anomaliesError, setAnomaliesError] = useState<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    fetchStations(ctrl.signal)
      .then((list) => {
        if (ctrl.signal.aborted) return
        setStations(list)
        // keep a station from the URL only if it actually exists
        setSelectedId((cur) => (cur && list.some((s) => s.id === cur) ? cur : DEFAULT_STATION))
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setStationsError(errorMessage(err))
      })
    return () => ctrl.abort()
  }, [])

  useEffect(() => {
    if (!selectedId || !stations.some((s) => s.id === selectedId)) return
    const ctrl = new AbortController()
    const wantPredictions = product === 'water_level'
    Promise.all([
      fetchReadings(selectedId, product, hours, ctrl.signal),
      // An unavailable tide prediction still leaves a usable absolute level.
      wantPredictions ? fetchPredictions(selectedId, hours, ctrl.signal).catch(() => null) : Promise.resolve(null),
    ])
      .then(([obs, pred]) => {
        if (ctrl.signal.aborted) return
        if (obs.station_id !== selectedId || obs.product !== product) {
          throw new Error('Received readings for a different station or product.')
        }
        const forecast = pred?.station_id === selectedId && pred.product === 'predictions' ? pred : null
        setResult({ selection, tick: refreshTick, observed: obs, predicted: forecast, error: null })
        setNowMs(Date.now())
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return
        setResult({ selection, tick: refreshTick, observed: null, predicted: null, error: errorMessage(err) })
      })
    return () => ctrl.abort()
  }, [selectedId, product, hours, refreshTick, selection, stations])

  // shareable URLs: reflect the current view without spamming history
  useEffect(() => {
    if (!selectedId) return
    const qs = writeUrlState({ station: selectedId, product, hours, units })
    window.history.replaceState(null, '', `${window.location.pathname}${qs}`)
  }, [selectedId, product, hours, units])

  // surge overview colors the map; slower than /stations, so it loads separately
  useEffect(() => {
    const ctrl = new AbortController()
    fetchOverview(ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setOverview(data.stations)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setOverview([])
      })
    return () => ctrl.abort()
  }, [refreshTick])

  // the detector records these off the request path, so they load independently
  // of the selected station and cover every station at once
  useEffect(() => {
    const ctrl = new AbortController()
    fetchAnomalies(ANOMALY_LIMIT, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return
        setAnomaliesError(null)
        setAnomalies(data.anomalies)
        setNowMs(Date.now())
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setAnomaliesError(errorMessage(err))
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setAnomaliesLoading(false)
      })
    return () => ctrl.abort()
  }, [refreshTick])

  // keep a visible dashboard live; hidden tabs don't poll
  useEffect(() => {
    function refresh() {
      if (document.visibilityState !== 'visible') return
      setNowMs(Date.now())
      setRefreshTick((t) => t + 1)
    }
    const id = setInterval(refresh, REFRESH_INTERVAL_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const points = useMemo(
    () => mergeSeries(observed?.readings ?? [], predicted?.readings ?? []),
    [observed, predicted],
  )
  const selectedStation = stations.find((s) => s.id === selectedId)
  const overviewById = useMemo(
    () => Object.fromEntries(overview.map((row) => [row.station.id, row])),
    [overview],
  )

  const emptyMessage = 'No readings available for this station and time range.'

  return (
    <div className="app">
      <header className="app-header">
        <img src="/wave.svg" alt="" width={30} height={30} />
        <div className="app-title">
          <h1>Tideline</h1>
          <p>NOAA water levels vs. predicted tide</p>
        </div>
        <SourceBadge series={observed} predictions={predicted} />
      </header>

      <main className="layout">
        <section className="card map-card" aria-label="Station map">
          {stations.length > 0 ? (
            <StationMap
              stations={stations}
              selectedId={selectedId}
              onSelect={setSelectedId}
              overviewById={overviewById}
              units={units}
            />
          ) : (
            <p className="placeholder">{stationsError ?? 'Loading stations…'}</p>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>
                {selectedStation ? `${selectedStation.name}, ${selectedStation.state}` : '—'}
              </h2>
              {selectedStation && (
                <a
                  className="panel-sub"
                  href={`https://tidesandcurrents.noaa.gov/stationhome.html?id=${selectedStation.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Station {selectedStation.id} ↗
                </a>
              )}
            </div>
            <div className="controls-row">
              <label className="station-select">
                <span className="visually-hidden">Station</span>
                <select
                  value={selectedId ?? ''}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}, {s.state}
                    </option>
                  ))}
                </select>
              </label>
              <Controls
                stationId={selectedId ?? DEFAULT_STATION}
                product={product}
                onProduct={setProduct}
                hours={hours}
                onHours={setHours}
                units={units}
                onUnits={setUnits}
              />
            </div>
          </div>

          {seriesError ? (
            <div className="card error-card" role="alert">
              <span>
                <strong>Couldn’t load readings.</strong> {seriesError}
              </span>
              <button type="button" onClick={() => setRefreshTick((t) => t + 1)}>
                Retry
              </button>
            </div>
          ) : loading && !observed ? (
            <LoadingSkeleton />
          ) : (
            <>
              {product === 'water_level' && observed && !predicted && (
                <div className="card error-card" role="alert">
                  <span>Predictions unavailable. Surge cannot be calculated.</span>
                  <button type="button" disabled={loading} onClick={() => setRefreshTick((t) => t + 1)}>
                    Retry
                  </button>
                </div>
              )}
              <StatTiles
                points={points}
                predicted={predicted?.readings ?? []}
                product={product}
                nowMs={nowMs}
                units={units}
                floodMinor={selectedStation?.flood_minor}
              />
              <div className={`card chart-card${loading ? ' is-loading' : ''}`}>
                {points.length > 0 ? (
                  <ReadingsChart
                    points={points}
                    product={product}
                    nowMs={nowMs}
                    units={units}
                    floodMinor={selectedStation?.flood_minor}
                  />
                ) : (
                  <p className="placeholder">{loading ? 'Loading readings…' : emptyMessage}</p>
                )}
              </div>
            </>
          )}
        </section>

        <AnomalyFeed
          anomalies={anomalies}
          loading={anomaliesLoading}
          error={anomaliesError}
          onRetry={() => setRefreshTick((t) => t + 1)}
          nowMs={nowMs}
          units={units}
        />
      </main>

      <footer className="app-footer">
        Data: <a href="https://tidesandcurrents.noaa.gov/">NOAA CO-OPS</a> · Map ©{' '}
        <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Built
        with FastAPI, React & SQLite
      </footer>
    </div>
  )
}
