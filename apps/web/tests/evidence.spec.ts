import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { mockStart } from './mock-start.ts'

function bits(value: string) {
  return { windowOpen: value[0] === '1', acOn: value[1] === '1', fanOn: value[2] === '1' }
}
const initialState = { ...bits('010'), timeMs: 0 }
const runId = 'fixture'
const command = {
  runId, sequence: 1, source: 'controlled-command', command: 'ac.off',
  outcome: 'allow', reasonCode: 'TRANSITION_ALLOWED', reason: 'Fixture decision',
  model: { id: 'fixture', version: 1 }, rules: [], execution: 'applied',
  transitionId: 'switch-ac-off', reset: ['acRestMs'], violatedRuleIds: [],
  stateBefore: initialState, predictedState: bits('000'), observedState: bits('000'),
  stateAfter: { ...bits('000'), timeMs: 10 },
}

async function exported(page: Page) {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  return JSON.parse(readFileSync(await (await download).path(), 'utf8'))
}

const failures = JSON.parse(readFileSync(
  join(import.meta.dirname, '../../api/tests/fixtures/device-failures.json'), 'utf8',
))

// Expand the P3 projection into a one-command HTTP fixture. It is not a Live run.
for (const id of ['M6-BEFORE', 'M6-AFTER', 'CE31', 'CE24', 'CE25']) {
  test(id + ' keeps the failed execution visible in both views and the export', async ({ page }) => {
    const { status, ...row } = failures[id]
    const recovery = id === 'CE24' || id === 'CE25'
    const start = recovery ? { ...bits('110'), timeMs: 0 } : initialState
    const after = row.stateAfter && { ...bits(row.stateAfter), timeMs: row.attempts[0]?.sentAt ?? 0 }
    await mockStart(page, runId, start)
    const history = { runId, initialState: start, entries: [] as object[], halted: true }
    await page.route('**/home/commands', async route => {
      const request = route.request().postDataJSON()
      expect(request.command).toBe(row.command)
      const entry = {
        ...command, ...row, requestId: request.requestId, stateBefore: start, stateAfter: after,
        // The pre-dispatch decision is unchanged by the subsequent device failure.
        ...(recovery && {
          reasonCode: 'RECOVERY_ALLOWED', reason: 'Turning off the AC restores the window-AC rule.',
          ruleId: 'window-ac', violatedRuleIds: ['window-ac'], rules: [{ id: 'window-ac', version: 1 }],
        }),
        transitionId: row.command === 'fan.on' ? 'switch-fan-on' : 'switch-ac-off',
        reset: row.proposedReset, predictedState: bits(row.predictedState),
        observedState: row.observedState && bits(row.observedState),
      }
      history.entries.push(entry)
      await page.route('**/home/runs/' + runId, r => r.fulfill({ json: history }))
      await page.route('**/home/snapshot', r => after
        ? r.fulfill({ json: { currentRunId: runId, state: after } })
        : r.abort())
      await route.fulfill({ status, json: entry })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/experiments')
    await page.getByRole('button', { name: 'Start new run' }).click()
    await page.getByLabel('Controlled command').selectOption(row.command)
    const send = page.getByRole('button', { name: 'Send command' })
    await send.click()
    for (const view of ['experiments', 'history']) {
      if (view === 'history') await page.getByRole('link', { name: 'View history' }).click()
      const decision = page.locator('.run-decision')
      await expect(decision).toContainText('Allowed')
      if (id === 'CE24' || id === 'CE25') {
        await expect(decision).toContainText('RECOVERY_ALLOWED')
        await expect(decision.locator('dt', { hasText: 'Rule ID' }).locator('+ dd')).toHaveText('window-ac')
        if (view === 'history') {
          await page.getByRole('button', { name: 'Inspect decision' }).click()
          const inspector = page.getByRole('dialog', { name: 'Decision inspector' })
          await expect(inspector.getByText('Violations before', { exact: true }).locator('+ dd')).toHaveText('window-ac')
          await page.keyboard.press('Escape')
        }
      }
      await expect(decision.getByRole('alert')).toContainText('Run halted · ' + row.failureReason)
      const execution = id === 'CE24' ? 'Prediction mismatch' : row.execution
      await expect(decision.locator('dd').first()).toHaveText(execution, { ignoreCase: true })
      await expect(decision.locator('dd').nth(1)).toHaveText(String(row.attemptCount))
      const expected = id === 'M6-BEFORE' ? 'Not read' : id === 'CE25' ? 'Unknown'
        : row.observedState[1] === '1' ? 'On' : 'Off'
      await expect(decision.locator('tbody tr').nth(1).locator('td').last()).toHaveText(expected)
      if (view === 'experiments') await expect(send).toBeDisabled()
      if (view === 'experiments' && id === 'CE25') {
        await expect(page.getByText('Current device state unknown')).toBeVisible()
        await expect(page.getByRole('article')).toHaveCount(0)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      if (process.env.STUDIO_EVIDENCE && id === 'M6-BEFORE') {
        await decision.scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(process.env.STUDIO_EVIDENCE, view + '-halted.png'), fullPage: true })
      }
    }
    const data = await exported(page)
    if (id === 'CE24' || id === 'CE25') {
      expect(data.entries[0]).toMatchObject({
        reasonCode: 'RECOVERY_ALLOWED', violatedRuleIds: ['window-ac'], outcome: 'allow',
        execution: id === 'CE24' ? 'predictionMismatch' : 'unknown',
      })
    }
    expect(data).toEqual(history)
    if (process.env.STUDIO_EVIDENCE) {
      const folder = join(process.env.STUDIO_EVIDENCE, 'fixtures')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, id + '.json'), JSON.stringify(data, null, 2))
    }
  })
}

