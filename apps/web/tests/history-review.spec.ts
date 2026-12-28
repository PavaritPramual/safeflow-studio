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
