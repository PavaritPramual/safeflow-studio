import { useEffect, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'
import { devices } from './simulator'
import { isHomeState } from './home-state'

type DeviceEntry = {
  sequence: number
  requestId?: string
  stateBefore: HomeState
  stateAfter: HomeState
}

type Reference = { id: string; version: number }
export type RunEntry = DeviceEntry &
  (
    | { source: 'external-event'; event: string }
    | {
        source: 'controlled-command'
        command: string
        outcome: 'allow' | 'deny' | 'invalid'
        reason: string
        ruleId?: string
        execution?: 'applied' | 'skipped' | 'predictionMismatch'
        reasonCode?: string
        model?: Reference
        rules?: Reference[]
        predictedState?: Omit<HomeState, 'timeMs'>
        observedState?: Omit<HomeState, 'timeMs'>
      }
  )

type Run = { runId: string; initialState: HomeState; halted?: boolean; entries: RunEntry[] }
type Result = { run: Run } | { error: string }

function reference(x: unknown): x is Reference {
  return (
    !!x &&
    typeof x === 'object' &&
    'id' in x &&
    typeof x.id === 'string' &&
    'version' in x &&
    Number.isSafeInteger(x.version)
  )
}

function snapshot(x: unknown) {
  return (
    !!x &&
    typeof x === 'object' &&
    'acOn' in x &&
    typeof x.acOn === 'boolean' &&
    'fanOn' in x &&
    typeof x.fanOn === 'boolean' &&
    'windowOpen' in x &&
    typeof x.windowOpen === 'boolean'
  )
}

export function isEntry(value: unknown): value is RunEntry {
  if (
    typeof value !== 'object' ||
    value === null ||
    ('requestId' in value && typeof value.requestId !== 'string') ||
    !(
      'sequence' in value &&
      typeof value.sequence === 'number' &&
      Number.isSafeInteger(value.sequence) &&
      value.sequence > 0
    ) ||
    !('stateBefore' in value && isHomeState(value.stateBefore)) ||
    !('stateAfter' in value && isHomeState(value.stateAfter)) ||
    !('source' in value)
  )
    return false
  if (value.source === 'external-event') return 'event' in value && typeof value.event === 'string'
  return (
    value.source === 'controlled-command' &&
    'command' in value &&
    typeof value.command === 'string' &&
    'outcome' in value &&
    (value.outcome === 'allow' || value.outcome === 'deny' || value.outcome === 'invalid') &&
    'reason' in value &&
    typeof value.reason === 'string' &&
    (!('model' in value) || reference(value.model)) &&
    (!('rules' in value) || (Array.isArray(value.rules) && value.rules.every(reference))) &&
    (!('reasonCode' in value) || typeof value.reasonCode === 'string') &&
    (!('execution' in value) ||
      value.execution === 'applied' ||
      value.execution === 'skipped' ||
      value.execution === 'predictionMismatch') &&
    (!('predictedState' in value) || snapshot(value.predictedState)) &&
    (!('observedState' in value) || snapshot(value.observedState)) &&
    (!('ruleId' in value) || typeof value.ruleId === 'string')
  )
}

function isRun(value: unknown): value is Run {
  return (
    typeof value === 'object' &&
    value !== null &&
    'runId' in value &&
    typeof value.runId === 'string' &&
    'initialState' in value &&
    isHomeState(value.initialState) &&
    'entries' in value &&
    Array.isArray(value.entries) &&
    value.entries.every((v, i) => isEntry(v) && v.sequence === i + 1) &&
    (!('halted' in value) || typeof value.halted === 'boolean')
  )
}

export function runHistoryUrl(runId: string) {
  return `/run-history?runId=${encodeURIComponent(runId)}`
}

export async function readRun(runId: string, signal: AbortSignal) {
  const response = await fetch(`/api/v1/home/runs/${encodeURIComponent(runId)}`, {
    signal,
    cache: 'no-store',
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('History request failed')
  const run: unknown = await response.json()
  if (!isRun(run) || run.runId !== runId) throw new Error('Invalid run history')
  return run
}

function time(ms: number) {
  return `${ms.toLocaleString('en-US')} ms`
}

function RunHistory({ runId }: { runId: string }) {
  const [result, setResult] = useState<Result | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    async function load() {
      try {
        const run = await readRun(runId, signal)
        if (!run) {
          if (!controller.signal.aborted)
            setResult({ error: 'Run not found. Check the run ID and use a simulator with run history.' })
          return
        }
        if (!controller.signal.aborted) setResult({ run })
      } catch {
        if (!controller.signal.aborted)
          setResult({ error: 'Could not load run history. Check the simulator and try again.' })
      }
    }
    void load()
    return () => controller.abort()
  }, [runId, attempt])

  if (!result) return <p role="status">Loading run history…</p>
  if ('error' in result)
    return (
      <div className="home-error">
        <p role="alert">{result.error}</p>
        <button type="button" className="studio-button" onClick={refresh}>
          Retry
        </button>
      </div>
    )

  const { run } = result
  function download() {
    if (!result || !('run' in result)) return
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result.run, null, 2)], { type: 'application/json' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = 'run-' + runId + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const entries = [...run.entries].sort((a, b) => a.sequence - b.sequence)

  function refresh() {
    setResult(null)
    setAttempt((current) => current + 1)
  }

  return (
    <>
      {run.halted && <p role="alert">Run halted · Prediction mismatch</p>}
      <section className="home-monitor run-summary" aria-labelledby="run-start">
        <div className="monitor-header">
          <h2 id="run-start">
            Initial state <span>{time(run.initialState.timeMs)}</span>
          </h2>
          <button type="button" className="studio-button ml-auto" onClick={refresh}>
            Refresh history
          </button>
          <button onClick={download}>Export JSON</button>
        </div>
        <DeviceStates after={run.initialState} />
      </section>
      <section aria-labelledby="run-events">
        <h2 id="run-events" className="run-events-heading">
          Events
        </h2>
        {entries.length === 0 ? (
          <p role="status">No events recorded in this run.</p>
        ) : (
          <>
            <div className="record headings" aria-hidden>
              <span>Step</span>
              <span>Time</span>
              <span>Source</span>
              <span>Action</span>
              <span>Result</span>
            </div>
            <ol className="run-entries">
              {entries.map((entry) => (
                <RunEvent
                  key={entry.sequence}
                  entry={entry}
                  open={entry.sequence === (expanded ?? entries.length)}
                  toggle={() =>
                    setExpanded(entry.sequence === (expanded ?? entries.length) ? 0 : entry.sequence)
                  }
                />
              ))}
            </ol>
          </>
        )}
      </section>
    </>
  )
}

export function Decision({ entry }: { entry: Extract<RunEntry, { source: 'controlled-command' }> }) {
  const result = { allow: 'Allowed', deny: 'Denied', invalid: 'Invalid' }[entry.outcome]
  const mismatch = entry.execution === 'predictionMismatch'
  const label = (r: Reference) => r.id + ' v' + r.version
  return (
    <div className="run-decision">
      <span className="result" data-outcome={entry.outcome}>
        {result} · <code>{entry.command}</code>
      </span>
      <p>{entry.reason}</p>
      {mismatch && <p role="alert">Prediction mismatch. Run halted.</p>}
      <dl className="facts">
        {entry.execution && (
          <>
            <dt>Execution</dt>
            <dd>
              {mismatch ? 'Prediction mismatch' : entry.execution === 'applied' ? 'Applied' : 'Skipped'}
            </dd>
          </>
        )}
        {entry.model && (
          <>
            <dt>Model</dt>
            <dd>{label(entry.model)}</dd>
          </>
        )}
        {entry.rules?.length ? (
          <>
            <dt>Rules</dt>
            <dd>{entry.rules.map(label).join(', ')}</dd>
          </>
        ) : null}
        {entry.ruleId && (
          <>
            <dt>Rule ID</dt>
            <dd>{entry.ruleId}</dd>
          </>
        )}
        {entry.reasonCode && (
          <>
            <dt>Reason</dt>
            <dd>
              <code>{entry.reasonCode}</code>
            </dd>
          </>
        )}
      </dl>
      <div className="compare-wrap">
        <table className="comparison">
          <thead>
            <tr>
              <th>Device</th>
              <th>Before</th>
              <th>Predicted</th>
              <th>Observed</th>
            </tr>
          </thead>
          <tbody>
            {devices.map(({ field, name, on, off }) => (
              <tr key={field}>
                <td>{name}</td>
                <td>{entry.stateBefore[field] ? on : off}</td>
                <td>{entry.predictedState ? (entry.predictedState[field] ? on : off) : '—'}</td>
                <td>{(entry.observedState ?? entry.stateAfter)[field] ? on : off}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function DeviceStates({ before, after }: { before?: HomeState; after: HomeState }) {
  return (
    <dl className="run-device-states">
      {devices.map(({ name, field, on, off }) => (
        <div key={field}>
          <dt>{name}</dt>
          <dd data-changed={before !== undefined && before[field] !== after[field]}>
            {before === undefined ? (
              after[field] ? (
                on
              ) : (
                off
              )
            ) : (
              <>
                <span className="run-before">{before[field] ? on : off}</span> → {after[field] ? on : off}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function RunEvent({ entry, open, toggle }: { entry: RunEntry; open: boolean; toggle: () => void }) {
  const event = entry.source === 'external-event'
  return (
    <li className="run-entry" value={entry.sequence}>
      <button className="record" aria-expanded={open} onClick={toggle}>
        <code>#{entry.sequence}</code>
        <span>{time(entry.stateBefore.timeMs)}</span>
        <span className="origin">{event ? 'External event' : 'Controlled command'}</span>
        <code>{event ? entry.event : entry.command}</code>
        <span className="result" data-outcome={event ? 'event' : entry.outcome}>
          {event ? 'Applied' : { allow: 'Allowed', deny: 'Denied', invalid: 'Invalid' }[entry.outcome]}
        </span>
      </button>
      <div className="record-body" hidden={!open}>
        {!event && <Decision entry={entry} />}
        {entry.stateBefore.timeMs !== entry.stateAfter.timeMs && (
          <p className="run-unchanged">State retained from {time(entry.stateAfter.timeMs)}.</p>
        )}
        <DeviceStates before={entry.stateBefore} after={entry.stateAfter} />
      </div>
    </li>
  )
}

export function RunHistoryPage() {
  const runId = new URLSearchParams(location.search).get('runId')?.trim() ?? ''
  return (
    <section className="home-dashboard" aria-labelledby="history-title">
      <header className="home-header">
        <h1 id="history-title">Run History</h1>
      </header>
      <form className="run-lookup" action="/run-history" method="get">
        <label htmlFor="history-run-id">Run ID</label>
        <div>
          <input
            id="history-run-id"
            name="runId"
            defaultValue={runId}
            required
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
          />
          <button className="studio-button" type="submit">
            View run
          </button>
        </div>
      </form>
      {runId ? (
        <RunHistory key={runId} runId={runId} />
      ) : (
        <p className="run-source">Enter the run ID returned when you reset the simulator.</p>
      )}
    </section>
  )
}
