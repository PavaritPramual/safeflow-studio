import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { historyExample } from './history.mjs'
import { archivedT1 } from '../../t1-version.mjs'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const files = path => readdirSync(new URL(path, import.meta.url)).sort()
const core = id => read('../../core/decisions/' + id + '.json')
const studio = id => read('decisions/' + id + '.json')
const catalog = read('../../core/cases.json').cases
const definition = id => read('../../core/models/' + id + '.json').definition
const newCases = ['CE15','CE16','CE16-SWAP','CE09-MISSING','CE09-W','CE10','POST','THRESHOLD']
const ids = [...newCases, 'BOUNDARY','ALLOW','RECOVER','SOURCE']
const stopped = ['CE10','CE15','SOURCE']
const noFanWinner = ['CE16','CE16-SWAP']
const version = '0.3.0-studio-draft.3'

function compare(id, example, t1) {
  const spec = catalog.find(row => row.caseId === t1.definitionCaseId)
  const def = definition(spec.caseId)
  assert.equal(t1.caseId, id)
  assert.equal(t1.semanticHash, spec.expected.semanticHash)
  assert.deepEqual(t1.input.activeRuleIds, def.activeRuleIds)
  const { state, nowMs, command, clocks } = t1.input
  const expectedDecision = { diagnostic: null, ...t1.expectedCore }
  if (archivedT1 && stopped.includes(id)) {
    // This assertion records a raw disagreement. Do not silently mask future T1 changes.
    assert.deepEqual(t1.expectedCore.failedGuardIds, [])
    expectedDecision.failedGuardIds = null
  }
  assert.deepEqual(example, {
    contract: version,
    layer: 'studio-decision-fixture',
    caseId: id,
    definitionCaseId: spec.caseId,
    model: { ...def.model, semanticHash: spec.expected.semanticHash },
    rules: def.rules.map(({id,revision}) => ({id,revision})),
    input: { stateBefore: state, command, evaluatedAt: nowMs, clocks },
    expectedDecision,
    policyComparison: t1.policyComparison ?? null
  })
}

test('Draft 3 covers every T1 case, including all eight missing Draft 2 pairs', () => {
  const names = ids.map(id => id + '.json').sort()
  assert.deepEqual(files('decisions/'), names)
  assert.deepEqual(files('../../core/decisions/'), names)
  const withChanges = ids.filter(id =>
    studio(id).expectedDecision.failedGuardIds === null &&
    Array.isArray(core(id).expectedCore.failedGuardIds))
  assert.deepEqual(withChanges.sort(), archivedT1 ? stopped.slice().sort() : [])
})

for (const id of ids) {
  test('P1 Draft 3 vs T1 · ' + id, () => compare(id, studio(id), core(id)))
}

test('CE15 admission failure and CE16 false denial remain distinct and order independent', () => {
  const rejected = studio('CE15')
  assert.equal(rejected.model.semanticHash, null)
  assert.deepEqual(rejected.expectedDecision.diagnostic,
    catalog.find(x => x.caseId === 'CE15').expected.issues[0])
  const [first,swap] = noFanWinner.map(studio)
  assert.deepEqual(first.model, swap.model)
  assert.deepEqual(first.expectedDecision, swap.expectedDecision)
  assert.deepEqual(first.policyComparison, swap.policyComparison)
  assert.equal(first.expectedDecision.evaluatedTransitionId, null)
  assert.deepEqual(first.expectedDecision.relatedTransitionIds, ['fan-a','fan-b'])
  assert.deepEqual(first.expectedDecision.failedGuardIds, ['a1','w1'])
  assert.deepEqual(studio('POST').expectedDecision.candidateViolations, ['window-ac'])
  assert.equal(studio('POST').expectedDecision.predictedState, null)
})