for (const recorded of [true, false]) {
  test('legacy readback recorded = ' + recorded, async ({ page }) => {
    const entry = { ...command, observedState: recorded ? bits('000') : undefined }
    const history = { runId, initialState, entries: [entry] }
    await page.route('**/home/runs/' + runId, r => r.fulfill({ json: history }))
    await page.goto('/run-history?runId=' + runId)
    await expect(page.locator('tbody tr').nth(1).locator('td').last()).toHaveText(recorded ? 'Off' : 'Not recorded')
    expect(await exported(page)).toStrictEqual(JSON.parse(JSON.stringify(history)))
  })
}

for (const field of ['key order', 'transitionId', 'reset', 'violatedRuleIds', 'sequence']) {
  test('compare command and history by value · ' + field, async ({ page }) => {
    await mockStart(page, runId, initialState)
    await page.route('**/home/commands', async route => {
      const reply = { ...command, requestId: route.request().postDataJSON().requestId }
      const stored = Object.fromEntries(Object.entries(reply).reverse())
      stored.model = { version: 1, id: 'fixture' }
      if (field === 'transitionId') stored.transitionId = 'other'
      if (field === 'reset') stored.reset = []
      if (field === 'violatedRuleIds') stored.violatedRuleIds = ['other']
      if (field === 'sequence') stored.sequence = 2
      await page.route('**/home/runs/' + runId, r =>
        r.fulfill({ json: { runId, initialState, entries: [stored], halted: false } }),
      )
      await page.route('**/home/snapshot', r =>
        r.fulfill({ json: { currentRunId: runId, state: reply.stateAfter } }),
      )
      await route.fulfill({ json: reply })
    })
    await page.goto('/experiments')
    await page.getByRole('button', { name: 'Start new run' }).click()
    await page.getByRole('button', { name: 'Send command' }).click()
    if (field === 'key order') {
      await expect(page.getByRole('region', { name: 'Latest decision' })).toContainText('Allowed')
    } else {
      await expect(page.getByRole('alert')).toContainText('Could not confirm')
      await expect(page.getByRole('button', { name: 'Send command' })).toBeDisabled()
    }
  })
}

const recorded = { ...command, requestId: 'K1', readStatus: 'observed' }
const goodRun = { runId, initialState, entries: [recorded] }

