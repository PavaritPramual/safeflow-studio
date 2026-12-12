import { useEffect, useRef, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'
import { DeviceMonitor } from './home-dashboard'
import { isHomeState } from './home-state'
import { readRun, runHistoryUrl } from './run-history'

const api = '/api/v1/home'

type Experiment = { runId: string; home: HomeState; entries: number }
type Action = 'reset' | 'window.open' | 'window.close'

class RunConflict extends Error {}

async function post(path: string, body: object, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (response.status === 409) throw new RunConflict()
  if (!response.ok) throw new Error('Simulator request failed')
  return response.json()
}

export function Experiments() {
  const [run, setRun] = useState<Experiment>()
  const [pending, setPending] = useState<Action>()
  const [error, setError] = useState<string>()
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => active.current?.abort(), [])

  async function perform(action: Action) {
    if (active.current || (action !== 'reset' && (!run || error))) return
    const controller = new AbortController()
    active.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    setPending(action)
    setError(undefined)
    try {
      if (action === 'reset') {
        const result = await post('/reset', { requireRequestIds: true }, signal)
        if (typeof result !== 'object' || result === null ||
          !('runId' in result && typeof result.runId === 'string' && result.runId.trim()) ||
          !('state' in result && isHomeState(result.state))) throw new Error('Invalid reset response')
        if (!controller.signal.aborted) setRun({ runId: result.runId, home: result.state, entries: 0 })
      } else if (run) {
        const requestId = crypto.randomUUID()
        const home = await post('/events', { type: action, expectedRunId: run.runId, requestId }, signal)
        if (!isHomeState(home)) throw new Error('Invalid event response')
        const history = await readRun(run.runId, signal)
        const entry = history?.entries[run.entries]
        if (history?.entries.length !== run.entries + 1 ||
          entry?.sequence !== run.entries + 1 || entry.requestId !== requestId ||
          entry.source !== 'external-event' || entry.event !== action ||
          entry.stateAfter.windowOpen !== home.windowOpen || entry.stateAfter.acOn !== home.acOn ||
          entry.stateAfter.fanOn !== home.fanOn || entry.stateAfter.timeMs !== home.timeMs) {
          throw new Error('Event not confirmed in this run')
        }
        if (!controller.signal.aborted) setRun({ ...run, home, entries: run.entries + 1 })
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof RunConflict) {
        setError('This run no longer accepts events. View its history or start a new run.')
        return
      }
      setError(action === 'reset'
        ? 'Could not confirm a new run. Check that the Rust API is running and try again.'
        : 'Could not confirm the event in this run. View its history or start a new run.')
    } finally {
      active.current = null
      if (!controller.signal.aborted) setPending(undefined)
    }
  }

  return (
    <section className="home-dashboard" aria-labelledby="experiments-title">
      <header className="home-header">
        <h1 id="experiments-title">Experiments</h1>
        <button className="studio-button" disabled={!!pending} onClick={() => void perform('reset')}>
          Start new run
        </button>
      </header>
      {pending && <p role="status">{pending === 'reset' ? 'Starting run…' : 'Confirming window event…'}</p>}
      {error && <p className="home-error" role="alert">{error}</p>}
      {run && (
        <>
          <div className="experiment-run">
            <div><span className="run-source">Run ID</span> <code>{run.runId}</code></div>
            <a href={runHistoryUrl(run.runId)}>View history</a>
          </div>
          {error && <p>Last confirmed state</p>}
          <DeviceMonitor home={run.home} windowControl={
            <button className="studio-button window-button" disabled={!!pending || !!error}
              onClick={() => void perform(run.home.windowOpen ? 'window.close' : 'window.open')}>
              {run.home.windowOpen ? 'Close window' : 'Open window'}
            </button>
          } />
        </>
      )}
    </section>
  )
}