test('CE09, CE10, boundary and mutants preserve clock precedence and independent policy', () => {
  const time = studio('BOUNDARY'), mutant = studio('THRESHOLD')
  assert.deepEqual(time.input, mutant.input)
  assert.notEqual(time.model.semanticHash, mutant.model.semanticHash)
  assert.equal(time.input.clocks.acRestMs, read('../../core/reference.json').T_ref_ms)
  assert.equal(time.expectedDecision.outcome, 'allow')
  assert.deepEqual(studio('CE09-MISSING').input.clocks, {})
  assert.deepEqual(studio('CE09-MISSING').expectedDecision.failedGuardIds, [])
  assert.deepEqual(studio('CE09-W').expectedDecision.failedGuardIds, ['w-closed'])
  const bad = studio('CE10')
  assert.ok(bad.input.clocks.acRestMs > bad.input.evaluatedAt)
  assert.equal(bad.expectedDecision.failedGuardIds, null)
  assert.equal(bad.expectedDecision.reasonCode, 'INVALID_CLOCK')
  for (const id of [...noFanWinner, 'THRESHOLD']) {
    const { expectedDecision:d, policyComparison:p } = studio(id)
    assert.equal(d.outcome, 'deny')
    assert.equal(d.predictedState, null)
    assert.equal(p.expectedOutcome, 'allow')
    assert.equal(p.classification, 'false-denial')
    assert.deepEqual(p.expectedState, {windowOpen:false, acOn:id === 'THRESHOLD', fanOn:id !== 'THRESHOLD'})
  }
})

function checkReference(run, caseId) {
  assert.equal(run.caseId, caseId)
  assert.deepEqual(run.reference, {policy:read('../../core/reference.json').policy, caseId, oracleHash:null})
}

test('J2-01 rejects a different policy revision or case even on an empty history', () => {
  const run = historyExample('CE29').expectedHistory.R1
  for (const change of [{policy:'HOME-030-S1/99'}, {caseId:'CE28'}]) {
    const bad = {...run, reference:{...run.reference,...change}}
    assert.throws(() => checkReference(bad, 'CE29'), assert.AssertionError)
  }
})

test('Draft 3 preserves v1 and all 36 P1 exchanges, carries command evidence into history once', () => {
  const plan = read('history.json')
  const legacy = read('../v1-h1.json')
  assert.deepEqual(historyExample('V1-H1'), legacy)
  let exchanges = legacy.exchanges.length, commands = 0
  assert.deepEqual(plan.examples.map(e => e.caseId).sort(), ['CE28','CE29','CE31','M6-AFTER','M6-BEFORE'])
  for (const item of plan.examples) {
    const old = read('../' + item.source)
    const doc = historyExample(item.caseId)
    assert.equal(doc.contract, version)
    assert.ok(!JSON.stringify(doc.expectedHistory).includes('"resetToken"'))
    assert.deepEqual(doc.setup, old.setup)
    exchanges += doc.exchanges.length
    for (const h of Object.values(doc.expectedHistory)) {
      assert.equal(h.schema, 'home-history-p1-draft.3')
      assert.deepEqual(h.permission, {runKind:'experiment', governed:false, activeEvidence:null})
      assert.equal(h.evidenceKind, 'expected')
      assert.deepEqual(h.build, old.expectedHistory[h.runId].build)
      assert.equal(h.runStatus, old.expectedHistory[h.runId].runStatus)
      assert.equal(h.traceDigest, null)
      checkReference(h, item.caseId)
      assert.deepEqual(h.rules, [{id:'window-ac',revision:1}])
      const timed = item.caseId.startsWith('M6-')
      const model = studio(timed ? 'BOUNDARY' : 'ALLOW').model
      assert.deepEqual(h.model, {...model, definitionCaseId:timed ? 'TIME' : 'BASE'})
      const previous = old.expectedHistory[h.runId]
      assert.equal(h.entries.length, previous.entries.length)
      for (const [index,entry] of h.entries.entries()) {
        const prior = previous.entries[index]
        if (!entry.command) {
          assert.deepEqual(entry, prior)
          continue
        }
        commands++
        const { reason, relatedTransitionIds, diagnostic, ...unchanged } = entry
        assert.deepEqual(unchanged, prior)
        assert.ok(reason.trim())
        assert.equal(diagnostic, null)
        assert.deepEqual(relatedTransitionIds, entry.evaluatedTransitionId ? [entry.evaluatedTransitionId] : [])
        const responses = doc.exchanges.filter(x =>
          x.expectedResponse.body?.runId === h.runId &&
          x.expectedResponse.body.requestId === entry.requestId)
        assert.equal(responses.length, 1)
        assert.deepEqual(responses[0].expectedResponse.body, entry)
        if (entry.command === 'ac.on') {
          const boundary = studio('BOUNDARY')
          for (const [k,v] of Object.entries({...boundary.input,...boundary.expectedDecision}))
            assert.deepEqual(entry[k], v, k)
        }
      }
    }
    for (const [i,e] of doc.exchanges.entries()) {
      assert.deepEqual(e.input, old.exchanges[i].input)
      if (!e.expectedResponse.body?.outcome) assert.deepEqual(e, old.exchanges[i])
      assert.equal(e.expectedResponse.status, old.exchanges[i].expectedResponse.status)
    }
  }
  assert.equal(exchanges, 36)
  assert.equal(commands, 9)
})

