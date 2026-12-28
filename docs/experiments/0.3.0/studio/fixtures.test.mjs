// Offline contract examples only. No requests, Core decisions or device operations.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const bits = ({windowOpen, acOn, fanOn}) => [windowOpen, acOn, fanOn]
  .map(bit => { assert.equal(typeof bit, 'boolean'); return Number(bit) }).join('')
const api = '/api/v1/home/'
const resetClock = ['acRestMs']

function checkEnvelope(data) {
  assert.equal(data.contract, '0.3.0-studio-draft.2')
  for (const {id, input} of data.exchanges) {
    // Synthetic clocks, faults and model selection belong outside the HTTP body.
    const endpoint = input.path.slice(api.length)
    const fields = {
      events: ['expectedRunId', 'requestId', 'type'],
      commands: ['command', 'expectedRunId', 'requestId'],
      reset: ['expectedRunId', 'requireRequestIds', 'resetToken'],
      state: [],
      snapshot: [],
    }
    if (endpoint === 'reset' && data.caseId === 'CE29' && id === 'legacy-reset') {
      assert.equal(input.method, 'POST')
      assert.deepEqual(input.body, {requireRequestIds:true})
      continue
    }
    assert.ok(Object.hasOwn(fields, endpoint))
    assert.equal(input.path, api + endpoint)
    assert.equal(input.method, fields[endpoint]?.length === 0 ? 'GET' : 'POST')
    assert.deepEqual(Object.keys(input.body ?? {}).sort(), fields[endpoint])
  }
  for (const [id, run] of Object.entries(data.expectedHistory)) {
    assert.equal(run.schema, 'home-history-p1-draft.2')
    assert.equal(run.caseId, data.caseId)
    assert.equal(run.runId, id)
    assert.equal(run.reference.caseId, data.caseId)
    assert.equal(run.mode, 'Controlled')
    assert.equal(run.timeSource, 'fixture-ms')
    assert.equal(bits(run.initialState), '010')
    for (const e of run.entries) {
      const times = [e.receivedAt, e.evaluatedAt, e.changedAt, e.observedAt]
      let previous = 0
      for (const time of times) {
        if (time === null) continue
        assert.ok(Number.isSafeInteger(time) && time >= previous)
        previous = time
      }
      assert.equal(e.clockAfter.hasModelReset, e.clockAfter.modelResetAtMs !== null)
      assert.equal(e.clockAfter.hasObservedOffHistory, e.clockAfter.lastOffObservedMs !== null)
    }
  }
}

test('v1 H1 matches the archived controlled-core HTTP bodies after run ID normalization', () => {
  const archive = read('../../home-scenarios/20261216T161949175Z-ab971849/controlled-core.json')
  const original = archive.cases.find(c => c.caseId === 'H1')
  const h1 = JSON.parse(JSON.stringify(original).replaceAll(original.reset.body.runId, 'R0'))
  const { exchanges, expectedHistory } = read('v1-h1.json')
  const [start, open, off, state, unsupported] = exchanges
  assert.deepEqual(start.input.body, {requireRequestIds: true})
  assert.deepEqual(start.expectedResponse, h1.reset)
  for (const [example, recorded] of [[open, h1.steps[0]], [off, h1.steps[1]]]) {
    assert.deepEqual(example.input.body, recorded.request)
    assert.deepEqual(example.expectedResponse, recorded.response)
    assert.equal(example.fixtureTimeMs, recorded.expected.atMs)
  }
  assert.deepEqual(state.expectedResponse, h1.steps[1].readBack)
  assert.deepEqual(state.input, {method:'GET', path:api+'state'})
  assert.equal('currentRunId' in state.expectedResponse.body, false)
  assert.deepEqual(expectedHistory.R0, h1.history.body)
  // Source-derived negative example, not part of the saved H1 run.
  assert.deepEqual(unsupported.input, read('ce29-reset.json').exchanges.find(x => x.id === 'lost').input)
  assert.deepEqual(unsupported.expectedResponse, {status: 400, body: {message: 'Invalid JSON request.'}})
})

