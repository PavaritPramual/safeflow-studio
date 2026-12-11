import { useEffect, useRef, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'

const api = '/api/v1/home'

function isHomeState(value: unknown): value is HomeState {
  return typeof value === 'object' && value !== null &&
    'windowOpen' in value && typeof value.windowOpen === 'boolean' &&
    'acOn' in value && typeof value.acOn === 'boolean' &&
    'fanOn' in value && typeof value.fanOn === 'boolean' &&
    'timeMs' in value && typeof value.timeMs === 'number' &&
    Number.isFinite(value.timeMs) && value.timeMs >= 0
}

async function readHome(signal: AbortSignal) {
  const response = await fetch(`${api}/state`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Simulator state is unavailable')
  const value: unknown = await response.json()
  if (!isHomeState(value)) throw new Error('Invalid simulator state')
  return value
}

type Operation = 'read' | 'change' | 'idle'
type DashboardState = { home?: HomeState; operation: Operation; error?: string }

export function HomeDashboard() {
  const [view, setView] = useState<DashboardState>({ operation: 'read' })
  const active = useRef<AbortController | null>(null)

  async function sync(openWindow?: boolean) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const operation = openWindow === undefined ? 'read' : 'change'
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    setView(({ home }) => ({ home, operation }))
    try {
      if (openWindow !== undefined) {
        const response = await fetch(`${api}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: openWindow ? 'window.open' : 'window.close' }),
          signal,
        })
        if (!response.ok) throw new Error('Window event failed')
      }
      const home = await readHome(signal)
      if (!controller.signal.aborted) setView({ home, operation: 'idle' })
    } catch {
      if (!controller.signal.aborted) {
        const error = operation === 'change'
          ? 'Could not confirm the window update. Refresh before trying again.'
          : 'Could not read the simulator. Check that the API is running, then try again.'
        setView(({ home }) => ({ home, operation: 'idle', error }))
      }
    } finally {
      if (active.current === controller) active.current = null
    }
  }

  useEffect(() => {
    void sync()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [])

  const busy = view.operation !== 'idle'
  const home = view.home
  const status = view.operation === 'change' ? 'Updating window…'
    : view.operation === 'read' ? 'Reading simulator…'
    : view.error ? (home ? 'Last known state' : 'Simulator unavailable')
    : 'Simulator connected'

  return (
    <section className="home-dashboard" aria-labelledby="home-title">
      <header className="home-header">
        <div>
          <h1 id="home-title">Home Dashboard</h1>
          <p role="status" className="connection" data-ready={!!home && !busy && !view.error}>
            <span aria-hidden="true" className="connection-dot" />
            {status}
          </p>
        </div>
        <button className="studio-button" disabled={busy} onClick={() => void sync()}>
          {view.error ? 'Retry' : 'Refresh'}
        </button>
      </header>

      {view.error && <p className="home-error" role="alert">{view.error}</p>}

      {home && (
        <section className="home-monitor" aria-labelledby="device-title">
          <div className="monitor-header">
            <h2 id="device-title">Devices</h2>
            <span>Simulation time <strong>{home.timeMs.toLocaleString('en-US')} ms</strong></span>
          </div>
          <div className="device-grid">
            <DeviceCard name="Window" state={home.windowOpen ? 'Open' : 'Closed'} active={home.windowOpen}>
              <button className="studio-button window-button" disabled={busy || !!view.error}
                onClick={() => void sync(!home.windowOpen)}>
                {home.windowOpen ? 'Close window' : 'Open window'}
              </button>
            </DeviceCard>
            <DeviceCard name="Air conditioner" state={home.acOn ? 'On' : 'Off'} active={home.acOn} />
            <DeviceCard name="Fan" state={home.fanOn ? 'On' : 'Off'} active={home.fanOn} />
          </div>
        </section>
      )}
    </section>
  )
}

function DeviceCard({ name, state, active, children }: {
  name: string; state: string; active: boolean; children?: React.ReactNode
}) {
  return (
    <article className="device-card" aria-label={name}>
      <h3>{name}</h3>
      <p className="device-state" data-active={active}>{state}</p>
      {children}
    </article>
  )
}
