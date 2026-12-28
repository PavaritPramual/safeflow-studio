import type { Run, RunEntry } from './run-data'
import { stateCode } from './state-code'

// Compare recorded facts by sequence. IDs assigned to individual requests and
// runs are intentionally excluded. Keep absent, null and empty values distinct.
type Fact = string | number | boolean | null | string[] | undefined
type Facts = Record<string, Fact>
const clockFields = ['receivedAt', 'evaluatedAt', 'changedAt', 'observedAt', 'lastProcessedAt', 'lastStateWriteAt', 'lastChangeAt']
const labels: Record<string, string> = {
  transitionId: 'Transition', evaluatedTransitionId: 'Evaluated transition', appliedTransitionId: 'Applied transition',
  resetConsistency: 'Reset consistent', violatedRuleIds: 'Violated rules', proposedReset: 'Proposed reset',
  confirmedReset: 'Confirmed reset', receivedAt: 'Received (ms)', evaluatedAt: 'Evaluated (ms)',
  changedAt: 'Changed (ms)', observedAt: 'Observed (ms)', lastProcessedAt: 'Last processed (ms)',
  lastStateWriteAt: 'Last write (ms)', lastChangeAt: 'Last change (ms)',
}

function facts(step: RunEntry, timing: boolean, mixed: boolean): Facts {
  const event = step.source === 'external-event'
  const result: Facts = {
    Source: event ? 'External event' : 'Command',
    Action: event ? step.event : step.command,
    'WAF before': stateCode(step.stateBefore),
    'WAF after': step.stateAfter ? stateCode(step.stateAfter) : null,
  }
  const raw: Record<string, unknown> = step
  // An external event has no model decision, device attempts, or reset policy.
  // For mixed sources compare the path and the action, not missing command metadata.
  if (!event && !mixed) {
    Object.assign(result, {
      Decision: step.outcome,
      Execution: step.execution,
      'Reason code': step.reasonCode,
      Reason: step.reason,
      'Read status': step.readStatus,
      'Predicted WAF': step.predictedState && stateCode(step.predictedState),
      'Observed WAF': step.observedState && stateCode(step.observedState),
      Attempts: step.attemptCount,
      'Run status': step.runStatus,
      Failure: step.failureReason,
      Rule: step.ruleId,
      Model: step.model && step.model.id + ' v' + step.model.version,
      Rules: step.rules?.map(rule => rule.id + ' v' + rule.version),
    })
    for (const field of ['transitionId', 'evaluatedTransitionId', 'appliedTransitionId', 'resetConsistency']) {
      const value = raw[field]
      if (typeof value === 'string' || typeof value === 'boolean' || value === null) result[field] = value
    }
    for (const field of ['violatedRuleIds', 'proposedReset', 'confirmedReset']) {
      const value = raw[field]
      if (Array.isArray(value) && value.every(item => typeof item === 'string')) result[field] = value
    }
  }
  if (timing) {
    result['Before (ms)'] = step.stateBefore.timeMs
    result['After (ms)'] = step.stateAfter?.timeMs
    for (const field of clockFields) {
      const value = raw[field]
      if (value === null || (typeof value === 'number' && Number.isSafeInteger(value))) result[field] = value
    }
  }
  return result
}

function differences(a: Facts, b: Facts) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key]))
    .map(field => ({ field: labels[field] ?? field, left: a[field], right: b[field] }))
}

function summary(entry?: RunEntry) {
  if (!entry) return 'No step'
  const action = entry.source === 'external-event' ? entry.event : entry.command + ' · ' + entry.outcome
  return action + ' · ' + stateCode(entry.stateBefore) + ' → ' + (entry.stateAfter ? stateCode(entry.stateAfter) : 'Unknown')
}

export function compareRuns(a: Run, b: Run, timing: boolean) {
  const initial = (run: Run): Facts => ({
    'Initial WAF': stateCode(run.initialState), 'Start (ms)': timing ? run.initialState.timeMs : undefined,
  })
  const rows = [{
    label: 'Initial state', left: stateCode(a.initialState), right: stateCode(b.initialState),
    changes: differences(initial(a), initial(b)),
  }]
  for (let i = 0; i < Math.max(a.entries.length, b.entries.length); i++) {
    const left = a.entries[i]
    const right = b.entries[i]
    const mixed = left?.source !== right?.source
    rows.push({
      label: 'Step ' + (i + 1), left: summary(left), right: summary(right),
      changes: left && right ? differences(facts(left, timing, mixed), facts(right, timing, mixed))
        : differences({ Step: left ? 'Present' : 'Missing' }, { Step: right ? 'Present' : 'Missing' }),
    })
  }
  if (a.halted !== b.halted) {
    const status = (run: Run) => run.halted === undefined ? 'Not recorded' : run.halted ? 'Halted' : 'Not halted'
    rows.push({
      label: 'Run status', left: status(a), right: status(b),
      changes: differences({ Status: status(a) }, { Status: status(b) }),
    })
  }
  return rows
}

export function describeFact(value: Fact) {
  if (value === undefined) return 'Not recorded'
  if (value === null) return 'Unavailable (null)'
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'None'
  return value === '' ? 'Empty string' : String(value)
}