function checkReset({exchanges, expectedHistory, expectedCreatedRuns, expectedCurrentRunId}) {
  const byId = Object.fromEntries(exchanges.map(x => [x.id, x]))
  assert.equal(Object.keys(byId).length, exchanges.length)
  const response = id => byId[id].expectedResponse
  assert.deepEqual(exchanges.map(x => x.id), [
    'read-initial', 'open', 'snapshot', 'lost', 'recover', 'changed', 'stale',
    'next', 'distinguish-current', 'old-token', 'stale-command', 'legacy-reset',
    'legacy-state', 'current',
  ])
  const conflicts = ['changed','stale','stale-command','legacy-reset']
  for (const id of Object.keys(byId)) {
    assert.equal(response(id).status, conflicts.includes(id) ? 409 : 200, id)
  }
  for (const [id, currentRunId, state] of [
    ['read-initial', 'R0', expectedHistory.R0.initialState],
    ['snapshot', 'R0', response('open').body],
    ['current', 'R2', response('distinguish-current').body],
  ]) {
    assert.deepEqual(byId[id].input, {method:'GET', path:api+'snapshot'})
    assert.deepEqual(response(id).body, {currentRunId, state})
  }
  assert.equal(bits(response('snapshot').body.state), '110')
  assert.deepEqual(byId['legacy-reset'].input, {
    method:'POST', path:api+'reset', body:{requireRequestIds:true},
  })
  assert.deepEqual(response('legacy-reset'), {status:409, body:{code:'RESET_TOKEN_REQUIRED'}})
  assert.deepEqual(byId['legacy-state'].input, {method:'GET', path:api+'state'})
  assert.deepEqual(response('legacy-state').body, response('current').body.state)
  assert.equal(byId.lost.delivery, 'lost-after-commit')
  assert.deepEqual(byId.lost.input, {
    method: 'POST', path: api+'reset', body: {expectedRunId:'R0', resetToken:'Z1', requireRequestIds:true},
  })
  for (const id of ['recover', 'old-token']) assert.deepEqual(byId[id].input, byId.lost.input)
  assert.deepEqual(byId.changed.input.body, {...byId.lost.input.body, requireRequestIds:false})
  assert.deepEqual(byId.stale.input.body, {...byId.lost.input.body, resetToken:'Z3'})
  assert.deepEqual(byId.next.input.body, {expectedRunId:'R1', resetToken:'Z2', requireRequestIds:true})
  for (const [id, created, current, replayed] of [
    ['lost','R1','R1',false], ['recover','R1','R1',true],
    ['next','R2','R2',false], ['old-token','R1','R2',true],
  ]) {
    const body = response(id).body
    assert.deepEqual(body, {createdRunId:created, currentRunId:current, replayed,
      isCurrent:created === current, state:expectedHistory[created].initialState})
    assert.equal(bits(body.state), '010')
    assert.equal(body.state.timeMs, 0)
  }
  assert.deepEqual(expectedCreatedRuns, ['R1','R2'])
  assert.equal(expectedCurrentRunId, 'R2')
  assert.deepEqual(Object.keys(expectedHistory).sort(), ['R0','R1','R2'])
  assert.deepEqual(expectedHistory.R1.entries, [])
  for (const [run, id] of [['R0','open'], ['R2','distinguish-current']]) {
    const history = expectedHistory[run]
    assert.equal(history.entries.length, 1)
    const [e] = history.entries
    assert.equal(e.sequence, 1)
    assert.equal(e.runId, run)
    assert.equal(e.requestId, byId[id].input.body.requestId)
    assert.deepEqual(e.stateAfter, response(id).body)
  }
  assert.equal(bits(response('current').body.state), '110')
}

test('CE29 preserves R0 and R2 and distinguishes a lost reply from a new reset', () => {
  const reset = read('ce29-reset.json')
  checkEnvelope(reset)
  checkReset(reset)
})

