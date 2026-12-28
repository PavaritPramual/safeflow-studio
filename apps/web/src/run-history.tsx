import { useEffect, useRef, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'
import { devices } from './simulator'
import { isHomeState } from './home-state'
import { StateCode } from './state-code'
import { StepEvidence } from './step-evidence'
import { RecentRuns } from './recent-runs'
import { Ban, CircleCheck, CirclePause, Download, FolderOpen, Search, TriangleAlert } from 'lucide-react'

type DeviceEntry = {
  sequence: number
  requestId?: string
  stateBefore: HomeState
  stateAfter: HomeState | null
}

type Reference = { id: string; version: number }
export type RunEntry = DeviceEntry &
  (
    | { source: 'external-event'; event: string; stateAfter: HomeState }
    | {
        source: 'controlled-command'
        command: string
        outcome: 'allow' | 'deny' | 'invalid'
        reason: string
        ruleId?: string
        execution?: 'applied' | 'skipped' | 'predictionMismatch' | 'unknown' | 'failed'
        runStatus?: 'running' | 'halted'
        failureReason?: string | null
        attemptCount?: number
        readStatus?: 'observed' | 'notRead' | 'unknown'
        reasonCode?: string
        transitionId?: string | null
        evaluatedTransitionId?: string | null
        appliedTransitionId?: string | null
        model?: Reference
        rules?: Reference[]
        predictedState?: Omit<HomeState, 'timeMs'>
        observedState?: Omit<HomeState, 'timeMs'> | null
      }
  )

export type Run = { runId: string; initialState: HomeState; halted?: boolean; entries: RunEntry[] }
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

function validReadback(value: object) {
  const observed = 'observedState' in value ? value.observedState : undefined
  if (!('readStatus' in value)) return observed === undefined || snapshot(observed)
  if (value.readStatus === 'observed') return snapshot(observed)
  return (value.readStatus === 'notRead' || value.readStatus === 'unknown') && observed === null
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
    !('stateAfter' in value) ||
    !('source' in value)
  )
    return false
  if (value.source === 'external-event')
    return 'event' in value && typeof value.event === 'string' && isHomeState(value.stateAfter)
  const unknown = 'execution' in value && value.execution === 'unknown'
  return (
    value.source === 'controlled-command' &&
    (unknown
      ? value.stateAfter === null && 'readStatus' in value && value.readStatus === 'unknown'
      : isHomeState(value.stateAfter)) &&
    (!('runStatus' in value) || value.runStatus === 'running' || value.runStatus === 'halted') &&
    (!('failureReason' in value) || value.failureReason === null || typeof value.failureReason === 'string') &&
    (!('attemptCount' in value) ||
      (Number.isSafeInteger(value.attemptCount) && 'attempts' in value &&
        Array.isArray(value.attempts) && value.attemptCount === value.attempts.length)) &&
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
      unknown ||
      value.execution === 'failed' ||
      value.execution === 'predictionMismatch') &&
    (!('predictedState' in value) || snapshot(value.predictedState)) &&
    validReadback(value) &&
    (!('ruleId' in value) || typeof value.ruleId === 'string')
  )
}

function isRun(value: unknown): value is Run {
  return (
    typeof value === 'object' &&
    value !== null &&
    'runId' in value &&
    typeof value.runId === 'string' && value.runId.trim().length > 0 &&
    'initialState' in value &&
    isHomeState(value.initialState) &&
    'entries' in value &&
    Array.isArray(value.entries) &&
    value.entries.every((v, i) => isEntry(v) && v.sequence === i + 1 &&
      (!('runId' in v) || v.runId === value.runId)) &&
    (!('halted' in value) || typeof value.halted === 'boolean')
  )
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

  function refresh() {
    setResult(null)
    setAttempt((current) => current + 1)
  }

  return <HistoryDetails run={result.run} refresh={refresh} />
}

