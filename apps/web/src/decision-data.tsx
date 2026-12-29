import type { HomeState } from '../../../packages/contracts/home'

export type Bits = Omit<HomeState, 'timeMs'>
export type DecisionFields = {
  outcome: 'allow' | 'deny' | 'invalid'
  reason: string
  reasonCode?: string
  evaluatedTransitionId?: string | null
  relatedTransitionIds?: string[]
  relatedRuleIds?: string[]
  failedGuardIds?: string[] | null
  violatedBefore?: string[] | null
  candidateViolations?: string[] | null
  proposedReset?: string[]
  predictedState?: Bits | null
  diagnostic?: { code: string; path: string; elementId?: string; relatedPaths?: string[] } | null
}
export type DecisionExample = {
  caseId: string
  definitionCaseId: string
  input: { stateBefore: Bits; command: string; evaluatedAt: number; clocks: { acRestMs?: number } }
  expectedDecision: DecisionFields
  policyComparison: { reference: string; expectedState: Bits; classification: 'false-denial' } | null
}

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const text = (x: unknown): x is string => typeof x === 'string' && !!x.trim()
const ids = (x: unknown): x is string[] => Array.isArray(x) && x.every(text) && new Set(x).size === x.length
const ms = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
export const snapshot = (x: unknown): x is Bits => object(x) &&
  ['windowOpen', 'acOn', 'fanOn'].every(k => typeof x[k] === 'boolean')

// Histories may predate the detailed Core fields. Check any supplied values
// before displaying IDs, including on older files, without filling in missing arrays.
export function validDetails(x: object) {
  if (!object(x)) return false
  const d = x.diagnostic
  return ['evaluatedTransitionId', 'appliedTransitionId', 'transitionId'].every(k =>
    !(k in x) || x[k] === null || text(x[k])) &&
    ['relatedTransitionIds', 'relatedRuleIds', 'proposedReset', 'confirmedReset', 'violatedRuleIds'].every(k =>
      !(k in x) || ids(x[k])) &&
    ['failedGuardIds', 'violatedBefore', 'candidateViolations'].every(k =>
      !(k in x) || x[k] === null || ids(x[k])) &&
    (d == null || (object(d) && text(d.code) && d.code === x.reasonCode && text(d.path) &&
      (!('elementId' in d) || text(d.elementId)) && (!('relatedPaths' in d) || ids(d.relatedPaths))))
}

// Read only the P1 preview format. A decision never becomes a run, device
// observation, verified policy, or a selectable simulator configuration.
export function isDecisionExample(data: unknown): data is DecisionExample {
  if (!object(data) || data.layer !== 'studio-decision-fixture' || data.contract !== '0.3.0-studio-draft.3' ||
    !text(data.caseId) || !text(data.definitionCaseId) || !object(data.model) ||
    !text(data.model.id) || !ms(data.model.revision) || data.model.revision < 1 || data.model.revision > 4294967295 ||
    !Array.isArray(data.rules) || data.rules.length !== 1 || data.rules[0]?.id !== 'window-ac' ||
    data.rules[0]?.revision !== 1 || 'entries' in data || 'runId' in data) return false
  const {input, expectedDecision: d, policyComparison: policy} = data
  if (!object(input) || !snapshot(input.stateBefore) || !ms(input.evaluatedAt) ||
    !text(input.command) || !['ac.off','fan.on','ac.on'].includes(input.command) ||
    !object(input.clocks) || Object.keys(input.clocks).some(k => k !== 'acRestMs') ||
    ('acRestMs' in input.clocks && !ms(input.clocks.acRestMs))) return false
  if (!object(d) || !validDetails(d) || !text(d.reason) || !text(d.reasonCode) ||
    !ids(d.relatedTransitionIds) || !ids(d.relatedRuleIds) || !ids(d.proposedReset) ||
    !['failedGuardIds','violatedBefore','candidateViolations','evaluatedTransitionId','diagnostic'].every(k => k in d) ||
    ['execution','appliedTransitionId','observedState','stateAfter','confirmedReset','attemptCount'].some(k => k in d) ||
    (d.evaluatedTransitionId !== null && (d.relatedTransitionIds.length !== 1 ||
      d.relatedTransitionIds[0] !== d.evaluatedTransitionId))) return false
  if (policy !== null && !(object(policy) && policy.reference === 'HOME-030-S1/1' &&
    policy.classification === 'false-denial' && policy.expectedOutcome === 'allow' &&
    snapshot(policy.expectedState) && d.outcome === 'deny')) return false
  if (data.caseId === 'CE15') {
    if (data.model.semanticHash !== null || d.reasonCode !== 'AMBIGUOUS_TRANSITION' ||
      !object(d.diagnostic) || !text(d.diagnostic.elementId) ||
      !ids(d.diagnostic.relatedPaths) || !d.diagnostic.relatedPaths.length) return false
  } else if (!text(data.model.semanticHash) || !/^[a-f0-9]{64}$/.test(data.model.semanticHash)) return false
  if (['CE10','CE15','SOURCE'].includes(data.caseId) ? d.failedGuardIds !== null : !ids(d.failedGuardIds)) return false
  if (d.outcome === 'allow') return snapshot(d.predictedState) && d.diagnostic === null &&
    text(d.evaluatedTransitionId) && ['TRANSITION_ALLOWED','RECOVERY_ALLOWED'].includes(d.reasonCode)
  if (d.predictedState !== null || d.proposedReset.length) return false
  return d.outcome === 'invalid'
    ? object(d.diagnostic) && ['INVALID_CLOCK','AMBIGUOUS_TRANSITION'].includes(d.reasonCode)
    : d.outcome === 'deny' && d.diagnostic === null &&
      ['POST_STATE_VIOLATION','NO_ENABLED_TRANSITION','GUARD_NOT_SATISFIED'].includes(d.reasonCode)
}
