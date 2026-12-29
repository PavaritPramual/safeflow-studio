// J3.7 / S4: two Node clients, one disposable Rust API, no published ports.
// Set J3_API_IMAGE and J3_CLIENT_IMAGE to local Rust API and Node 24 images.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

// Each worker runs in a separate network namespace. The parent only coordinates
// which requests to send. All reads and writes go through these clients.
async function worker() {
  const ip = Object.values(networkInterfaces()).flat().find(i => !i.internal && i.family === 'IPv4')
  console.log(JSON.stringify({ ip: ip.address }))
  for await (const line of createInterface({ input: process.stdin })) {
    const { path, body, start } = JSON.parse(line)
    if (start) await delay(Math.max(0, start - Date.now()))
    const sent = performance.timeOrigin + performance.now()
    const response = await fetch('http://simulator:3000/api/v1/home/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await response.json()
    const received = performance.timeOrigin + performance.now()
    console.log(JSON.stringify({ status: response.status, data, sent, received }))
  }
}

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 30000 }).trim()
const net = 'j3-' + randomUUID()
const containers = []

async function client(image) {
  const id = docker('create', '--pull=never', '-i', '--network', net,
    '--mount', 'type=bind,source=' + import.meta.filename + ',target=/client.mjs,readonly',
    '--entrypoint', 'node', image, '/client.mjs', 'worker')
  containers.push(id)
  const child = spawn('docker', ['start', '-ai', id], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  async function next() {
    const timeout = setTimeout(() => child.kill(), 15000)
    try {
      const line = await lines.next()
      assert.ok(!line.done, 'client stopped before replying')
      return JSON.parse(line.value)
    } finally {
      clearTimeout(timeout)
    }
  }
  const { ip } = await next()
  return { ip, send(path, body, start) {
    child.stdin.write(JSON.stringify({ path, body, start }) + '\n')
    return next()
  } }
}

async function check(a, b) {
  assert.notEqual(a.ip, b.ip)
  console.log('Client IPs', a.ip, b.ip)
  async function read(client, path) {
    const result = await client.send(path)
    assert.equal(result.status, 200)
    return result.data
  }
  async function race(path, left, right = left) {
    const start = Date.now() + 250
    const replies = await Promise.all([a.send(path, left, start), b.send(path, right, start)])
    console.log(path, replies.map(({ status, sent, received }) => ({ status, sent, received })))
    assert.ok(Math.max(...replies.map(r => r.sent)) < Math.min(...replies.map(r => r.received)),
      'Client request intervals did not overlap. Rerun the isolated test.')
    return replies.sort((x, y) => x.status - y.status)
  }
  const initial = await read(a, 'snapshot')
  assert.deepEqual(await read(b, 'snapshot'), initial)
  const reset = (expectedRunId) => ({ expectedRunId, resetToken: randomUUID(), requireRequestIds: true })
  const token = reset(initial.currentRunId)
  const [first, second] = await race('reset', token)
  assert.deepEqual([first.status, second.status], [200, 200])
  assert.deepEqual([first.data.replayed, second.data.replayed].sort(), [false, true])
  const run = first.data.createdRunId
  assert.equal(second.data.createdRunId, run)
  assert.equal((await read(b, 'snapshot')).currentRunId, run)
  const off = { expectedRunId: run, requestId: 'K1', command: 'ac.off' }
  const [x, y] = await race('commands', off)
  assert.deepEqual([x.status, y.status], [200, 200])
  assert.deepEqual(x.data, y.data)
  assert.equal(x.data.attemptCount, 1)
  assert.equal(x.data.attempts.length, 1)
  assert.equal(x.data.stateAfter.acOn, false)
  const history = await read(b, 'runs/' + run)
  assert.deepEqual(history.entries, [x.data])
  assert.equal(x.data.sequence, 1)
  assert.equal(x.data.requestId, off.requestId)
  assert.equal(x.data.lastProcessedAt, x.data.evaluatedAt)
  const [ok, conflict] = await race('commands', off, { ...off, command: 'fan.on' })
  assert.deepEqual([ok.status, conflict.status], [200, 409])
  assert.deepEqual(ok.data, x.data)
  assert.deepEqual(await read(a, 'state'), x.data.stateAfter)
  assert.deepEqual(await read(b, 'runs/' + run), history)
  const [winner, stale] = await race('reset', reset(run), reset(run))
  assert.deepEqual([winner.status, stale.status], [200, 409])
  assert.equal(stale.data.code, 'STALE_RUN')
  const current = winner.data.createdRunId
  assert.notEqual(current, run)
  const replay = await a.send('reset', token)
  assert.equal(replay.data.replayed, true)
  assert.equal(replay.data.createdRunId, run)
  assert.equal(replay.data.currentRunId, current)
  assert.equal(replay.data.isCurrent, false)
  assert.equal((await b.send('commands', off)).status, 409)
  assert.deepEqual(await read(a, 'runs/' + run), history)
  assert.deepEqual((await read(b, 'runs/' + current)).entries, [])
  assert.deepEqual(await read(a, 'snapshot'), { ...initial, currentRunId: current })
  const reused = await b.send('commands', { ...off, expectedRunId: current })
  assert.equal(reused.status, 200)
  assert.equal(reused.data.runId, current)
  assert.equal(reused.data.sequence, 1)
  assert.deepEqual((await read(a, 'runs/' + current)).entries, [reused.data])
  assert.deepEqual(await read(b, 'runs/' + run), history)
  console.log('PASS duplicate reset, duplicate command, payload conflict, competing resets and stale retry')
}

if (process.argv[2] === 'worker') {
  await worker()
} else {
  const { J3_API_IMAGE: api, J3_CLIENT_IMAGE: node } = process.env
  assert.ok(api && node, 'Set J3_API_IMAGE and J3_CLIENT_IMAGE')
  docker('network', 'create', '--internal', net)
  try {
    containers.push(docker('run', '--pull=never', '-d', '--network', net,
      '--network-alias', 'simulator', '-e', 'HOST=0.0.0.0', api))
    await check(await client(node), await client(node))
  } finally {
    if (containers.length) docker('rm', '-f', ...containers)
    docker('network', 'rm', net)
  }
}
