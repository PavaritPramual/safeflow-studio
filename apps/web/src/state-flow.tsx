import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, ArrowRight, ArrowUpRight, Ban, CircleCheck, CirclePause, LayoutGrid, Radio, RotateCw, TriangleAlert, Zap } from 'lucide-react'
import { firstGap, readRun, type Run, type RunEntry } from './run-data'
import { devices, readSnapshot, sameEvidence } from './simulator'
import { runHistoryUrl } from './recent-runs'
import { stateCode } from './state-code'
import { ObservedGraph } from './observed-graph'
import { InspectButton } from './decision-inspector'
import { Playback, usePlayback } from './flow-playback'
import './state-flow.css'
import './observed-graph.css'

// The simulator can reset while history is being read. Never splice two runs
// or substitute predicted device values for an unknown outcome.
async function readFlow({ signal }: { signal: AbortSignal }) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(8000)])
  const { runId } = await readSnapshot(timeout)
  const history = await readRun(runId, timeout)
  if (!history) throw new Error('Run unavailable')
  const current = await readSnapshot(timeout)
  if (current.runId !== runId) throw new Error('Run changed')
  if (firstGap(history)) throw new Error('Incomplete history')
  const previous = history.entries.length ? history.entries.at(-1)!.stateAfter : history.initialState
  if (previous && !sameEvidence(previous, current.home)) throw new Error('State changed during read')
  return history
}

export const resultIcons = { allow: CircleCheck, deny: Ban, invalid: TriangleAlert }
const action = (step: RunEntry) => step.source === 'external-event' ? step.event : step.command
const outcome = (step: RunEntry) => step.source === 'external-event' ? 'External event'
  : { allow: 'Allowed', deny: 'Denied', invalid: 'Invalid' }[step.outcome]

function Outcome({ step }: { step: RunEntry }) {
  const command = step.source === 'controlled-command'
  const Icon = command ? resultIcons[step.outcome] : Zap
  return <span className="result" data-outcome={command ? step.outcome : 'event'}>
    <Icon aria-hidden /> {outcome(step)}
  </span>
}

function StateNode({ code, label, active = false }: { code: string; label: string; active?: boolean }) {
  return <div className="flow-node" data-active={active}>
    <code>{code}</code><span>{label}</span>
  </div>
}

function StepDiagram({ run, step, graph, compact, pin, speed }: {
  run: Run; step?: RunEntry; graph: boolean; compact: boolean; pin: () => void; speed: number
}) {
  const before = step?.stateBefore ?? run.initialState
  const after = step ? step.stateAfter : run.initialState
  const from = stateCode(before)
  const to = after && stateCode(after)
  const command = step?.source === 'controlled-command' ? step : null
  const applied = command?.appliedTransitionId
  const execution = command?.execution && {
    applied: 'Applied', skipped: 'Skipped', failed: 'Failed', predictionMismatch: 'Prediction mismatch', unknown: 'Unknown',
  }[command.execution]
  return (
    <div className="flow-inspector">
      <div className="flow-stage">
        {step && <div className="flow-summary">
          {graph && <code>{action(step)}</code>}
          <span>Step {step.sequence}</span><Outcome step={step} />{execution && <span>{execution}</span>}
          {command && <InspectButton entry={command} pin={pin} />}
        </div>}
        {graph ? <ObservedGraph run={run} step={step} compact={compact} speed={speed} /> : (
          <div className="flow-graph" role="img" aria-label={step
            ? 'WAF ' + from + ' · ' + action(step) + ' · ' + outcome(step) + ' · ' + (to ?? 'Unknown')
            : 'Initial WAF ' + from}>
            {!step ? <StateNode code={from} label="Initial state" active /> : to === from ? (
              <div className="flow-stay">
                <code>{action(step)}</code>
                <StateNode code={from} label="No state change" active />
              </div>
            ) : (
              <>
                <StateNode code={from} label="Before" />
                <div className="flow-edge" data-unknown={!to}>
                  <code>{action(step)}</code>
                  <div>{to && <><i /><ArrowRight /></>}</div>
                </div>
                <StateNode code={to ?? '?'} label={to ? 'After' : 'Unknown'} active={!!to} />
              </>
            )}
          </div>
        )}
        <div className="flow-caption">
          {graph && step && <strong>{from} → {to ?? 'Unknown'}{from === to && ' · No state change'}</strong>}
          {command ? <>{command.reason}
            {typeof applied === 'string' && <small>Applied transition · <code>{applied}</code></small>}
          </> : step ? 'External event recorded by the simulator.' : run.entries.length ? 'Initial state' : 'No recorded steps yet.'}
        </div>
      </div>
      <div className="flow-devices">
        {devices.map(({ name, field, letter, icon: Icon, on, off }) => {
          const changed = after && before[field] !== after[field]
          return <div key={field}>
            <span><Icon aria-hidden />{name}</span>
            <strong><code>{letter}</code>{changed && <>{before[field] ? on : off}<ArrowRight aria-label="to" /></>}
              {after ? after[field] ? on : off : 'Unknown'}
            </strong>
          </div>
        })}
      </div>
    </div>
  )
}