function matchesStep(entry: RunEntry, query: string, filter: string) {
  const event = entry.source === 'external-event'
  if (filter === 'event' && !event) return false
  if (filter === 'halted' && (event || !isHalted(entry))) return false
  if (['allow', 'deny', 'invalid'].includes(filter) && (event || filter !== entry.outcome)) return false
  if (!query) return true
  const fields = event ? [entry.event] : [
    entry.command, entry.outcome, entry.execution, entry.ruleId, entry.reason, entry.reasonCode, entry.failureReason,
    entry.transitionId, entry.evaluatedTransitionId, entry.appliedTransitionId,
    entry.model?.id, ...(entry.rules?.map((rule) => rule.id) ?? []),
  ]
  return [entry.requestId, '#' + entry.sequence, entry.source, ...fields].some(
    value => typeof value === 'string' && value.toLowerCase().includes(query),
  )
}

function isHalted(entry: Extract<RunEntry, { source: 'controlled-command' }>) {
  return entry.runStatus === 'halted' || entry.execution === 'predictionMismatch'
}

function HistoryDetails({ run, refresh }: { run: Run; refresh?: () => void }) {
  const [expanded, setExpanded] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')

  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = 'run-' + run.runId + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const query = search.trim().toLowerCase()
  const entries = !query && filter === 'all'
    ? run.entries
    : run.entries.filter(entry => matchesStep(entry, query, filter))
  const openStep = expanded ?? entries.at(-1)?.sequence

  return (
    <>
      {run.halted && <p className="home-error" role="status">Run halted</p>}
      <section className="home-monitor run-summary" aria-labelledby="run-start">
        <div className="monitor-header">
          <h2 id="run-start">
            Initial state <span>{time(run.initialState.timeMs)}</span>
          </h2>
          <StateCode state={run.initialState} label="Initial state" />
          {refresh && (
            <button type="button" className="studio-button ml-auto" onClick={refresh}>
              Refresh history
            </button>
          )}
          <button onClick={download}><Download aria-hidden /> Export JSON</button>
        </div>
        <DeviceStates after={run.initialState} />
      </section>
      <section aria-labelledby="run-events">
        <div className="history-tools">
          <h2 id="run-events">Events <span aria-live="polite">{entries.length} of {run.entries.length}</span></h2>
          {run.entries.length > 0 && (
            <>
              <label className="search-step">
                <Search aria-hidden />
                <input type="search" aria-label="Search events" placeholder="Command, reason or ID"
                  value={search} onChange={event => { setSearch(event.target.value); setExpanded(null) }} />
              </label>
              <select aria-label="Filter events" value={filter}
                onChange={event => { setFilter(event.target.value); setExpanded(null) }}>
                <option value="all">All steps</option>
                <option value="event">External events</option>
                <option value="allow">Allowed</option>
                <option value="deny">Denied</option>
                <option value="invalid">Invalid</option>
                <option value="halted">Halted</option>
              </select>
            </>
          )}
        </div>
        {run.entries.length === 0 ? (
          <p role="status">No events recorded in this run.</p>
        ) : !entries.length ? (
          <div className="no-matches">
            <p role="status">No matching events.</p>
            <button onClick={() => { setSearch(''); setFilter('all'); setExpanded(null) }}>Clear filters</button>
          </div>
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
                  open={entry.sequence === openStep}
                  toggle={() => setExpanded(entry.sequence === openStep ? 0 : entry.sequence)}
                />
              ))}
            </ol>
          </>
        )}
      </section>
    </>
  )
}

export const resultIcons = { allow: CircleCheck, deny: Ban, invalid: TriangleAlert }