test('CE29 distinguishes replay from fresh authorization and CE31 separates retry from device calls', () => {
  const reset = historyExample('CE29')
  const result = id => reset.exchanges.find(e => e.id === id).expectedResponse
  assert.deepEqual(result('old-token').body, {
    createdRunId:'R1', currentRunId:'R2', replayed:true, isCurrent:false, state:reset.expectedHistory.R1.initialState
  })
  assert.equal(result('current').body.currentRunId, 'R2')
  assert.deepEqual(result('legacy-reset'), {status:409,body:{code:'RESET_TOKEN_REQUIRED'}})
  for (const [id, count, code, applied] of [
    ['CE31',2,'DUPLICATE_EXECUTION','switch-fan-on'],
    ['M6-BEFORE',0,'RESET_DIVERGENCE',null],
    ['M6-AFTER',1,'RESET_DIVERGENCE','switch-ac-off']
  ]) {
    const p = historyExample(id)
    const retry = p.exchanges.find(e => e.id === 'manual-retry')
    const original = p.exchanges.find(e => e.id === retry.expectedResponse.sameAs)
    const {status, body:b} = original.expectedResponse
    assert.equal(status, 500)
    assert.deepEqual(retry.input, original.input)
    assert.equal(retry.expectedAdditionalAttempts, 0)
    assert.equal(b.outcome, 'allow')
    assert.equal(b.failureReason, code)
    assert.equal(b.appliedTransitionId, applied)
    assert.equal(b.attemptCount, count)
    assert.deepEqual(b.confirmedReset, [])
    assert.equal(b.runStatus, 'halted')
  }
})

function checkRead(row) {
  if (['notRecorded','notApplicable'].includes(row.readStatus)) {
    assert.equal(Object.hasOwn(row, 'observedState'), false)
    assert.equal(Object.hasOwn(row, 'stateAfter'), false)
    return
  }
  const ref = read('../../../../../apps/api/tests/fixtures/device-failures.json')[row.source]
  assert.equal(row.readStatus, ref.readStatus)
  for (const field of ['observedState','stateAfter']) {
    const bits = ref[field]
    assert.deepEqual(row[field], bits === null ? null : {
      windowOpen:bits[0] === '1', acOn:bits[1] === '1', fanOn:bits[2] === '1'
    })
  }
}

test('Not read, unknown, observed, not recorded and not applicable remain distinguishable', () => {
  const examples = read('history.json').readExamples
  assert.deepEqual(examples.map(x => x.readStatus), ['notRead','unknown','observed','notRecorded','notApplicable'])
  examples.forEach(checkRead)
  const zeros = {windowOpen:false, acOn:false, fanOn:false}
  for (const row of examples) assert.throws(() => checkRead({...row, observedState:zeros}), assert.AssertionError)
})

test('reject altered IDs, execution claims, lost diagnostics, clock errors and invented predictions', () => {
  for (const [id,change] of [
    ['CE16', d => d.expectedDecision.evaluatedTransitionId = 'fan-a'],
    ['CE16-SWAP', d => d.expectedDecision.failedGuardIds.reverse()],
    ['SOURCE', d => d.expectedDecision.failedGuardIds = []],
    ['CE10', d => d.input.clocks.acRestMs = 50],
    ['CE09-MISSING', d => d.input.clocks.acRestMs = 0],
    ['CE15', d => d.expectedDecision.diagnostic.elementId = ''],
    ['CE15', d => d.model.semanticHash = '0'.repeat(64)],
    ['POST', d => d.expectedDecision.predictedState = d.input.stateBefore],
    ['CE09-W', d => d.expectedDecision.appliedTransitionId = 'switch-ac-on'],
    ['THRESHOLD', d => d.model.semanticHash = studio('BOUNDARY').model.semanticHash],
    ['ALLOW', d => d.rules.push({id:'fan-block',revision:1})],
    ['RECOVER', d => d.expectedDecision.proposedReset = []]
  ]) {
    const d = studio(id)
    change(d)
    assert.throws(() => compare(id, d, core(id)), assert.AssertionError)
  }
})
