import { useEffect, useRef, useState } from 'react'
import type { HomeState } from '../../../packages/contracts/home'
import { DeviceMonitor } from './home-dashboard'
import { isHomeState } from './home-state'
import { Decision, isEntry, readRun, runHistoryUrl, type RunEntry } from './run-history'

const api = '/api/v1/home'

type Experiment = { runId: string; home: HomeState; entries: number; last?: RunEntry; halted?: boolean }
type Command = 'ac.off' | 'fan.on'
type Action = Command | 'reset' | 'window.open' | 'window.close'

class RunConflict extends Error {}

async function post(path: string, body: object, signal: AbortSignal): Promise<unknown> {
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
  if (path === '/commands') {
    if (
      !isEntry(payload) ||
      payload.source !== 'controlled-command' ||
      !payload.execution ||
      !payload.observedState ||
      !payload.model ||
      !payload.rules ||
      !payload.reasonCode ||
      (payload.outcome === 'allow' && !payload.predictedState) ||
      (payload.outcome !== 'allow' && payload.execution !== 'skipped') ||
      (payload.outcome === 'allow' && payload.execution === 'skipped')
    )
      throw new Error('Incomplete command')
    const failure = payload.outcome === 'invalid' || payload.execution === 'predictionMismatch'
    if (response.status !== (failure ? 500 : 200)) throw new Error('Inconsistent command status')
  }
  return payload
}

export function Experiments() {
  const [command, setCommand] = useState<Command>('ac.off')
  const [run, setRun] = useState<Experiment>()
  const [pending, setPending] = useState<Action>()
  const [error, setError] = useState<string>()
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => active.current?.abort(), [])

  async function perform(action: Action) {
    if (active.current || (action !== 'reset' && (!run || run.halted || error))) return
    const controller = new AbortController()
    active.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    setPending(action)
    setError(undefined)
    try {
      if (action === 'reset') {
        const result = await post('/reset', { requireRequestIds: true }, signal)
        if (
          typeof result !== 'object' ||
          result === null ||
          !('runId' in result && typeof result.runId === 'string' && result.runId.trim()) ||
          !('state' in result && isHomeState(result.state))
        )
          throw new Error('Invalid reset response')
        if (!controller.signal.aborted) setRun({ runId: result.runId, home: result.state, entries: 0 })
      } else if (run) {
        const requestId = crypto.randomUUID()
        if (action === 'fan.on' || action === 'ac.off') {
          const reply = await post(
            '/commands',
            { command: action, expectedRunId: run.runId, requestId },
            signal,
          )
          if (
            !isEntry(reply) ||
            reply.source !== 'controlled-command' ||
            reply.command !== action ||
            reply.requestId !== requestId ||
            !('runId' in reply) ||
            reply.runId !== run.runId ||
            reply.sequence !== run.entries + 1
          )
            throw new Error('Invalid command response')
          const history = await readRun(run.runId, signal)
          const entry = history?.entries[run.entries]
          if (
            !history ||
            history.entries.length !== run.entries + 1 ||
            !entry ||
            entry.source !== 'controlled-command' ||
            entry.requestId !== requestId ||
            entry.command !== reply.command ||
            entry.outcome !== reply.outcome ||
            !('runId' in entry) ||
            entry.runId !== run.runId ||
            entry.reasonCode !== reply.reasonCode ||
            entry.reason !== reply.reason ||
            entry.ruleId !== reply.ruleId ||
            JSON.stringify(entry.model) !== JSON.stringify(reply.model) ||
            JSON.stringify(entry.rules) !== JSON.stringify(reply.rules) ||
            JSON.stringify(entry.predictedState) !== JSON.stringify(reply.predictedState) ||
            JSON.stringify(entry.observedState) !== JSON.stringify(reply.observedState) ||
            JSON.stringify(entry.stateBefore) !== JSON.stringify(reply.stateBefore) ||
            (entry.execution === 'predictionMismatch' && !history.halted) ||
            entry.execution !== reply.execution ||
            entry.stateAfter.timeMs !== reply.stateAfter.timeMs ||
            entry.stateAfter.acOn !== reply.stateAfter.acOn ||
            entry.stateAfter.fanOn !== reply.stateAfter.fanOn ||
            entry.stateAfter.windowOpen !== reply.stateAfter.windowOpen
          )
            throw new Error('Unconfirmed command')
          if (!controller.signal.aborted)
            setRun({
              runId: run.runId,
              home: entry.stateAfter,
              entries: entry.sequence,
              last: entry,
              halted: history.halted || entry.execution === 'predictionMismatch',
            })
          return
        }
        const home = await post('/events', { type: action, expectedRunId: run.runId, requestId }, signal)
        if (!isHomeState(home)) throw new Error('Invalid event response')
        const history = await readRun(run.runId, signal)
        const entry = history?.entries[run.entries]
        if (
          history?.entries.length !== run.entries + 1 ||
          entry?.sequence !== run.entries + 1 ||
          entry.requestId !== requestId ||
          entry.source !== 'external-event' ||
          entry.event !== action ||
          entry.stateAfter.windowOpen !== home.windowOpen ||
          entry.stateAfter.acOn !== home.acOn ||
          entry.stateAfter.fanOn !== home.fanOn ||
          entry.stateAfter.timeMs !== home.timeMs
        ) {
          throw new Error('Event not confirmed in this run')
        }
        if (!controller.signal.aborted) setRun({ runId: run.runId, home, entries: run.entries + 1 })
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof RunConflict) {
        setError('This run no longer accepts events. View its history or start a new run.')
        return
      }
      setError(
        action === 'reset'
          ? 'Could not confirm a new run. Check that the Rust API is running and try again.'
          : 'Could not confirm the operation in this run. View its history or start a new run.',
      )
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
          Start new run
        </button>
      </header>
      {pending && <p role="status">{pending === 'reset' ? 'Starting run…' : 'Confirming operation…'}</p>}
      {error && (
        <p className="home-error" role="alert">
          {error}
        </p>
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
              <DeviceMonitor
                home={run.home}
                windowControl={
                  <button
                    className="studio-button window-button"
                    disabled={!!pending || !!error || run.halted}
                    onClick={() => void perform(run.home.windowOpen ? 'window.close' : 'window.open')}
                  >
                    {run.home.windowOpen ? 'Close window' : 'Open window'}
                  </button>
                }
              />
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
                  Send command
                </button>
              </div>
            </div>
            {run.last?.source === 'controlled-command' && (
              <section className="home-monitor" aria-label="Latest decision">
                <div className="monitor-header">
                  <h2>Latest decision</h2>
                  <code>#{run.last.sequence}</code>
                </div>
                <Decision entry={run.last} />
              </section>
            )}
          </div>
        </>
      )}
    </section>
  )
}
