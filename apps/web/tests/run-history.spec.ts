import { expect, test } from '@playwright/test'

test.skip(!process.env.RUN_HISTORY_E2E, 'Requires a simulator with the reset and runs endpoints')

test('opens an actual run and refreshes its ordered events and device changes', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const reset = await request.post('/api/v1/home/reset', { data: {} })
  expect(reset.ok()).toBe(true)
  const { runId } = await reset.json()

  await page.goto('/dashboard')
  if (page.viewportSize()!.width <= 760) await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await page.getByRole('link', { name: 'Run History' }).click()
  await page.getByRole('textbox', { name: 'Run ID' }).fill(runId)
  await page.getByRole('button', { name: 'View run' }).click()
  await expect(page).toHaveURL(new RegExp('runId=' + runId))
  await expect(page.getByText('No events recorded in this run.')).toBeVisible()

  const opened = await request.post('/api/v1/home/events', { data: { type: 'window.open' } })
  const closed = await request.post('/api/v1/home/events', { data: { type: 'window.close' } })
  expect(opened.ok()).toBe(true)
  expect(closed.ok()).toBe(true)
  const state = await opened.json()
  await page.getByRole('button', { name: 'Refresh history' }).click()

  const entries = page.getByRole('listitem')
  await expect(entries).toHaveCount(2)
  await expect(entries.nth(0)).toContainText('window.open')
  await expect(entries.nth(0)).toContainText(state.timeMs.toLocaleString('en-US') + ' ms')
  await expect(entries.nth(0)).toContainText('Closed → Open')
  await expect(entries.nth(1)).toContainText('window.close')
  await expect(entries.nth(1)).toContainText('Open → Closed')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  const next = await request.post('/api/v1/home/reset', { data: {} })
  expect(next.ok()).toBe(true)
  await page.reload()
  await expect(entries).toHaveCount(2)
})

test('shows a real Core decision and an unknown run', async ({ page, request }) => {
  const reset = await request.post('/api/v1/home/reset', { data: {} })
  expect(reset.ok()).toBe(true)
  const { runId } = await reset.json()
  const command = await request.post('/api/v1/home/commands', { data: { command: 'ac.off' } })
  expect(command.status()).toBe(200)
  const decision = await command.json()
  expect(decision.outcome).toBe('allow')

  await page.goto('/run-history?runId=' + runId)
  const entry = page.getByRole('listitem')
  await expect(entry).toContainText('Controlled command')
  await expect(entry).toContainText('ac.off')
  await expect(entry).toContainText('Allowed')
  await expect(entry).toContainText(decision.reason)
  await expect(entry).toContainText('On → Off')

  await page.goto('/run-history?runId=00000000-0000-0000-0000-000000000000')
  await expect(page.getByRole('alert')).toContainText('Run not found')
})

test('Experiments starts runs explicitly and records window events in the correct run', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const mutations: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/api/v1/home/')) mutations.push(req.url())
  })
  await page.goto('/dashboard')
  if (page.viewportSize()!.width <= 760) await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await page.getByRole('link', { name: 'Experiments' }).click()
  await page.reload()
  const start = page.getByRole('button', { name: 'Start new run' })
  await expect(start).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open window' })).toHaveCount(0)
  expect(mutations).toEqual([])

  const history = page.getByRole('link', { name: 'View history' })
  async function startRun() {
    const response = page.waitForResponse((res) => res.url().endsWith('/home/reset') && res.request().method() === 'POST')
    await start.click()
    const { runId, state } = await (await response).json()
    expect(state).toEqual({ windowOpen: false, acOn: true, fanOn: false, timeMs: 0 })
    await expect(history).toHaveAttribute('href', '/run-history?runId=' + runId)
    return runId
  }

  const runA = await startRun()
  await page.getByRole('button', { name: 'Open window' }).click()
  await expect(page.getByRole('button', { name: 'Close window' })).toBeEnabled()
  await page.getByRole('button', { name: 'Close window' }).click()
  await expect(page.getByRole('button', { name: 'Open window' })).toBeEnabled()

  const { entries } = await (await request.get('/api/v1/home/runs/' + runA)).json()
  expect(entries).toHaveLength(2)
  expect(entries[0].requestId).toEqual(expect.any(String))
  expect(entries[1].requestId).toEqual(expect.any(String))
  expect(entries[1].requestId).not.toBe(entries[0].requestId)

  const runB = await startRun()
  expect(runB).not.toBe(runA)
  await page.getByRole('button', { name: 'Open window' }).click()
  await expect(page.getByRole('button', { name: 'Close window' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await history.click()
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('listitem')).toContainText('Closed → Open')

  if (page.viewportSize()!.width <= 760) await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('article', { name: 'Window' })).toContainText('Open')
  await page.goto('/run-history?runId=' + runA)
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('listitem').nth(1)).toContainText('Open → Closed')
  expect(await (await request.get('/api/v1/home/state')).json()).toMatchObject({ windowOpen: true })
  expect(mutations.map((url) => url.split('/').at(-1))).toEqual(['reset', 'events', 'events', 'reset', 'events'])
})

