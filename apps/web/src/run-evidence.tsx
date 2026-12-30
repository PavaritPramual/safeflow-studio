import { useEffect, useState } from 'react'
import type { Run, RunEntry } from './run-data'

function snapshot(state: RunEntry['stateBefore']) {
  return { acOn: state.acOn, fanOn: state.fanOn, windowOpen: state.windowOpen }
}

// The fixed v1 projection lists ASCII keys in canonical order. Never derive
// model identity in the browser or reorder the recorded steps.
async function checkTrace(run: Run) {
  if (!run.traceSchema || !crypto.subtle) return 'Trace not checked.'
  const entries = []
  let lastTick = 0
  for (const step of run.entries) {
    const { sequence, evaluatedAt, stateAfter, stateBefore } = step
    if (!stateAfter || evaluatedAt !== stateBefore.timeMs || evaluatedAt < lastTick ||
      !Number.isSafeInteger(evaluatedAt)) return 'Incomplete trace.'
    if (step.source === 'external-event') {
      if (step.event !== 'window.open' && step.event !== 'window.close') return 'Incomplete trace.'
    } else if ((step.command !== 'ac.off' && step.command !== 'fan.on') ||
      !Number.isSafeInteger(step.attemptCount) ||
      (step.execution !== 'applied' && step.execution !== 'skipped' && step.execution !== 'predictionMismatch')) {
      return 'Incomplete trace.'
    }
    lastTick = evaluatedAt
    const action = step.source === 'external-event'
      ? { event: step.event, kind: 'event' }
      : { attemptCount: step.attemptCount, command: step.command, execution: step.execution,
          kind: 'command', outcome: step.outcome }
    entries.push({ action, evaluatedAt, sequence, stateAfter: snapshot(stateAfter), stateBefore: snapshot(stateBefore) })
  }
  const data = JSON.stringify({ entries, schema: run.traceSchema, semanticHash: run.binding?.semanticHash })
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
  return digest === run.traceDigest ? 'Trace matches the recorded digest.' : 'Trace digest mismatch.'
}

export function RunEvidence({ run }: { run: Run }) {
  const [result, setResult] = useState<{ run: Run; message: string }>()
  useEffect(() => {
    let active = true
    checkTrace(run).catch(() => 'Trace not checked.').then(message => {
      if (active) setResult({ run, message })
    })
    return () => { active = false }
  }, [run])
  const message = result?.run === run ? result.message : 'Checking trace…'
  const warning = message === 'Trace digest mismatch.' || message === 'Incomplete trace.'
  return (
    <details className="run-evidence">
      <summary>Run evidence · <span role={warning ? 'alert' : 'status'}>{message}</span></summary>
      <p>The digest covers step order, evaluation times, device states, actions and the supplied semantic hash.
        It cannot confirm the source of a file.</p>
      <dl>
        <dt>Semantic hash</dt><dd>{run.binding?.semanticHash ?? 'Unavailable'}</dd>
        <dt>Trace schema</dt><dd>{run.traceSchema ?? 'Unavailable'}</dd>
        <dt>Trace digest</dt><dd>{run.traceDigest ?? 'Unavailable'}</dd>
      </dl>
    </details>
  )
}
