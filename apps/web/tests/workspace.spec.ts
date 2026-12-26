import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startTracked } from './tracked.ts'

async function capture(page: Page, name: string) {
  const folder = process.env.STUDIO_EVIDENCE
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' })
}

test('WAF decoder reads all eight combinations without sending a command', async ({ page }) => {
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
  await page.setViewportSize({ width: 390, height: 844 })
  let code = '010'
  await page.route('**/home/state', r => r.fulfill({ json: {
    windowOpen: code[0] === '1', acOn: code[1] === '1', fanOn: code[2] === '1', timeMs: 0,
  } }))
  await page.goto('/dashboard')
  for (const value of ['010', '000', '001', '011', '100', '101', '110', '111']) {
    code = value
    await page.getByRole('button', { name: 'Refresh' }).click()
    const explain = page.getByRole('button', { name: 'Explain State code ' + code })
    await expect(explain).toBeVisible()
    await explain.press('Enter')
    const key = page.getByRole('dialog', { name: 'State code' })
    await expect(key).toBeVisible()
    expect(await key.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(key.locator('.bit-row > span')).toHaveText([
      code[0] === '1' ? 'Open' : 'Closed',
      code[1] === '1' ? 'On' : 'Off',
      code[2] === '1' ? 'On' : 'Off',
    ])
    if (value === '010') await capture(page, 'decoder-390')
    await page.keyboard.press('Escape')
    await expect(explain).toBeFocused()
  }
  expect(writes).toEqual([])
})

test('blocked storage does not prevent opening a local file or filtering unknown results', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', { get: () => { throw new Error('disabled') } })
  })
  const before = { windowOpen: true, acOn: true, fanOn: false, timeMs: 50 }
  const history = {
    runId: 'offline', initialState: before, halted: true, entries: [{
      source: 'controlled-command', sequence: 1, stateBefore: before, stateAfter: null,
      readStatus: 'unknown', observedState: null, outcome: 'allow', command: 'ac.off',
      reason: 'Unknown device state', execution: 'unknown', failureReason: 'READ_FAILED', runStatus: 'halted',
    }],
  }
  await page.goto('/run-history')
  await page.locator('input[type=file]').setInputFiles({
    name: 'offline.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(history)),
  })
  await page.getByLabel('Filter events').selectOption('halted')
  await page.getByText('Step evidence', { exact: true }).click()
  const evidence = page.locator('.step-evidence')
  await expect(evidence).toContainText('Unknown')
  await expect(evidence).not.toContainText('000')
  await expect(evidence).not.toContainText('Received')
})

test('the device detail opens with Space and never changes the simulator', async ({ page }) => {
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Fan', exact: true }).press('Space')
  const panel = page.getByRole('dialog', { name: 'Fan' })
  await expect(panel).toContainText('fanOn')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  expect(writes).toEqual([])
})

test('recent runs keep only five confirmed IDs and never store the reset token', async ({ page }) => {
  test.skip(!process.env.RUN_HISTORY_E2E, 'Requires the tracked Rust API')
  await page.goto('/experiments')
  const ids: string[] = []
  for (let i = 0; i < 6; i++) {
    const response = page.waitForResponse(res => res.url().endsWith('/home/reset'))
    await page.getByRole('button', { name: 'Start new run' }).click()
    const id = (await (await response).json()).createdRunId
    await expect(page.getByRole('link', { name: 'View history' })).toHaveAttribute('href', '/run-history?runId=' + id)
    ids.unshift(id)
  }
  await page.reload()
  const links = page.getByRole('region', { name: 'Recent runs' }).getByRole('link')
  await expect(links).toHaveText(ids.slice(0, 5))
  const value = await page.evaluate(() => sessionStorage.getItem('safeflow.recentRuns.v1'))
  expect(JSON.parse(value!)).toEqual(ids.slice(0, 5))
})

test('confirmed run links, last decision and filters preserve every step on export', async ({ page, request }) => {
  test.skip(!process.env.RUN_HISTORY_E2E, 'Requires the tracked Rust API')
  await startTracked(request)
  await page.goto('/experiments')
  await expect(page.getByRole('button', { name: 'Explain State code 010' })).toBeVisible()
  await capture(page, 'setup')
  await page.getByRole('button', { name: 'Start new run' }).click()
  await page.getByRole('button', { name: 'Open window' }).click()
  await expect(page.getByRole('button', { name: 'Close window' })).toBeEnabled()
  await page.getByRole('button', { name: 'Send command' }).click()
  const decision = page.getByRole('region', { name: 'Latest decision' })
  await expect(decision).toContainText('RECOVERY_ALLOWED')
  await page.getByRole('button', { name: 'Close window' }).click()
  await expect(page.getByRole('button', { name: 'Explain State code 000' })).toBeVisible()
  await expect(decision).toContainText('#2')
  const id = (await (await request.get('/api/v1/home/snapshot')).json()).currentRunId
  const run = await (await request.get('/api/v1/home/runs/' + id)).json()
  expect(run.entries).toHaveLength(3)
  const writes: string[] = []
  page.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
  await page.goto('/run-history')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture(page, 'recent-390')
  await page.getByRole('link', { name: id }).click()
  await expect(page.getByRole('listitem')).toHaveCount(3)
  expect(await page.getByRole('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(page.getByRole('listitem')).toHaveCount(3)
  const filter = page.getByLabel('Filter events')
  await filter.selectOption('allow')
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('listitem')).toContainText('#2')
  await page.getByText('Step evidence', { exact: true }).click()
  const evidence = page.locator('.step-evidence')
  await expect(evidence).toContainText('110')
  await expect(evidence).toContainText('100')
  await expect(evidence).toContainText('acRestMs')
  await expect(evidence).toContainText(run.entries[1].requestId)
  await evidence.scrollIntoViewIfNeeded()
  await capture(page, 'step-evidence')
  const search = page.getByRole('searchbox')
  await search.fill('recovery_allowed')
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('main').evaluate(el => el.scrollTo(0, 0))
  await capture(page, 'filtered')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(run)
  await filter.selectOption('deny')
  await expect(page.getByText('No matching events.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByRole('listitem')).toHaveCount(3)
  await page.goto('/run-history')
  await page.getByRole('button', { name: 'Clear list' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: id })).toHaveCount(0)
  expect(writes).toEqual([])
  expect(await (await request.get('/api/v1/home/runs/' + id)).json()).toEqual(run)
})