test('A02 · missing dispatch facts never produce a matching trace', async ({ page }) => {
  const run = {
    ...goodRun, entries: [{ ...recorded, evaluatedAt: 0 }],
    binding: { semanticHash: '1'.repeat(64) },
    traceSchema: 'safeflow.home-trace/1', traceDigest: '2'.repeat(64),
  }
  await page.goto('/run-history')
  await page.getByLabel('Run file', { exact: true }).setInputFiles({
    name: 'missing-count.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(run)),
  })
  await expect(page.getByRole('alert')).toHaveText('Incomplete trace.')
})

// Transport check only. T1 values are offline expectations and the digest is a
// marker. Neither establishes which definition the live Rust pilot evaluates.
test('S2 · preserve supplied history hashes across download and offline reopen', async ({ page }) => {
  const { cases } = JSON.parse(readFileSync(
    join(import.meta.dirname, '../../../docs/experiments/0.3.0/core/cases.json'), 'utf8',
  ))
  const expected = (id: string) =>
    cases.find((row: { caseId: string }) => row.caseId === id).expected.semanticHash
  expect(expected('TIME')).toEqual(expected('LAYOUT'))
  expect(expected('TIME')).not.toEqual(expected('THRESHOLD'))
  const runs = ['TIME', 'THRESHOLD'].map((id, i) => ({
    ...goodRun, runId: id, entries: [{ ...recorded, runId: id }],
    binding: { modelId: 'fixture', modelVersion: 1, buildId: null, governed: false, semanticHash: expected(id) },
    traceDigest: (i ? 'b' : 'a').repeat(64),
  }))
  for (const run of runs) {
    await page.route('**/home/runs/' + run.runId, r => r.fulfill({ json: run }))
    await page.goto('/run-history?runId=' + run.runId)
    await expect(page.getByText('Trace not checked.')).toBeVisible()
    const file = await exported(page)
    expect(file).toEqual(run)
    await page.goto('/run-history')
    await page.context().setOffline(true)
    try {
      await page.getByLabel('Run file', { exact: true }).setInputFiles({
        name: run.runId + '.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
      })
      expect(await exported(page)).toEqual(run)
    } finally {
      await page.context().setOffline(false)
    }
  }
})

const marker = 'SYNTHETIC_ONLY'
const invalidRuns = {
  'A02 malformed digest': { ...goodRun, traceDigest: '0'.repeat(63) },
  'A02 missing identity': { ...goodRun, traceSchema: 'safeflow.home-trace/1', traceDigest: '0'.repeat(64) },
  'A02 unknown schema': { ...goodRun, traceSchema: 'other', binding: { semanticHash: '1'.repeat(64) }, traceDigest: '0'.repeat(64) },
  'A01 reset token on run': { ...goodRun, resetToken: marker },
  'A01 reset token on entry': { ...goodRun, entries: [{ ...recorded, resetToken: marker }] },
  'A01 nested reset token in binding': {
    ...goodRun, binding: { modelId: 'fixture', modelVersion: 1, governed: false, buildId: null, resetToken: marker },
  },
  'A01 nested credential': {
    ...goodRun, entries: [{ ...recorded, attempts: [{ ordinal: 1, authorization: marker }], attemptCount: 1 }],
  },
  'A04 ID reused across command and event': {
    ...goodRun, entries: [recorded, {
      requestId: 'K1', source: 'external-event', sequence: 2, event: 'window.open',
      stateBefore: recorded.stateAfter, stateAfter: { ...bits('100'), timeMs: 20 },
    }],
  },
  'A04 duplicate command ID': { ...goodRun, entries: [recorded, { ...recorded, sequence: 2 }] },
  'A04 contradictory readback': {
    ...goodRun, entries: [{ ...recorded, observedState: bits('010') }],
  },
  'A04 legacy readback contradicts state after': {
    ...goodRun, entries: [{ ...command, observedState: bits('010') }],
  },
}