test('Experiments cannot write to a run started by another client', async ({ page, request }) => {
  await page.goto('/experiments')
  await page.getByRole('button', { name: 'Start new run' }).click()
  const link = page.getByRole('link', { name: 'View history' })
  await expect(link).toBeVisible()
  const previousLink = await link.getAttribute('href')
  const reset = await request.post('/api/v1/home/reset', { data: {} })
  expect(reset.ok()).toBe(true)

  const next = await reset.json()
  const reply = page.waitForResponse((res) => res.url().endsWith('/home/events'))
  await page.getByRole('button', { name: 'Open window' }).click()
  expect((await reply).status()).toBe(409)
  await expect(page.getByRole('alert')).toContainText('This run no longer accepts events')
  expect(await (await request.get('/api/v1/home/state')).json()).toEqual(next.state)
  expect((await (await request.get('/api/v1/home/runs/' + next.runId)).json()).entries).toEqual([])
  await expect(page.getByRole('button', { name: 'Open window' })).toBeDisabled()
  await expect(link).toHaveAttribute('href', previousLink!)
  await link.click()
  await expect(page.getByText('No events recorded in this run.')).toBeVisible()
})

test('Experiments reports a failed reset and can try again', async ({ page }) => {
  await page.route('**/api/v1/home/reset', (route) => route.abort(), { times: 1 })
  await page.goto('/experiments')
  const start = page.getByRole('button', { name: 'Start new run' })
  await start.click()
  await expect(page.getByRole('alert')).toContainText('Could not confirm a new run')
  await expect(page.getByRole('link', { name: 'View history' })).toHaveCount(0)
  await start.click()
  await expect(page.getByRole('button', { name: 'Open window' })).toBeEnabled()
})

test('Experiments requires IDs and accepts a retry only once', async ({ page, request }) => {
  await page.goto('/experiments')
  await page.getByRole('button', { name: 'Start new run' }).click()
  const open = page.getByRole('button', { name: 'Open window' })
  await expect(open).toBeEnabled()
  const unguarded = await request.post('/api/v1/home/events', { data: { type: 'window.open' } })
  expect(unguarded.status()).toBe(400)

  const event = page.waitForResponse((res) => res.url().endsWith('/home/events'))
  await open.click()
  const response = await event
  await expect(page.getByRole('button', { name: 'Close window' })).toBeEnabled()
  const payload = response.request().postDataJSON()
  const retry = await request.post('/api/v1/home/events', { data: payload })
  expect(retry.ok()).toBe(true)
  expect(await retry.json()).toEqual(await response.json())
  const history = await request.get('/api/v1/home/runs/' + payload.expectedRunId)
  expect((await history.json()).entries).toEqual([
    expect.objectContaining({ requestId: payload.requestId, sequence: 1, event: 'window.open' }),
  ])
})
