import type { RunEntry } from './run-history'
import { stateCode } from './state-code'

const timing = [
  ['receivedAt', 'Received'],
  ['evaluatedAt', 'Evaluated'],
  ['changedAt', 'State changed'],
  ['observedAt', 'Read back'],
  ['lastStateWriteAt', 'Last state write'],
  ['lastChangeAt', 'Last change'],
] as const

// Imported histories can predate timing and reset evidence. Never fill gaps
// with predicted state, request time or another clock.
export function StepEvidence({ entry }: { entry: RunEntry }) {
  const fields: Record<string, unknown> = entry
  const rows: [string, string][] = [
    ['WAF before', stateCode(entry.stateBefore)],
    ['WAF after', entry.stateAfter ? stateCode(entry.stateAfter) : 'Unknown'],
  ]
  if (entry.requestId) rows.push(['Request ID', entry.requestId])
  for (const [key, label] of timing) {
    const value = fields[key]
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
      rows.push([label, value.toLocaleString('en-US') + ' ms'])
  }
  if (entry.source === 'controlled-command') {
    const evaluated = Object.hasOwn(fields, 'evaluatedTransitionId')
      ? fields.evaluatedTransitionId : fields.transitionId
    if (typeof evaluated === 'string') rows.push(['Evaluated transition', evaluated])
    if (typeof fields.appliedTransitionId === 'string')
      rows.push(['Applied transition', fields.appliedTransitionId])
    for (const [key, label] of [['proposedReset', 'Proposed reset'], ['confirmedReset', 'Confirmed reset']]) {
      const value = fields[key]
      if (Array.isArray(value) && value.every(item => typeof item === 'string'))
        rows.push([label, value.length ? value.join(', ') : 'None'])
    }
  }
  return (
    <details className="step-evidence">
      <summary>Step evidence</summary>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd><code>{value}</code></dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
