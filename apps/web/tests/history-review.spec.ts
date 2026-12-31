import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ids, startTracked } from './tracked.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const active = (page: Page) => page.locator('.observed-graph [data-active=true] .observed-code')
const state = (waf: string, timeMs = 0) => ({
  windowOpen: waf[0] === '1', acOn: waf[1] === '1', fanOn: waf[2] === '1', timeMs,
})
function trace(runId = 'Example A') {
  return { runId, initialState: state('010'), entries: [
    { sequence: 1, source: 'external-event', event: 'window.open', stateBefore: state('010', 10), stateAfter: state('110', 10) },
    { sequence: 2, source: 'controlled-command', command: 'fan.on', outcome: 'deny', execution: 'skipped',
      stateBefore: state('110', 20), stateAfter: state('110', 20), reason: 'Window open', reasonCode: 'BLOCKED' },
  ] }
}
async function open(page: Page, run: unknown, label = 'Run file') {
  await page.getByLabel(label, { exact: true }).setInputFiles({
    name: 'run.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(run)),
  })
}
async function capture(page: Page, file: string) {
  const dir = process.env.STUDIO_EVIDENCE
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, file + '.png'), animations: 'disabled', fullPage: true })
}
function track(page: Page) {
  const requests: string[] = []
  page.on('request', req => {
    if (req.url().includes('/api/') && !req.url().endsWith('/home/state')) requests.push(req.method() + ' ' + req.url())
  })
  return requests
}

