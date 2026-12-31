import { useEffect, useRef, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'
import { DeviceMonitor } from './home-dashboard'
import { isHomeState } from './home-state'
import { Decision } from './run-history'
import { readRun, type RunEntry } from './run-data'
import { readSnapshot, sameEvidence, useHome } from './simulator'
import { RecentRuns, rememberRun, runHistoryUrl } from './recent-runs'
import { FlaskConical, Play, Send } from 'lucide-react'

const api = '/api/v1/home'

type Experiment = { runId: string; home: HomeState | null; entries: RunEntry[]; halted?: boolean }
type Command = 'ac.off' | 'fan.on'
type Action = Command | 'reset' | 'window.open' | 'window.close'
type Reset = { expectedRunId: string; resetToken: string; requireRequestIds: true }

class RunConflict extends Error {}

async function post(path: string, body: object, signal: AbortSignal) {
  const response = await fetch(api + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (response.status === 409) throw new RunConflict()
  if (!response.ok && !(path === '/commands' && response.status === 500))
    throw new Error('Simulator request failed')
  const payload: unknown = await response.json()
  return { payload, status: response.status }
}

async function start(body: Reset, signal: AbortSignal) {
  const { payload } = await post('/reset', body, signal)
  if (!payload || typeof payload !== 'object' ||
      !('createdRunId' in payload && typeof payload.createdRunId === 'string' && payload.createdRunId.trim()) ||
      !('currentRunId' in payload && typeof payload.currentRunId === 'string' && payload.currentRunId.trim()) ||
      !('isCurrent' in payload && payload.isCurrent === (payload.currentRunId === payload.createdRunId)) ||
      !('replayed' in payload && typeof payload.replayed === 'boolean') ||
      !('state' in payload && isHomeState(payload.state)) ||
      payload.createdRunId === body.expectedRunId)
    throw new Error('Invalid reset response')

  // A recovered reset describes the original creation, never the latest state.
  const id = payload.createdRunId
  const history = await readRun(id, signal)
  const current = await readSnapshot(signal)
  if (!payload.isCurrent || id !== current.runId) return { previous: id, current }
  if (!history || !sameEvidence(history.initialState, payload.state))
    throw new Error('Unconfirmed reset')
  const last = history.entries.at(-1)
  if (!sameEvidence(last ? last.stateAfter : history.initialState, current.home))
    throw new Error('Unconfirmed state')
  return { run: { ...current, entries: history.entries, halted: history.halted } }
}

async function apply(run: Experiment, action: Exclude<Action, 'reset'>, signal: AbortSignal) {
  const requestId = crypto.randomUUID()
  const command = action === 'fan.on' || action === 'ac.off'
  const { payload, status } = await post(command ? '/commands' : '/events', {
    ...(command ? { command: action } : { type: action }),
    expectedRunId: run.runId, requestId,
  }, signal)
  const history = await readRun(run.runId, signal)
  const entry = history?.entries.at(-1)
  if (!history || !entry || entry.requestId !== requestId ||
      !sameEvidence(history.entries.slice(0, -1), run.entries))
    throw new Error('Unconfirmed history')

  if (command) {
    if (entry.source !== 'controlled-command' ||
        !('runId' in entry) || entry.runId !== run.runId || entry.command !== action ||
        !sameEvidence(entry, payload) || !entry.execution || !entry.reasonCode ||
        !entry.model || !entry.rules || !('observedState' in entry) ||
        (entry.outcome === 'allow' ? !entry.predictedState : entry.execution !== 'skipped'))
      throw new Error('Incomplete command')
    const halted = entry.runStatus === 'halted' || entry.execution === 'predictionMismatch' ||
      entry.execution === 'unknown' || entry.execution === 'failed'
    if (halted !== !!history.halted ||
        (entry.outcome === 'allow' && entry.execution === 'skipped' && !halted) ||
        (!!entry.failureReason && !halted) ||
        status !== (halted || entry.outcome === 'invalid' ? 500 : 200))
      throw new Error('Inconsistent command status')
  } else if (entry.source !== 'external-event' || entry.event !== action ||
             !sameEvidence(entry.stateAfter, payload)) {
    throw new Error('Unconfirmed event')
  }

  // A failed read has no current device state. Keep the failure evidence visible.
  if (entry.stateAfter) {
    const current = await readSnapshot(signal)
    if (current.runId !== run.runId || !sameEvidence(entry.stateAfter, current.home))
      throw new RunConflict()
  }
  return { runId: run.runId, home: entry.stateAfter, entries: history.entries, halted: history.halted }
}

function Setup() {
  const home = useHome()
  return (
    <>
      <div className="experiment-grid">
        <section className="home-monitor run-guide">
          <FlaskConical className="guide-icon" aria-hidden />
          <h2>Start a controlled experiment</h2>
          <p>Starting a new run resets the shared simulator for everyone. The preview shows the current home.</p>
          <ol>
            <li>Start a new run to get a run ID.</li>
            <li>Change the window or send a command.</li>
            <li>Review the decision and export the history.</li>
          </ol>
        </section>
        {home.isError
          ? <p className="home-monitor">The simulator preview is unavailable.</p>
          : home.data ? <DeviceMonitor home={home.data} /> : <p>Reading simulator…</p>}
      </div>
      <RecentRuns />
    </>
  )
}

export function Experiments() {
  const [command, setCommand] = useState<Command>('ac.off')
  const [run, setRun] = useState<Experiment>()
  const [pending, setPending] = useState<Action>()
  const [error, setError] = useState<string>()
  const [previous, setPrevious] = useState<string>()
  const [current, setCurrent] = useState<Awaited<ReturnType<typeof readSnapshot>>>()
  const reset = useRef<Reset | null>(null)
  const active = useRef<AbortController | null>(null)
  const last = run?.entries.findLast(entry => entry.source === 'controlled-command')

  useEffect(() => () => active.current?.abort(), [])

  async function perform(action: Action) {
    if (active.current || (action !== 'reset' && (!run || run.halted || error))) return
    const controller = new AbortController()
    active.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    setPending(action)
    setError(undefined)
    setPrevious(undefined)
    setCurrent(undefined)
    try {
      if (action === 'reset') {
        reset.current ??= {
          expectedRunId: (await readSnapshot(signal)).runId,
          resetToken: crypto.randomUUID(),
          requireRequestIds: true,
        }
        const result = await start(reset.current, signal)
        signal.throwIfAborted()
        reset.current = null
        setRun(result.run)
        if (result.run) rememberRun(result.run.runId)
        if (result.current) {
          setPrevious(result.previous)
          setCurrent(result.current)
          setError('Another run is active. The recovered run is read-only.')
        }
      } else if (run) {
        const updated = await apply(run, action, signal)
        signal.throwIfAborted()
        setRun(updated)
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof RunConflict) {
        reset.current = null
        const snapshot = await readSnapshot(signal).catch(() => undefined)
        if (controller.signal.aborted) return
        setCurrent(snapshot)
        setError('This run no longer accepts events. View its history or start a new run.')
      } else {
        setError(action === 'reset'
          ? 'Could not confirm a new run. Check that the Rust API is running and try again.'
          : 'Could not confirm the operation in this run. View its history or start a new run.')
      }
    } finally {
      active.current = null
      if (!controller.signal.aborted) setPending(undefined)
    }
  }

  return (
    <section className="home-dashboard" aria-labelledby="experiments-title">
      <header className="home-header">
        <h1 id="experiments-title">Experiments</h1>
        <button
          className="studio-button primary"
          disabled={!!pending}
          onClick={() => void perform('reset')}
        >
          <Play aria-hidden />
          {error && reset.current ? 'Retry reset' : 'Start new run'}
        </button>
      </header>
      {pending && <p role="status">{pending === 'reset' ? 'Starting run…' : 'Confirming operation…'}</p>}
      {error && (
        <p className="home-error" role="alert">
          {error}
        </p>
      )}
      {previous && <a href={runHistoryUrl(previous)}>Recovered run · {previous}</a>}
      {!run && !current && !pending && !error && <Setup />}
      {current && (
        <section className="experiment-current" aria-label="Current run">
          <p>Current run · <code>{current.runId}</code> (read-only)</p>
          <DeviceMonitor home={current.home} />
        </section>
      )}
      {run && (
        <>
          <div className="experiment-run">
            <div>
              <span className="run-source">Run ID</span> <code>{run.runId}</code>
            </div>
            <a href={runHistoryUrl(run.runId)}>View history</a>
          </div>
          {error && <p>Last confirmed state</p>}
          <div className="experiment-grid">
            <div>
              {run.home ? <DeviceMonitor
                home={run.home}
                windowControl={
                  <button
                    className="studio-button window-button"
                    disabled={!!pending || !!error || run.halted}
                    onClick={() => void perform(run.home?.windowOpen ? 'window.close' : 'window.open')}
                  >
                    {run.home.windowOpen ? 'Close window' : 'Open window'}
                  </button>
                }
              /> : <p role="status">Current device state unknown</p>}
              <div className="send">
                <label htmlFor="proposal">Controlled command</label>
                <select
                  disabled={!!pending || !!error || run.halted}
                  id="proposal"
                  value={command}
                  onChange={(e) => setCommand(e.target.value as Command)}
                >
                  <option>ac.off</option>
                  <option>fan.on</option>
                </select>
                <button
                  className="primary"
                  disabled={!!pending || !!error || run.halted}
                  onClick={() => void perform(command)}
                >
                  <Send aria-hidden /> Send command
                </button>
              </div>
            </div>
            {last?.source === 'controlled-command' ? (
              <section className="home-monitor" aria-label="Latest decision">
                <div className="monitor-header">
                  <h2>Latest decision</h2>
                  <code>#{last.sequence}</code>
                </div>
                <Decision entry={last} />
              </section>
            ) : (
              <section className="home-monitor decision-ready">
                <Send className="guide-icon" aria-hidden />
                <h2>No commands yet</h2>
                <p>Send a controlled command to compare the predicted and observed device states.</p>
              </section>
            )}
          </div>
        </>
      )}
    </section>
  )
}