export function FlowRun({ run, graph, setGraph, recorded = false }: {
  run: Run; graph: boolean; setGraph: (value: boolean) => void; recorded?: boolean
}) {
  const player = usePlayback(run.entries)
  const { index, total, following, playing, seek } = player
  const step = run.entries[index - 1]
  const visual = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 560))
    observer.observe(visual.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const parent = list.current
    const selected = parent?.querySelector('button[aria-pressed="true"]')
    if (!parent || !selected) return
    const container = parent.getBoundingClientRect()
    const row = selected.getBoundingClientRect()
    if (row.top < container.top) parent.scrollTop += row.top - container.top
    else if (row.bottom > container.bottom) parent.scrollTop += row.bottom - container.bottom
  }, [index, total])
  return (
    <>
      <div className="flow-meta">
        <span>Run <code>{run.runId}</code></span>
        {run.halted && <strong><CirclePause /> Run halted</strong>}
        {recorded ? <span className="ml-auto">Recorded · Read-only</span>
          : <a href={runHistoryUrl(run.runId)}>View history <ArrowUpRight /></a>}
      </div>
      <div className="flow-body">
        <div className="flow-visual" ref={visual} data-graph={graph}>
          <div className="flow-strip">
            <div role="group" aria-label="WAF view" className="flow-switch">
              <button aria-pressed={!graph} onClick={() => { if (playing) seek(index); setGraph(false) }}>Step</button>
              <button aria-pressed={graph} onClick={() => setGraph(true)}>Graph</button>
            </div>
            <span aria-live="polite">{!index ? 'Initial state' : (playing ? 'Playing' : following && !recorded ? 'Latest' : 'Reviewing') + ' · Step ' + index}</span>
            {!recorded && !following && <button onClick={() => seek(null)}>Follow latest</button>}
          </div>
          {(graph || recorded) && <Playback player={player} />}
          <StepDiagram key={graph ? 'graph' : index} run={run} step={step} graph={graph} compact={compact}
            pin={() => seek(index)} speed={player.speed} />
        </div>
        <section className="flow-list" aria-label="Run steps">
          <div className="flow-strip"><h3>Steps · {total}</h3><span>{recorded ? 'Oldest first' : 'Newest first'}</span></div>
          {!total && <p>{recorded ? 'No recorded steps.' : 'Start a run or send a command in Experiments to see the steps here.'}</p>}
          <div className="flow-scroll" ref={list}>
            {(recorded ? run.entries : run.entries.slice().reverse()).map((entry) => (
              <button key={entry.sequence} aria-pressed={step?.sequence === entry.sequence}
                onClick={() => seek(entry.sequence === total ? null : entry.sequence)}>
                <span>#{entry.sequence}</span><code>{action(entry)}</code>
                <Outcome step={entry} />
                <code>{stateCode(entry.stateBefore)} → {entry.stateAfter ? stateCode(entry.stateAfter) : '?'}</code>
              </button>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}

export function StateFlow({ close }: { close: () => void }) {
  const [graph, setGraph] = useState(false)
  const flow = useQuery({
    queryKey: ['standard-home', 'state-flow'],
    queryFn: readFlow, retry: false, gcTime: 0, refetchInterval: 3000, refetchIntervalInBackground: false,
  })
  const unavailable = flow.isError || flow.isPaused
  return (
    <section className="dashboard flow-dashboard">
      <header className="home-header">
        <h1>Dashboard</h1>
        <button onClick={close}><LayoutGrid />Device board</button>
      </header>
      <section className="state-flow" aria-label="State flow">
        <div className="toolbar">
          <Activity /><h2>State flow</h2><small>Preview</small>
          <span><Radio />{unavailable ? 'Unavailable' : 'Checks every 3 s'}</span>
        </div>
        {unavailable ? (
          <div className="flow-message">
            <p role="alert">Could not confirm the current run. Waiting for a consistent snapshot and history.</p>
            <button disabled={flow.isFetching} onClick={() => void flow.refetch()}><RotateCw />Retry</button>
          </div>
        ) : flow.data ? <FlowRun key={flow.data.runId} run={flow.data} graph={graph} setGraph={setGraph} /> : <p className="flow-message">Reading run history…</p>}
        <footer>Read-only · WAF shows Window, Air conditioner and Fan. Internal Core states and clocks are not shown.</footer>
      </section>
    </section>
  )
}