export function Decision({ entry }: { entry: Extract<RunEntry, { source: 'controlled-command' }> }) {
  const Icon = resultIcons[entry.outcome]
  const result = { allow: 'Allowed', deny: 'Denied', invalid: 'Invalid' }[entry.outcome]
  const execution = entry.execution && {
    predictionMismatch: 'Prediction mismatch', applied: 'Applied', skipped: 'Skipped',
    unknown: 'Unknown', failed: 'Failed',
  }[entry.execution]
  const noReading = entry.readStatus === 'notRead' ? 'Not read'
    : entry.readStatus === 'unknown' ? 'Unknown' : 'Not recorded'
  const failure = entry.failureReason ?? (entry.execution === 'predictionMismatch' ? 'Prediction mismatch' : null)
  const label = (r: Reference) => r.id + ' v' + r.version
  return (
    <div className="run-decision">
      <span className="result" data-outcome={entry.outcome}>
        <Icon aria-hidden /> {result} · <code>{entry.command}</code>
      </span>
      <p>{entry.reason}</p>
      {(failure || entry.runStatus === 'halted') && (
        <p className="home-error" role="alert">Run halted{failure && <> · {failure}</>}</p>
      )}
      <dl className="facts">
        {entry.execution && (
          <>
            <dt>Execution</dt>
            <dd>{execution}</dd>
          </>
        )}
        {entry.attemptCount !== undefined && (
          <>
            <dt>Device attempts</dt>
            <dd>{entry.attemptCount}</dd>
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
                <td>{entry.observedState ? (entry.observedState[field] ? on : off) : noReading}</td>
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
  const halted = !event && isHalted(entry)
  const Icon = event ? CircleCheck : halted ? CirclePause : resultIcons[entry.outcome]
  return (
    <li className="run-entry" value={entry.sequence}>
      <button className="record" aria-expanded={open} onClick={toggle}>
        <code>#{entry.sequence}</code>
        <span>{time(entry.stateBefore.timeMs)}</span>
        <span className="origin">{event ? 'External event' : 'Controlled command'}</span>
        <code>{event ? entry.event : entry.command}</code>
        <span className="result" data-outcome={event ? 'event' : halted ? 'halted' : entry.outcome}>
          <Icon aria-hidden /> {event ? 'Applied' : halted
            ? 'Halted' : { allow: 'Allowed', deny: 'Denied', invalid: 'Invalid' }[entry.outcome]}
        </span>
      </button>
      <div className="record-body" hidden={!open}>
        {!event && <Decision entry={entry} />}
        {entry.stateAfter && entry.stateBefore.timeMs !== entry.stateAfter.timeMs && (
          <p className="run-unchanged">State retained from {time(entry.stateAfter.timeMs)}.</p>
        )}
        {entry.stateAfter && <DeviceStates before={entry.stateBefore} after={entry.stateAfter} />}
        {open && <StepEvidence entry={entry} />}
      </div>
    </li>
  )
}

export function RunHistoryPage() {
  const runId = new URLSearchParams(location.search).get('runId')?.trim() ?? ''
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<Result | 'loading' | null>(null)

  async function openFile(input: HTMLInputElement) {
    const selected = input.files?.[0]
    if (!selected) return
    input.value = ''
    setFile('loading')
    try {
      const data: unknown = JSON.parse(await selected.text())
      if (!isRun(data)) throw new Error('Invalid evidence')
      setFile({ run: data })
    } catch {
      setFile({ error: 'Could not read this file. Choose a complete run JSON with steps in order.' })
    }
  }

  return (
    <section className="home-dashboard" aria-labelledby="history-title">
      <header className="home-header">
        <h1 id="history-title">Run History</h1>
        <input ref={picker} type="file" hidden accept=".json,application/json"
          onChange={event => void openFile(event.currentTarget)} />
        <button className="studio-button" disabled={file === 'loading'} onClick={() => picker.current?.click()}>
          <FolderOpen aria-hidden /> Open JSON
        </button>
      </header>
      <form className="run-lookup" action="/run-history" method="get">
        <label htmlFor="history-run-id">Run ID</label>
        <div>
          <input
            id="history-run-id"
            key={runId}
            name="runId"
            defaultValue={runId}
            placeholder="Enter a run ID"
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
      {file === 'loading' ? (
        <p role="status">Reading file…</p>
      ) : file ? (
        <>
          <div className="experiment-run">
            {'run' in file
              ? <span>Local file · Read-only · <code>{file.run.runId}</code></span>
              : <p role="alert">{file.error}</p>}
            <button className="studio-button" onClick={() => setFile(null)}>Close file</button>
          </div>
          {'run' in file && <HistoryDetails run={file.run} />}
        </>
      ) : runId ? (
        <RunHistory key={runId} runId={runId} />
      ) : (
        <>
          <p className="run-source">Use a run ID from Experiments or open an exported JSON file on this device.</p>
          <RecentRuns />
        </>
      )}
    </section>
  )
}
