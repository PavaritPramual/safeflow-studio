import { useEffect, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'
import { isHomeState } from './home-state'

type DeviceEntry = {
  sequence: number
  requestId?: string
  stateBefore: HomeState
  stateAfter: HomeState
}

type RunEntry = DeviceEntry & (
  | { source: 'external-event'; event: string }
  | { source: 'controlled-command'; command: string; outcome: 'allow' | 'deny' | 'invalid'; reason: string; ruleId?: string }
)

type Run = { runId: string; initialState: HomeState; entries: RunEntry[] }
type Result = { run: Run } | { error: string }

function isEntry(value: unknown): value is RunEntry {
  if (typeof value !== 'object' || value === null ||
    ('requestId' in value && typeof value.requestId !== 'string') ||
    !('sequence' in value && typeof value.sequence === 'number' && Number.isSafeInteger(value.sequence) && value.sequence > 0) ||
    !('stateBefore' in value && isHomeState(value.stateBefore)) ||
    !('stateAfter' in value && isHomeState(value.stateAfter)) || !('source' in value)) return false
  if (value.source === 'external-event') return 'event' in value && typeof value.event === 'string'
  return value.source === 'controlled-command' && 'command' in value && typeof value.command === 'string' &&
    'outcome' in value && (value.outcome === 'allow' || value.outcome === 'deny' || value.outcome === 'invalid') &&
    'reason' in value && typeof value.reason === 'string' &&
    (!('ruleId' in value) || typeof value.ruleId === 'string')
}

function isRun(value: unknown): value is Run {
  return typeof value === 'object' && value !== null && 'runId' in value && typeof value.runId === 'string' &&
    'initialState' in value && isHomeState(value.initialState) &&
    'entries' in value && Array.isArray(value.entries) && value.entries.every(isEntry)
}

export function runHistoryUrl(runId: string) {
  return `/run-history?runId=${encodeURIComponent(runId)}`
}

export async function readRun(runId: string, signal: AbortSignal) {
  const response = await fetch(`/api/v1/home/runs/${encodeURIComponent(runId)}`, { signal, cache: 'no-store' })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('History request failed')
  const run: unknown = await response.json()
  if (!isRun(run) || run.runId !== runId) throw new Error('Invalid run history')
  return run
}

const devices = [
  { name: 'Window', field: 'windowOpen', on: 'Open', off: 'Closed' },
  { name: 'Air conditioner', field: 'acOn', on: 'On', off: 'Off' },
  { name: 'Fan', field: 'fanOn', on: 'On', off: 'Off' },
] as const

function time(ms: number) {
  return `${ms.toLocaleString('en-US')} ms`
}

function RunHistory({ runId }: { runId: string }) {
  const [result, setResult] = useState<Result | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    async function load() {
      try {
        const run = await readRun(runId, signal)
        if (!run) {
          if (!controller.signal.aborted) setResult({ error: 'Run not found. Check the run ID and use a simulator with run history.' })
          return
        }
        if (!controller.signal.aborted) setResult({ run })
      } catch {
        if (!controller.signal.aborted) setResult({ error: 'Could not load run history. Check the simulator and try again.' })
      }
    }
    void load()
    return () => controller.abort()
  }, [runId, attempt])

  if (!result) return <p role="status">Loading run history…</p>
  if ('error' in result) return (
    <div className="home-error">
      <p role="alert">{result.error}</p>
      <button type="button" className="studio-button" onClick={refresh}>Retry</button>
    </div>
  )

  const { run } = result
  const entries = [...run.entries].sort((a, b) => a.sequence - b.sequence)

  function refresh() {
    setResult(null)
    setAttempt((current) => current + 1)
  }

  return (
    <>
      <section className="home-monitor run-summary" aria-labelledby="run-start">
        <div className="monitor-header">
          <h2 id="run-start">Initial state <span>{time(run.initialState.timeMs)}</span></h2>
          <button type="button" className="studio-button" onClick={refresh}>Refresh history</button>
        </div>
        <DeviceStates after={run.initialState} />
      </section>
      <section aria-labelledby="run-events">
        <h2 id="run-events" className="run-events-heading">Events</h2>
        {entries.length === 0
          ? <p role="status">No events recorded in this run.</p>
          : <ol className="run-entries">
            {entries.map((entry) => <RunEvent key={entry.sequence} entry={entry} />)}
          </ol>}
      </section>
    </>
  )
}

function DeviceStates({ before, after }: { before?: HomeState; after: HomeState }) {
  return (
    <dl className="run-device-states">
      {devices.map(({ name, field, on, off }) => (
        <div key={field}>
          <dt>{name}</dt>
          <dd data-changed={before !== undefined && before[field] !== after[field]}>
            {before === undefined ? (after[field] ? on : off)
              : <><span className="run-before">{before[field] ? on : off}</span> → {after[field] ? on : off}</>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function RunEvent({ entry }: { entry: RunEntry }) {
  const external = entry.source === 'external-event'
  const changed = devices.some(({ field }) => entry.stateBefore[field] !== entry.stateAfter[field])
  return (
    <li className="home-monitor run-entry" value={entry.sequence}>
      <div className="run-entry-header">
        <div>
          <span className="run-source">{external ? 'External event' : 'Controlled command'}</span>
          <h3><code>{external ? entry.event : entry.command}</code></h3>
        </div>
        <span>{time(entry.stateBefore.timeMs)}</span>
      </div>
      {!external && <p className="run-decision">
        <strong>{{ allow: 'Allowed', deny: 'Denied', invalid: 'Invalid' }[entry.outcome]}</strong>
        {entry.reason && <> · {entry.reason}</>}
        {entry.ruleId && <> · <code>{entry.ruleId}</code></>}
      </p>}
      {changed || entry.stateBefore.timeMs === entry.stateAfter.timeMs
        ? null
        : <p className="run-unchanged">State retained from {time(entry.stateAfter.timeMs)}.</p>}
      <DeviceStates before={entry.stateBefore} after={entry.stateAfter} />
    </li>
  )
}

export function RunHistoryPage() {
  const runId = new URLSearchParams(location.search).get('runId')?.trim() ?? ''
  return (
    <section className="home-dashboard" aria-labelledby="history-title">
      <header className="home-header"><h1 id="history-title">Run History</h1></header>
      <form className="run-lookup" action="/run-history" method="get">
        <label htmlFor="history-run-id">Run ID</label>
        <div>
          <input id="history-run-id" name="runId" defaultValue={runId} required spellCheck={false}
            autoCapitalize="none" autoComplete="off" />
          <button className="studio-button" type="submit">View run</button>
        </div>
      </form>
      {runId ? <RunHistory key={runId} runId={runId} /> : <p className="run-source">Enter the run ID returned when you reset the simulator.</p>}
    </section>
  )
}
