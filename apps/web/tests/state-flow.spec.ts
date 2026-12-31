import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startTracked, ids } from './tracked.ts'

const folder = process.env.STUDIO_EVIDENCE
async function capture(page: Page, name: string) {
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' })
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const initialState = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 }

test('State flow · real Rust steps, denial, history selection, reset and read-only polling', async ({ page, request }) => {
  test.skip(!process.env.RUN_HISTORY_E2E, 'Requires the Rust simulator')
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(r.url())
  })
  const { runId } = await startTracked(request)
  await page.goto('/dashboard')
  await button(page, 'State flow').click()
  const graph = page.locator('.flow-graph')
  await expect(graph).toContainText('010')
  await expect(graph).toContainText('Initial state')
  // A separate API client drives the experiment. No dashboard action may write.
  const send = async (command: string) => {
    const reply = await request.post('/api/v1/home/commands', { data: { ...ids(runId), command } })
    expect(reply.ok()).toBe(true)
  }
  const event = await request.post('/api/v1/home/events', { data: { ...ids(runId), type: 'window.open' } })
  expect(event.ok()).toBe(true)
  await send('fan.on')
  await send('ac.off')
  const steps = page.locator('.flow-scroll button')
  await expect(steps).toHaveCount(3, { timeout: 8500 })
  await expect(graph).toHaveAccessibleName('WAF 110 · ac.off · Allowed · 100')
  await expect(graph.locator('.flow-edge i')).toHaveCSS('animation-name', 'flow-progress')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(graph.locator('.flow-edge i')).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(page.locator('.flow-caption')).toContainText('switch-ac-off')
  await capture(page, 'flow-applied')
  await steps.filter({ hasText: '#2' }).click()
  await expect(page.locator('.flow-summary')).toContainText('Denied')
  await expect(graph).toContainText('No state change')
  await expect(graph.locator('.flow-edge')).toHaveCount(0)
  await send('fan.on')
  await expect(steps).toHaveCount(4, { timeout: 8500 })
  await expect(graph).toHaveAccessibleName('WAF 110 · fan.on · Denied · 110')
  await capture(page, 'flow-denied')
  await button(page, 'Follow latest').click()
  await expect(graph).toHaveAccessibleName('WAF 100 · fan.on · Allowed · 101')
  const history = await (await request.get('/api/v1/home/runs/' + runId)).json()
  expect(history.entries).toHaveLength(4)
  if (folder) writeFileSync(join(folder, 'flow-run.json'), JSON.stringify(history, null, 2))
  await button(page, 'Dark mode').click()
  await capture(page, 'flow-dark')
  await button(page, 'Light mode').click()
  for (const width of [1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(graph).toBeInViewport()
    expect(await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await capture(page, 'flow-mobile')
  await steps.filter({ hasText: '#1' }).click()
  await expect(graph).toHaveAccessibleName('WAF 010 · window.open · External event · 110')
  const next = await startTracked(request)
  await expect(page.locator('.flow-meta')).toContainText(next.runId, { timeout: 8500 })
  await expect(steps).toHaveCount(0)
  await expect(graph).toContainText('Initial state')
  await button(page, 'Device board').click()
  await expect(button(page, 'Edit layout')).toBeVisible()
  expect(writes).toEqual([])
})

test('State flow · reject a crossed run and never animate a prediction as an unknown result', async ({ page }) => {
  let reads = 0
  await page.route('**/home/snapshot', route => route.fulfill({ json: {
    currentRunId: ++reads === 1 ? 'old' : 'current', state: initialState,
  } }))
  await page.route('**/home/runs/old', route => route.fulfill({ json: { runId: 'old', initialState, entries: [] } }))
  await page.route('**/home/runs/current', route => route.fulfill({ json: {
    runId: 'current', initialState, halted: true, entries: [{
      sequence: 1, stateBefore: initialState, stateAfter: null, command: 'ac.off', outcome: 'allow',
      source: 'controlled-command', execution: 'unknown', readStatus: 'unknown', observedState: null,
      predictedState: { ...initialState, acOn: false }, reason: 'Fixture',
    }],
  } }))
  await page.goto('/dashboard')
  await button(page, 'State flow').click()
  await expect(page.getByRole('alert')).toContainText('Could not confirm')
  await expect(page.locator('.flow-graph')).toHaveCount(0)
  await button(page, 'Retry').click()
  await expect(page.locator('.flow-meta')).toContainText('Run halted')
  await expect(page.locator('.flow-graph')).toContainText('Unknown')
  await expect(page.locator('.flow-edge i')).toHaveCount(0)
  await expect(page.locator('.flow-graph')).not.toContainText('000')
})

test('State flow · experimental drafts never offer or query the simulator view', async ({ page }) => {
  const calls: string[] = []
  page.on('request', req => { if (req.url().includes('/api/')) calls.push(req.url()) })
  await page.goto('/dashboard?home=experimental')
  await expect(button(page, 'Initial state')).toBeVisible()
  await expect(button(page, 'State flow')).toHaveCount(0)
  expect(calls).toEqual([])
})

test('State flow · reject inconsistent step evidence and recover on retry', async ({ page }) => {
  await page.route('**/home/snapshot', route => route.fulfill({ json: { currentRunId: 'fixture', state: initialState } }))
  let mismatch = true
  await page.route('**/home/runs/fixture', route => route.fulfill({ json: {
    runId: 'fixture', initialState, entries: [{
      sequence: 1, source: 'external-event', event: 'window.close',
      stateBefore: { ...initialState, windowOpen: mismatch }, stateAfter: initialState,
    }],
  } }))
  await page.goto('/dashboard')
  await button(page, 'State flow').click()
  await expect(page.getByRole('alert')).toContainText('Could not confirm')
  await expect(page.locator('.flow-graph')).toHaveCount(0)
  mismatch = false
  await button(page, 'Retry').click()
  await expect(page.locator('.flow-graph')).toContainText('No state change')
})
