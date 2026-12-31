// S4 lab check. Each participant needs a local port to the SAME disposable API.
// prepare prints the shared run and deadline. Each send creates its own private
// token and writes a report to stdout. Compare only the two redacted reports.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const [mode, first, second] = process.argv.slice(2)
const initial = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 }
async function api(path, body) {
  const port = process.env.J3_DISPOSABLE_PORT
  assert.match(port ?? '', /^[1-9][0-9]{0,4}$/, 'Set J3_DISPOSABLE_PORT for a dedicated simulator')
  assert.ok(Number(port) <= 65535)
  const reply = await fetch('http://127.0.0.1:' + port + '/api/v1/home/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!body) assert.equal(reply.status, 200)
  return { status: reply.status, data: await reply.json() }
}
const get = async path => (await api(path)).data

if (mode === 'prepare') {
  const { currentRunId } = await get('snapshot')
  const deadline = new Date(Date.now() + 120000).toISOString()
  console.log('node scripts/test-j3-paired-reset.mjs send', currentRunId, deadline)
} else if (mode === 'send') {
  const expectedRunId = first
  const target = Date.parse(second)
  const before = await get('snapshot')
  assert.equal(before.currentRunId, expectedRunId, 'Both clients must use the prepared run')
  const oldPath = 'runs/' + encodeURIComponent(expectedRunId)
  const old = await get(oldPath)
  const token = randomUUID()
  const wait = target - Date.now()
  assert.ok(wait > 0 && wait <= 180000, 'Prepare a fresh deadline and check both clocks')
  await delay(wait)
  const sent = Date.now()
  const { status, data } = await api('reset', { expectedRunId, resetToken: token, requireRequestIds: true })
  const received = Date.now()
  const { currentRunId, state } = await get('snapshot')
  assert.notEqual(currentRunId, expectedRunId)
  assert.deepEqual(state, initial)
  if (status === 200) {
    assert.equal(data.createdRunId, currentRunId)
    assert.equal(data.replayed, false)
    assert.equal(data.isCurrent, true)
  } else {
    assert.equal(status, 409)
    assert.equal(data.code, 'STALE_RUN')
  }
  assert.deepEqual(await get(oldPath), old)
  const current = await get('runs/' + encodeURIComponent(currentRunId))
  assert.deepEqual(current.initialState, initial)
  assert.deepEqual(current.entries, [])
  console.log(JSON.stringify({ expectedRunId, target, sent, received, status, currentRunId }))
} else if (mode === 'compare') {
  const [a, b] = [first, second].map(file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))
  for (const key of ['expectedRunId', 'target', 'currentRunId']) assert.equal(a[key], b[key], key)
  assert.ok(a.expectedRunId && a.currentRunId && a.expectedRunId !== a.currentRunId)
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
  for (const r of [a, b]) {
    assert.ok([r.target, r.sent, r.received].every(Number.isSafeInteger))
    assert.ok(r.received >= r.sent && Math.abs(r.sent - r.target) < 1000, 'Check scheduling and clocks')
  }
  assert.ok(Math.max(a.sent, b.sent) < Math.min(a.received, b.received), 'No observed overlap. Repeat the test.')
  console.log('PASS one winner, one stale request, same new run. Verify host identity and clock sync separately.')
} else {
  throw new Error('Use prepare, send <runId> <UTC deadline>, or compare <reportA> <reportB>')
}