// Check the two serialized views against each other, then check independent case expectations.
function checkCommands({caseId, setup, exchanges, expectedHistory}) {
  const run = expectedHistory[setup.currentRunId]
  const inputs = exchanges.filter(x => x.fixtureTimeMs !== undefined)
  assert.equal(run.entries.length, inputs.length)
  let before = '010'
  for (const [i, e] of run.entries.entries()) {
    const {input, expectedResponse, fixtureTimeMs} = inputs[i]
    assert.equal(input.body.expectedRunId, run.runId)
    assert.equal(e.runId, run.runId)
    assert.equal(e.requestId, input.body.requestId)
    assert.equal(e.sequence, i+1)
    assert.equal(bits(e.stateBefore), before)
    before = bits(e.stateAfter)
    assert.equal(e.evaluatedAt, fixtureTimeMs)
    assert.equal(e.lastProcessedAt, fixtureTimeMs)
    assert.equal(e.attemptCount, e.attempts.length)
    assert.deepEqual(e.violatedAfter, before.startsWith('11') ? ['window-ac'] : [])
    if (e.event) {
      assert.deepEqual(e.stateAfter, expectedResponse.body)
      assert.equal(e.event, input.body.type)
      continue
    }
    assert.equal(input.path, api+'commands')
    assert.equal(e.command, input.body.command)
    assert.deepEqual(expectedResponse.body, e)
    assert.equal(expectedResponse.status, e.runStatus === 'halted' ? 500 : 200)
    assert.deepEqual(e.clocks, e.clockBefore.hasModelReset
      ? {acRestMs:e.evaluatedAt - e.clockBefore.modelResetAtMs} : {})
    if (i) assert.deepEqual(e.clockBefore, run.entries[i-1].clockAfter)
    for (const [j, a] of e.attempts.entries()) {
      assert.equal(a.ordinal, j+1)
      assert.equal(a.command, e.command)
      assert.equal(a.target, e.command.split('.')[0])
      assert.equal(a.acknowledgment, 'accepted')
    }
    if (e.execution === 'skipped') {
      assert.equal(e.readStatus, 'notRead')
      assert.equal(e.observedAt, null)
      assert.equal(e.observedState, null)
      assert.equal(e.appliedTransitionId, null)
      assert.equal(e.attemptCount, 0)
      assert.equal(e.changedAt, null)
      assert.equal(e.lastChangeAt, run.entries[i-1].lastChangeAt)
      assert.equal(e.lastStateWriteAt, run.entries[i-1].lastStateWriteAt)
      assert.deepEqual(e.stateAfter, e.stateBefore)
    } else {
      assert.equal(e.execution, 'applied')
      assert.equal(e.readStatus, 'observed')
      assert.equal(e.observedAt, fixtureTimeMs)
      assert.equal(e.changedAt, fixtureTimeMs)
      assert.equal(e.lastChangeAt, fixtureTimeMs)
      assert.equal(e.lastStateWriteAt, fixtureTimeMs)
      assert.deepEqual(e.observedState, e.predictedState)
      assert.deepEqual(e.stateAfter, e.observedState)
      assert.equal(e.appliedTransitionId, e.evaluatedTransitionId)
    }
  }
  const retry = exchanges.find(x => x.id === 'manual-retry')
  const original = exchanges.find(x => x.id === retry.expectedResponse.sameAs)
  assert.ok(exchanges.indexOf(original) >= 0 && exchanges.indexOf(original) < exchanges.indexOf(retry))
  assert.deepEqual(retry.input, original.input)
  for (const x of exchanges.filter(x => x.id === 'manual-retry' || x.id === 'blocked')) {
    assert.deepEqual([x.expectedAdditionalEntries, x.expectedAdditionalAttempts, x.expectedAdditionalDecisions], [0,0,0])
  }
  const last = run.entries.at(-1)
  if (caseId === 'CE28') {
    assert.equal(run.runStatus, 'running')
    assert.deepEqual(run.entries.map(e => e.requestId), ['E1','K1','K2'])
    assert.deepEqual(run.entries.map(e => e.attemptCount), [0,1,0])
    assert.equal(run.entries[1].reasonCode, 'RECOVERY_ALLOWED')
    assert.equal(last.outcome, 'deny')
    assert.equal(last.reasonCode, 'NO_ENABLED_TRANSITION')
    assert.equal(last.failedGuardIds, null)
    assert.equal(last.candidateViolations, null)
    assert.deepEqual(run.entries[1].candidateViolations, [])
    assert.equal(before, '100')
    assert.deepEqual(last.clockAfter, last.clockBefore)
    return
  }
  assert.equal(last.outcome, 'allow')
  assert.equal(run.runStatus, 'halted')
  assert.equal(last.runStatus, 'halted')
  assert.deepEqual(original.expectedResponse, {status:500, body:last})
  const blocked = exchanges.at(-1)
  assert.equal(blocked.expectedResponse.status, 409)
  assert.notEqual(blocked.input.body.requestId, last.requestId)
  if (caseId === 'CE31') {
    assert.equal(last.failureReason, 'DUPLICATE_EXECUTION')
    assert.equal(before, '011')
    assert.equal(last.attemptCount, 2)
    assert.deepEqual(last.attempts.map(a => a.changed), [true,false])
    return
  }
  const skipped = caseId === 'M6-BEFORE'
  assert.equal(run.modelStatus, 'suspended')
  assert.deepEqual(run.entries.map(e => e.evaluatedAt), [50,180050,180100])
  assert.deepEqual(run.entries.map(e => e.command), ['ac.off','ac.on','ac.off'])
  assert.equal(bits(last.predictedState), '000')
  assert.equal(before, skipped ? '010' : '000')
  assert.equal(last.failureReason, 'RESET_DIVERGENCE')
  assert.equal(last.resetConsistency, false)
  assert.equal(last.attemptCount, skipped ? 0 : 1)
  assert.deepEqual(last.proposedReset, skipped ? [] : resetClock)
  assert.deepEqual(last.confirmedReset, [])
  assert.equal(last.clockAfter.modelResetAtMs, 50)
  assert.equal(last.clockAfter.lastOffObservedMs, skipped ? 50 : 180100)
}

