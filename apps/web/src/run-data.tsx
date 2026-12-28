import type { HomeState } from '../../../packages/contracts/home'
import { isHomeState } from './home-state'
import { stateCode } from './state-code'

type DeviceEntry = {
  sequence: number
  requestId?: string
  stateBefore: HomeState
  stateAfter: HomeState | null
}

export type Reference = { id: string; version: number }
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
