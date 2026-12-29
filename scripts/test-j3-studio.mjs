// Run only against a fresh disposable Rust simulator. The suite creates multiple runs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'

function exchanges(file) {
  const url = new URL('../docs/experiments/0.3.0/studio/' + file + '.json', import.meta.url)
  const fixture = JSON.parse(readFileSync(url, 'utf8'))
  return Object.fromEntries(fixture.exchanges.map(step => [step.id, step]))
}

const initial = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 }
const port = process.env.J3_DISPOSABLE_PORT
const runPath = id => 'runs/' + encodeURIComponent(id)
const reset = id => ({ expectedRunId: id, resetToken: randomUUID(), requireRequestIds: true })

async function api(path, body, expectedStatus = 200) {
  const response = await fetch('http://127.0.0.1:' + port + '/api/v1/home/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  assert.equal(response.status, expectedStatus, path + ' status')
  return response.json()
}

function checkFields(actual, expected, fields) {
  for (const field of fields) {
    assert.ok(Object.hasOwn(expected, field), 'Missing fixture field ' + field)
    assert.deepEqual(actual[field], expected[field], field)
  }
}

test('J3 · v1 compatibility, CE28 retry and CE29 reset recovery over HTTP', async () => {
  assert.match(port ?? '', /^[1-9][0-9]{0,4}$/, 'Set J3_DISPOSABLE_PORT to a fresh local simulator port')
  assert.ok(Number(port) <= 65535)
  const evidence = { mode: 'live-http', checkedAt: new Date().toISOString() }
  const start = await api('snapshot')
  assert.deepEqual(start.state, initial)
  assert.deepEqual((await api(runPath(start.currentRunId))).entries, [])

  // A legacy client uses the four-field state and the original reset response.
  // The old server's "unsupported" response to the new protocol is not required here.
  const legacy = exchanges('v1-h1')
  const first = await api('reset', legacy.start.input.body)
  assert.ok(first.runId)
  assert.deepEqual(first.state, initial)
  await api('events', { ...legacy.open.input.body, expectedRunId: first.runId })
  const off = await api('commands', { ...legacy.off.input.body, expectedRunId: first.runId })
  checkFields(off, legacy.off.expectedResponse.body, ['outcome', 'execution', 'reasonCode', 'transitionId', 'observedState'])
  const state = await api('state')
  assert.deepEqual(state, { ...off.observedState, timeMs: off.stateAfter.timeMs })
  const old = await api(runPath(first.runId))
  assert.equal(old.entries.length, 2)
  assert.deepEqual(old.entries[1], off)
  evidence.v1 = old

  // Keep real timestamps. Only compare the stable J2 fields with Controlled data.
  const ce28 = exchanges('ce28-retry')
  const tracked = await api('reset', reset(first.runId))
  const id = tracked.createdRunId
  assert.ok(id && id !== first.runId)
  const input = key => ({ ...ce28[key].input.body, expectedRunId: id })
  await api('events', input('open'))
  const k1 = await api('commands', input('command-2'))
  const beforeRetry = await api(runPath(id))
  assert.deepEqual(await api('commands', input('manual-retry')), k1)
  assert.deepEqual(await api(runPath(id)), beforeRetry)
  const k2 = await api('commands', input('command-3'))
  for (const [row, key] of [[k1, 'command-2'], [k2, 'command-3']]) {
    checkFields(row, ce28[key].expectedResponse.body, [
      'sequence', 'requestId', 'command', 'outcome', 'reasonCode', 'execution',
      'attemptCount', 'evaluatedTransitionId', 'appliedTransitionId', 'proposedReset',
      'confirmedReset', 'readStatus', 'observedState',
    ])
    assert.equal(row.attempts.length, row.attemptCount)
  }
  const history = await api(runPath(id))
  assert.equal(history.entries.length, 3)
  assert.deepEqual(history.entries.slice(1), [k1, k2])
  assert.deepEqual(k2.stateAfter, k1.stateAfter)
  evidence.CE28 = history

  const ce29 = exchanges('ce29-reset')
  const r0 = (await api('reset', reset(id))).createdRunId
  const event = await api('events', { ...ce29.open.input.body, expectedRunId: r0 })
  assert.deepEqual(await api('snapshot'), { currentRunId: r0, state: event })
  const z1 = reset(r0)
  const created = await api('reset', z1)
  const r1 = created.createdRunId
  assert.ok(r1 && r1 !== r0)
  assert.deepEqual(created, { createdRunId: r1, currentRunId: r1, state: initial, replayed: false, isCurrent: true })
  assert.deepEqual(await api('reset', z1), { ...created, replayed: true })
  const conflicts = {}
  async function reject(key, path, body) {
    const expected = ce29[key].expectedResponse
    assert.equal(expected.status, 409)
    const error = await api(path, body, expected.status)
    assert.deepEqual(error, expected.body)
    conflicts[key] = error.code
  }
  await reject('changed', 'reset', { ...z1, requireRequestIds: false })
  await reject('stale', 'reset', reset(r0))
  const r2 = (await api('reset', reset(r1))).createdRunId
  assert.ok(r2 && r2 !== r1 && r2 !== r0)
  const opened = await api('events', { ...ce29['distinguish-current'].input.body, expectedRunId: r2 })
  assert.deepEqual(opened, { ...initial, windowOpen: true, timeMs: opened.timeMs })
  const current = await api(runPath(r2))
  const recovery = await api('reset', z1)
  assert.deepEqual(recovery, { ...created, currentRunId: r2, replayed: true, isCurrent: false })
  await reject('stale-command', 'commands', { ...ce29['stale-command'].input.body, expectedRunId: r1 })
  await reject('legacy-reset', 'reset', ce29['legacy-reset'].input.body)
  assert.deepEqual(await api('state'), opened)
  assert.deepEqual(await api('snapshot'), { currentRunId: r2, state: opened })
  assert.deepEqual(await api(runPath(r2)), current)
  assert.deepEqual((await api(runPath(r1))).entries, [])
  assert.deepEqual(await api(runPath(id)), history)
  assert.deepEqual(await api(runPath(first.runId)), old)
  evidence.CE29 = { recovery, conflicts, current }
  const json = JSON.stringify(evidence, null, 2)
  assert.ok(!json.includes('resetToken') && !json.includes(z1.resetToken), 'Unexpected reset token in evidence')
  if (process.env.J3_REPORT) writeFileSync(process.env.J3_REPORT, json + '\n', { flag: 'wx' })
})