for (const file of ['ce28-retry', 'm6-before', 'm6-after', 'ce31-duplicate']) {
  test(file, () => {
    const data = read(file+'.json')
    checkEnvelope(data)
    checkCommands(data)
  })
}

test('negative controls: reject a legacy reset or a changed v1 response during evidence collection', () => {
  const legacy = read('ce29-reset.json')
  legacy.exchanges.find(x => x.id === 'legacy-reset').expectedResponse.status = 200
  assert.throws(() => checkReset(legacy), assert.AssertionError)
  const readBack = read('ce29-reset.json')
  readBack.exchanges.find(x => x.id === 'legacy-state').expectedResponse.body.currentRunId = 'R2'
  assert.throws(() => checkReset(readBack), assert.AssertionError)
})

test('negative controls: reject stale reset results, invented observations and hidden duplicate calls', () => {
  const reset = read('ce29-reset.json')
  reset.exchanges.find(x => x.id === 'old-token').expectedResponse.body.currentRunId = 'R1'
  assert.throws(() => checkReset(reset), assert.AssertionError)
  for (const file of ['m6-before', 'ce31-duplicate']) {
    const data = read(file+'.json')
    const entry = data.expectedHistory[data.setup.currentRunId].entries.at(-1)
    if (file === 'm6-before') entry.observedState = entry.predictedState
    else { entry.attempts.pop(); entry.attemptCount = 1 }
    data.exchanges.find(x => x.expectedResponse.status === 500).expectedResponse.body = entry
    assert.throws(() => checkCommands(data), assert.AssertionError)
  }
})
