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
    const start = id === 'CE24' || id === 'CE25' ? { ...bits('110'), timeMs: 0 } : initialState
    const after = row.stateAfter && { ...bits(row.stateAfter), timeMs: row.attempts[0]?.sentAt ?? 0 }
    await mockStart(page, runId, start)
    const history = { runId, initialState: start, entries: [] as object[], halted: true }
    await page.route('**/home/commands', async route => {
      const request = route.request().postDataJSON()
      expect(request.command).toBe(row.command)
      const entry = {
        ...command, ...row, requestId: request.requestId, stateBefore: start, stateAfter: after,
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
      expect(await exported(page)).toEqual(run)
    }
    expect(calls).toEqual([])
  })
}
