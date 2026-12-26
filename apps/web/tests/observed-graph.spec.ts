import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ids, startTracked } from './tracked.ts'

const folder = process.env.STUDIO_EVIDENCE
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const slider = (page: Page) => page.getByRole('slider', { name: 'Timeline' })
async function openGraph(page: Page) {
  await page.goto('/dashboard')
  await button(page, 'State flow').click()
  await button(page, 'Graph').click()
  await expect(page.locator('.observed-graph')).toBeVisible()
}
async function capture(page: Page, name: string) {
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' })
}

test('F7 · Rust trace, blocked request, replay, scrubbing and live reset never send a command', async ({ page, request }) => {
  test.skip(!process.env.RUN_HISTORY_E2E, 'Requires real Rust API')
  const writes: string[] = []
  page.on('request', req => {
    if (req.url().includes('/api/') && req.method() !== 'GET') writes.push(req.url())
  })
  const { runId } = await startTracked(request)
  const send = async (command: string) => {
    const result = await request.post('/api/v1/home/commands', { data: { ...ids(runId), command } })
    expect(result.ok()).toBe(true)
  }
  await openGraph(page)
  const svg = page.locator('.observed-graph')
  const active = svg.locator('[data-active=true] .observed-code')
  await expect(active).toHaveText('010')
  await expect(slider(page)).toBeDisabled()
  await expect(button(page, 'Replay')).toBeDisabled()
  const response = await request.post('/api/v1/home/events', { data: { ...ids(runId), type: 'window.open' } })
  expect(response.ok()).toBe(true)
  await send('fan.on')
  await send('ac.off')
  await send('fan.on')
  await expect(active).toHaveText('101', { timeout: 8500 })
  await expect(svg.locator('[data-state]')).toHaveCount(4)
  await expect(svg.locator('[data-route]')).toHaveCount(3)
  await expect(svg.locator('[data-route="100-101"]')).toHaveAttribute('data-selected', 'true')
  await expect(svg.locator('[data-blocked="110"]')).toContainText('Blocked')
  await expect(svg.locator('.observed-motion')).toHaveCSS('animation-name', 'follow-route')
  const history = async () => (await request.get('/api/v1/home/runs/' + runId)).json()
  const original = await history()
  await capture(page, 'graph-latest')
  if (folder) writeFileSync(join(folder, 'graph-run.json'), JSON.stringify(original, null, 2))
  await page.getByLabel('Playback speed').selectOption('0.5')
  await button(page, 'Replay').click()
  await expect(active).toHaveText('010')
  await button(page, 'Pause').click()
  await button(page, 'Next step').click()
  await expect(active).toHaveText('110')
  await slider(page).press('ArrowRight')
  await expect(page.locator('.flow-summary')).toContainText('Denied')
  await expect(page.locator('.flow-caption')).toContainText('No state change')
  await expect(svg.locator('.observed-motion')).toHaveCount(0)
  await expect(svg.locator('[data-blocked="110"]')).toHaveAttribute('data-current', 'true')
  await capture(page, 'graph-blocked')
  await button(page, 'Previous step').click()
  await page.getByLabel('Playback speed').selectOption('2')
  await button(page, 'Play').click()
  await expect(active).toHaveText('101', { timeout: 6000 })
  await expect(button(page, 'Replay')).toBeEnabled()
  await button(page, 'Follow latest').click()
  await button(page, 'Dark mode').click()
  await capture(page, 'graph-dark')
  await button(page, 'Light mode').click()
  for (const width of [1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(svg).toBeInViewport({ ratio: 0.98 })
    await expect(button(page, 'Replay')).toBeInViewport()
    await expect.poll(() => page.locator('.flow-inspector').evaluate(el => el.scrollHeight - el.clientHeight))
      .toBeLessThanOrEqual(1)
    expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await capture(page, 'graph-mobile')
  await button(page, 'Step').click()
  await expect(page.locator('.flow-graph')).toContainText('101')
  await button(page, 'Graph').click()
  expect(await history()).toEqual(original)
  await page.getByLabel('Playback speed').selectOption('0.5')
  await button(page, 'Replay').click()
  const next = await startTracked(request)
  await expect(page.locator('.flow-meta')).toContainText(next.runId, { timeout: 8500 })
  await expect(active).toHaveText('010')
  await expect(svg.locator('[data-route]')).toHaveCount(0)
  await expect(button(page, 'Replay')).toBeDisabled()
  expect(writes).toEqual([])
})

function home(code: string) {
  return { windowOpen: code[0] === '1', acOn: code[1] === '1', fanOn: code[2] === '1', timeMs: 0 }
}

test('F7 · repeated and reverse paths keep every step and respect reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const initialState = home('010')
  const entries = ['110', '010', '110'].map((code, i) => ({
    sequence: i + 1, source: 'external-event', event: i === 1 ? 'window.close' : 'window.open',
    stateBefore: home(i === 1 ? '110' : '010'), stateAfter: home(code),
  }))
  await page.route('**/home/snapshot', r => r.fulfill({ json: { currentRunId: 'example', state: home('110') } }))
  await page.route('**/home/runs/example', r => r.fulfill({ json: { runId: 'example', initialState, entries } }))
  await openGraph(page)
  const svg = page.locator('.observed-graph')
  await expect(svg.locator('[data-state]')).toHaveCount(2)
  await expect(svg.locator('[data-route]')).toHaveCount(2)
  await expect(svg.locator('[data-route="010-110"] text')).toContainText('×2')
  await expect(svg.locator('.observed-motion')).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.flow-scroll button')).toHaveCount(3)
  await slider(page).press('Home')
  await expect(slider(page)).toHaveValue('0')
  await slider(page).press('End')
  await expect(slider(page)).toHaveValue('3')
  await capture(page, 'graph-repeated')
})

test('F7 · unknown readback never creates an active prediction or an invented path', async ({ page }) => {
  const initialState = home('010')
  await page.route('**/home/snapshot', r => r.fulfill({ json: { currentRunId: 'halt', state: initialState } }))
  await page.route('**/home/runs/halt', r => r.fulfill({ json: {
    runId: 'halt', initialState, halted: true, entries: [{
      sequence: 1, source: 'controlled-command', command: 'ac.off', stateBefore: initialState, stateAfter: null,
      predictedState: home('000'), outcome: 'allow', reason: 'Fixture', observedState: null,
      readStatus: 'unknown', execution: 'unknown',
    }],
  } }))
  await openGraph(page)
  const svg = page.locator('.observed-graph')
  await expect(svg.locator('[data-active=true], [data-route], [data-state="000"]')).toHaveCount(0)
  await expect(page.locator('.flow-caption')).toContainText('Unknown')
  await expect(page.locator('.flow-meta')).toContainText('Run halted')
})

test('F7 · new live events do not extend a replay or move the paused cursor', async ({ page }) => {
  let count = 2
  const states = ['010', '110', '010', '110']
  await page.route('**/home/snapshot', r => r.fulfill({ json: { currentRunId: 'append', state: home(states[count]) } }))
  await page.route('**/home/runs/append', r => r.fulfill({ json: {
    runId: 'append', initialState: home(states[0]),
    entries: states.slice(1, count + 1).map((code, i) => ({
      sequence: i + 1, source: 'external-event', event: i === 1 ? 'window.close' : 'window.open',
      stateBefore: home(states[i]), stateAfter: home(code),
    })),
  } }))
  await openGraph(page)
  await page.getByLabel('Playback speed').selectOption('0.5')
  await button(page, 'Replay').click()
  await expect(slider(page)).toHaveValue('0')
  count = 3
  await expect(slider(page)).toHaveAttribute('max', '3', { timeout: 7000 })
  await page.getByLabel('Playback speed').selectOption('2')
  await expect(button(page, 'Play')).toBeVisible()
  await expect(slider(page)).toHaveValue('2')
  await button(page, 'Follow latest').click()
  await expect(slider(page)).toHaveValue('3')
})
