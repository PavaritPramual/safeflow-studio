import type { HomeState } from '../../../packages/contracts/home'
import { isHomeState } from './home-state'
import { stateCode } from './state-code'
import { snapshot, validDetails, type DecisionFields } from './decision-data'

type DeviceEntry = {
  sequence: number
  evaluatedAt?: number
  requestId?: string
  stateBefore: HomeState
  stateAfter: HomeState | null
}

export type Reference = { id: string; version: number }
export type RunEntry = DeviceEntry &
  (
    | { source: 'external-event'; event: string; stateAfter: HomeState }
    | DecisionFields & {
        source: 'controlled-command'
        command: string
        violatedRuleIds?: string[]
        confirmedReset?: string[]
        ruleId?: string
        execution?: 'applied' | 'skipped' | 'predictionMismatch' | 'unknown' | 'failed'
        runStatus?: 'running' | 'halted'
        failureReason?: string | null
        attemptCount?: number
        readStatus?: 'observed' | 'notRead' | 'unknown'
        transitionId?: string | null
        appliedTransitionId?: string | null
        model?: Reference
        rules?: Reference[]
        predictedState?: Omit<HomeState, 'timeMs'>
        observedState?: Omit<HomeState, 'timeMs'> | null
      }
  )

export type Run = {
  runId: string
  initialState: HomeState
  halted?: boolean
  entries: RunEntry[]
  binding?: { semanticHash?: string | null }
  traceSchema?: string
  traceDigest?: string | null
}
export type Result = { run: Run } | { error: string }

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

// Files and HTTP responses are exported verbatim. Allow only evidence fields,
// including inside nested objects, so request credentials cannot round-trip.
type Check = (value: unknown) => boolean
const scalar: Check = value => value === null || typeof value !== 'object'
const list = (check: Check): Check => value => Array.isArray(value) && value.every(check)
function fields(names: string, nested: Record<string, Check> = {}): Check {
  const flat = new Set(names.split(' '))
  return value => !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, item]) => Object.hasOwn(nested, key)
      ? nested[key](item) : flat.has(key) && scalar(item))
}
const optional = (check: Check): Check => value => value === null || check(value)
const state = fields('windowOpen acOn fanOn timeMs')
const ref = fields('id version revision semanticHash')
const clock = fields('hasObservedOffHistory lastOffObservedMs hasModelReset modelResetAtMs')
const strings = list(value => typeof value === 'string')
const entryFields = fields(
  'runId sequence requestId source event command outcome reasonCode reason execution ruleId ' +
  'receivedAt evaluatedAt changedAt observedAt lastProcessedAt lastStateWriteAt lastChangeAt ' +
  'attemptCount readStatus transitionId evaluatedTransitionId appliedTransitionId resetConsistency ' +
  'runStatus failureReason', {
    stateBefore: state, stateAfter: optional(state), nextState: state,
    predictedState: state, observedState: optional(state), model: ref, rules: list(ref),
    clockBefore: clock, clockAfter: clock,
    attempts: list(fields('ordinal target command sentAt acknowledgment changed')),
    reset: strings, proposedReset: strings, confirmedReset: strings,
    violatedRuleIds: strings, relatedRuleIds: strings, relatedTransitionIds: strings,
    failedGuardIds: optional(strings), violatedBefore: optional(strings), candidateViolations: optional(strings),
    diagnostic: optional(fields('code path elementId', { relatedPaths: strings })),
  },
)
const hash = optional(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
const runFields = fields('runId halted', {
  semanticHash: hash, traceDigest: hash,
  traceSchema: value => value === 'safeflow.home-trace/1',
  binding: fields('modelId modelVersion buildId governed', { semanticHash: hash }),
  initialState: state, entries: list(entryFields),
})

function validReadback(value: object & { stateAfter: unknown }) {
  const observed = 'observedState' in value ? value.observedState : undefined
  if ('readStatus' in value) {
    if (value.readStatus === 'unknown') return observed === null && value.stateAfter === null
    if (value.readStatus === 'notRead') return observed === null && value.stateAfter !== null
    if (value.readStatus !== 'observed') return false
  } else if (observed === undefined) return true
  // Compare device values only. Read and write timestamps may differ.
  return snapshot(observed) && snapshot(value.stateAfter) && stateCode(observed) === stateCode(value.stateAfter)
}

export function isEntry(value: unknown): value is RunEntry {
  if (
    typeof value !== 'object' ||
    value === null ||
    ('requestId' in value && (typeof value.requestId !== 'string' || !value.requestId.trim())) ||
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
    return 'event' in value && typeof value.event === 'string' && isHomeState(value.stateAfter) &&
      validReadback(value)
  const unknown = 'execution' in value && value.execution === 'unknown'
  return (
    value.source === 'controlled-command' &&
    validDetails(value) &&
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

export function isRun(value: unknown): value is Run {
  const seen = new Set<string>()
  return (
    typeof value === 'object' &&
    value !== null &&
    runFields(value) &&
    (!('traceSchema' in value) || (!!(value as Run).binding?.semanticHash && !!(value as Run).traceDigest)) &&
    'runId' in value &&
    typeof value.runId === 'string' && value.runId.trim().length > 0 &&
    'initialState' in value &&
    isHomeState(value.initialState) &&
    'entries' in value &&
    Array.isArray(value.entries) &&
    value.entries.every((v, i) => {
      if (!isEntry(v) || v.sequence !== i + 1 || ('runId' in v && v.runId !== value.runId)) return false
      if (v.requestId === undefined) return true // Legacy v1 histories may omit it.
      if (seen.has(v.requestId)) return false
      seen.add(v.requestId)
      return true
    }) &&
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

export async function readRunFile(file: File): Promise<Run> {
  const data: unknown = JSON.parse(await file.text())
  if (!isRun(data)) throw new Error('Invalid evidence')
  return data
}

// Time advances independently. A path requires contiguous device values at each step.
export function firstGap(run: Run) {
  let previous: RunEntry['stateAfter'] = run.initialState
  for (const entry of run.entries) {
    if (!previous || stateCode(previous) !== stateCode(entry.stateBefore)) return entry.sequence
    previous = entry.stateAfter
  }
  return null
}