test('F9 · replay a recorded Rust run after a reset, never follow a new run', async ({ page, request }) => {
  test.skip(!process.env.RUN_HISTORY_E2E || !!process.env.STUDIO_REOPEN_DIR, 'Requires Rust')
  const { runId } = await startTracked(request)
  await request.post('/api/v1/home/events', { data: { ...ids(runId), type: 'window.open' } })
  for (const command of ['fan.on', 'ac.off', 'fan.on'])
    await request.post('/api/v1/home/commands', { data: { ...ids(runId), command } })
  await startTracked(request)
  const requests = track(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/run-history?runId=' + runId)
  await button(page, 'State flow').click()
  await expect(active(page)).toHaveText('101')
  await expect(button(page, 'Follow latest')).toHaveCount(0)
  await page.getByLabel('Playback speed').selectOption('2')
  await button(page, 'Replay').click()
  await expect(active(page)).toHaveText('010')
  await button(page, 'Pause').click()
  await page.getByRole('button', { name: /#2 fan.on/ }).click()
  await expect(page.locator('.flow-summary')).toContainText('Denied')
  await expect(active(page)).toHaveText('110')
  await capture(page, 'history-flow')
  await button(page, 'Step').click()
  await button(page, 'Next step').click()
  await expect(page.locator('.flow-graph')).toHaveAccessibleName(/110.*100/)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain('GET ')
  expect(requests[0]).toContain('/runs/' + runId)
})

test('F9 · local playback ignores event filters, retains original export and resets on file replacement', async ({ page }) => {
  const requests = track(page)
  await page.goto('/run-history')
  await open(page, trace())
  await page.getByLabel('Filter events').selectOption('deny')
  await button(page, 'State flow').click()
  await expect(page.getByLabel('Step position')).toHaveText('2 / 2')
  await page.getByRole('slider').press('Home')
  await expect(active(page)).toHaveText('010')
  await button(page, 'Events').click()
  await expect(page.getByLabel('Filter events')).toHaveValue('deny')
  const download = page.waitForEvent('download')
  await button(page, 'Export JSON').click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(trace())
  await button(page, 'State flow').click()
  await button(page, 'Replay').click()
  await open(page, { ...trace(), entries: [] })
  await button(page, 'State flow').click()
  await expect(button(page, 'Replay')).toBeDisabled()
  await expect(active(page)).toHaveText('010')
  expect(requests).toEqual([])
})

test('F9 · a gap blocks replay, unknown stays unknown, and compact playback fits', async ({ page }) => {
  await page.goto('/run-history')
  const broken = trace()
  broken.entries[1].stateBefore = state('111')
  await open(page, broken)
  await button(page, 'State flow').click()
  await expect(page.getByRole('alert')).toContainText('gap at step 2')
  await expect(page.locator('.observed-graph')).toHaveCount(0)
  const run = trace()
  Object.assign(run.entries[1], {
    command: 'ac.off', outcome: 'allow', reason: 'No device response', execution: 'unknown', stateAfter: null,
    predictedState: state('100'), observedState: null, readStatus: 'unknown', runStatus: 'halted',
  })
  await open(page, { ...run, halted: true })
  await button(page, 'State flow').click()
  await button(page, 'Dark mode').click()
  await expect(page.locator('.observed-graph')).toHaveAccessibleName(/Result unknown/)
  await expect(active(page)).toHaveCount(0)
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(button(page, 'Replay')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await capture(page, 'history-flow-mobile')
})

async function compareFiles(page: Page, left: unknown, right: unknown) {
  await page.goto('/run-history')
  await open(page, left)
  await button(page, 'Compare').click()
  await open(page, right, 'Comparison file')
}

test('F10 · compare two Rust runs ending in the same state and jump to their first different step', async ({ page, request }) => {
  test.skip(!process.env.RUN_HISTORY_E2E || !!process.env.STUDIO_REOPEN_DIR, 'Requires Rust')
  async function record(actions: string[]) {
    const { runId } = await startTracked(request)
    for (const action of actions) {
      const event = action === 'window.open'
      const result = await request.post('/api/v1/home/' + (event ? 'events' : 'commands'), {
        data: { ...ids(runId), ...(event ? { type: action } : { command: action }) },
      })
      expect(result.ok()).toBe(true)
    }
    return runId
  }
  const a = await record(['window.open', 'ac.off', 'fan.on'])
  const b = await record(['fan.on', 'window.open', 'ac.off'])
  const requests = track(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/run-history?runId=' + a)
  await button(page, 'Compare').click()
  await page.getByLabel('Run B', { exact: true }).fill(b)
  await button(page, 'Compare runs').click()
  await expect(page.getByText('First difference · Step 1')).toBeVisible()
  const first = page.locator('.diff-table details').first()
  await expect(first.locator('summary')).toContainText('010 → 110')
  await expect(first.locator('summary')).toContainText('010 → 011')
  await expect(page.locator('.diff-table summary').last().locator('code')).toHaveText([/→ 101/, /→ 101/])
  await expect(first.locator('.diff-values')).toHaveCount(3)
  await capture(page, 'compare-runs')
  await first.locator('summary').click()
  await button(page, 'Jump to first').click()
  await expect(first.locator('summary')).toBeFocused()
  await button(page, 'Events').click()
  await button(page, 'Compare').click()
  await expect(page.getByText('First difference · Step 1')).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests.every(r => r.startsWith('GET '))).toBe(true)
})

test('F10 · timing is opt-in, ID changes are ignored, no file contents are submitted', async ({ page }) => {
  const requests = track(page)
  const b = trace('Example B')
  Object.assign(b.entries[1], { requestId: 'different', stateBefore: state('110', 30), receivedAt: 30 })
  await compareFiles(page, trace(), b)
  await expect(page.getByText('No differences in compared fields')).toBeVisible()
  await page.getByLabel('Include timing').check()
  await expect(page.getByText('First difference · Step 2')).toBeVisible()
  await expect(page.locator('.diff-values')).toHaveCount(2)
  await page.getByLabel('Differences only').check()
  await expect(page.locator('.same-step')).toHaveCount(0)
  await page.getByLabel('Include timing').uncheck()
  await expect(page.getByText('No differences in compared fields')).toBeVisible()
  const download = page.waitForEvent('download')
  await button(page, 'Export run A').click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(trace())
  expect(requests).toEqual([])
})

test('F10 · reject invalid file, preserve A, distinguish extra steps, empty runs and initial mismatch', async ({ page }) => {
  await compareFiles(page, trace(), { ...trace(), entries: [trace().entries[1]] })
  await expect(page.getByRole('alert')).toContainText('Invalid run B')
  await open(page, { ...trace('Shorter'), entries: [trace().entries[0]] }, 'Comparison file')
  await expect(page.getByText('First difference · Step 2')).toBeVisible()
  await expect(page.locator('.diff-values')).toContainText('Missing')
  await button(page, 'Change run B').click()
  await open(page, { runId: 'Empty', initialState: state('000'), entries: [] }, 'Comparison file')
  await expect(page.getByText('First difference · Initial state')).toBeVisible()
  await expect(page.locator('.diff-values').first()).toContainText('Initial WAF')
  await button(page, 'Close file').click()
  await expect(page.locator('.run-compare')).toHaveCount(0)
})

test('F10 · unknown readback stays distinct, changes beyond actions are visible at narrow widths', async ({ page }) => {
  const b = trace('Example B')
  Object.assign(b.entries[1], { outcome: 'allow', execution: 'unknown', stateAfter: null,
    observedState: null, readStatus: 'unknown', reasonCode: 'READ_FAILED', runStatus: 'halted' })
  await compareFiles(page, trace(), { ...b, halted: true })
  await expect(page.getByText('First difference · Step 2')).toBeVisible()
  await expect(page.locator('.diff-table summary').first()).toContainText('110 → Unknown')
  await expect(page.locator('.diff-values').filter({ hasText: 'Observed WAF' })).toContainText('Unavailable (null)')
  await button(page, 'Dark mode').click()
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.getByLabel('Include timing')).toBeInViewport()
  }
  await button(page, 'Jump to first').click()
  await capture(page, 'compare-mobile')
})

test('F10 · missing B can be retried by file, A stays available and a late fetch cannot replace it', async ({ page }) => {
  await page.route('**/home/runs/absent', route => route.fulfill({ status: 404 }))
  await page.goto('/run-history')
  await open(page, trace())
  await button(page, 'Compare').click()
  await page.getByLabel('Run B', { exact: true }).fill('absent')
  await button(page, 'Compare runs').click()
  await expect(page.getByRole('alert')).toContainText('Run B not found')
  const next = trace('New')
  Object.assign(next.entries[1], { reasonCode: 'ANOTHER_CODE' })
  await open(page, next, 'Comparison file')
  await expect(page.locator('.diff-values')).toContainText('Reason code')
  await button(page, 'Change run B').click()
  await page.route('**/home/runs/slow', async route => {
    await new Promise(resolve => setTimeout(resolve, 250))
    await route.fulfill({ json: trace('slow') })
  })
  await page.getByLabel('Run B', { exact: true }).fill('slow')
  const started = page.waitForRequest('**/home/runs/slow')
  await button(page, 'Compare runs').click()
  await started
  await button(page, 'Events').click()
  await button(page, 'Compare').click()
  await expect(page.getByLabel('Run B', { exact: true })).toBeVisible()
  await expect(page.locator('.compare-sources')).toContainText('Example A')
})

if (process.env.STUDIO_REOPEN_DIR) {
  test('F9 + F10 · replay and compare original H3 and NEW-02 files after stopping Rust', async ({ page }) => {
    const requests = track(page)
    await page.goto('/run-history')
    await expect(page.getByText('API offline').first()).toBeVisible()
    await page.getByLabel('Run file', { exact: true }).setInputFiles(join(process.env.STUDIO_REOPEN_DIR!, 'H3.json'))
    await button(page, 'State flow').click()
    await expect(active(page)).toHaveText('101')
    await button(page, 'Previous step').click()
    await expect(active(page)).toHaveText('100')
    await button(page, 'Compare').click()
    await page.getByLabel('Comparison file').setInputFiles(join(process.env.STUDIO_REOPEN_DIR!, 'NEW-02.json'))
    await expect(page.getByText('First difference · Step 1')).toBeVisible()
    await capture(page, 'compare-offline')
    expect(requests).toEqual([])
  })
}