for (const [name, run] of Object.entries(invalidRuns)) {
  test(name + ' prevents export from file and API', async ({ page }) => {
    await page.goto('/run-history')
    await page.getByLabel('Run file', { exact: true }).setInputFiles({
      name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(run)),
    })
    await expect(page.getByRole('alert')).toContainText('Could not read this file')
    await expect(page.getByRole('button', { name: 'Export JSON' })).toHaveCount(0)
    await page.route('**/home/runs/' + runId, r => r.fulfill({ json: run }))
    await page.goto('/run-history?runId=' + runId)
    await expect(page.getByRole('alert')).toContainText('Could not load')
    await expect(page.getByRole('button', { name: 'Export JSON' })).toHaveCount(0)
  })
}

test('A04 legacy entries without IDs keep recorded bits and different timestamps', async ({ page }) => {
  const run = { runId, initialState, entries: [
    { ...command, observedState: { ...bits('000'), timeMs: 12 } },
    { sequence: 2, source: 'external-event', event: 'window.open',
      stateBefore: command.stateAfter, stateAfter: { ...bits('100'), timeMs: 20 } },
  ] }
  await page.goto('/run-history')
  await page.getByLabel('Run file', { exact: true }).setInputFiles({
    name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(run)),
  })
  expect(await exported(page)).toEqual(run)
})

test('history rejects a swapped sequence instead of sorting it', async ({ page }) => {
  const entries = [{ ...command, sequence: 2 }, command]
  await page.route('**/home/runs/' + runId, r => r.fulfill({ json: { runId, initialState, entries } }))
  await page.goto('/run-history?runId=' + runId)
  await expect(page.getByRole('alert')).toContainText('Could not load')
  await expect(page.getByRole('button', { name: 'Export JSON' })).toHaveCount(0)
})

test('an exported run opens locally with no history service or writes', async ({ page }) => {
  const history = { runId, initialState, entries: [command] }
  await page.route('**/home/runs/' + runId, r => r.fulfill({ json: history }))
  await page.goto('/run-history?runId=' + runId)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const path = await (await download).path()
  const requests: string[] = []
  await page.route('**/home/**', route => {
    if (!route.request().url().endsWith('/home/state')) requests.push(route.request().url())
    return route.abort()
  })
  await page.goto('/run-history')
  const open = page.getByRole('button', { name: 'Open JSON' })
  const picker = page.waitForEvent('filechooser')
  await open.click()
  await (await picker).setFiles(path)
  await expect(page.getByText(/Local file · Read-only/)).toContainText(runId)
  await expect(page.getByRole('button', { name: 'Refresh history' })).toHaveCount(0)
  expect(await exported(page)).toEqual(history)
  await page.locator('input[type=file]').setInputFiles({
    name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"runId":"partial"}'),
  })
  await expect(page.getByRole('alert')).toContainText('Could not read this file')
  await expect(page.getByRole('button', { name: 'Export JSON' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Close file' }).click()
  expect(requests).toEqual([])
})

// Optional second pass with the Rust service stopped and Vite preview still available.
const offline = process.env.STUDIO_REOPEN_DIR
if (offline) {
  test('reopen six saved runs after stopping the simulator', async ({ page }) => {
    const calls: string[] = []
    page.on('request', r => {
      if (r.url().includes('/api/') && !r.url().endsWith('/home/state')) calls.push(r.url())
    })
    await page.goto('/run-history')
    await expect(page.getByText('API offline').first()).toBeVisible()
    for (const id of ['H1', 'H2', 'H3', 'H4', 'NEW-01', 'NEW-02']) {
      const path = join(offline, id + '.json')
      const run = JSON.parse(readFileSync(path, 'utf8'))
      await page.locator('input[type=file]').setInputFiles(path)
      await expect(page.getByText(/Local file · Read-only/)).toContainText(run.runId)
      await expect(page.getByText('Trace matches the recorded digest.')).toBeVisible()
      expect(await exported(page)).toEqual(run)
    }
    expect(calls).toEqual([])
  })
}
