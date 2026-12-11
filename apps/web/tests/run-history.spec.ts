import { expect, test } from '@playwright/test'

test.skip(!process.env.RUN_HISTORY_E2E, 'Requires a simulator with the reset and runs endpoints')

test('opens an actual run and refreshes its ordered events and device changes', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const reset = await request.post('/api/v1/home/reset', { data: {} })
  expect(reset.ok()).toBe(true)
  const { runId } = await reset.json()

  await page.goto('/dashboard')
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

test('shows a real unavailable Core decision and an unknown run', async ({ page, request }) => {
  const reset = await request.post('/api/v1/home/reset', { data: {} })
  expect(reset.ok()).toBe(true)
  const { runId } = await reset.json()
  const command = await request.post('/api/v1/home/commands', { data: { command: 'ac.off' } })
  expect(command.status()).toBe(500)
  const decision = await command.json()
  expect(decision.outcome).toBe('invalid')

  await page.goto('/run-history?runId=' + runId)
  const entry = page.getByRole('listitem')
  await expect(entry).toContainText('Controlled command')
  await expect(entry).toContainText('ac.off')
  await expect(entry).toContainText('Invalid')
  await expect(entry).toContainText(decision.reason)
  await expect(entry).toContainText('On → On')

  await page.goto('/run-history?runId=00000000-0000-0000-0000-000000000000')
  await expect(page.getByRole('alert')).toContainText('Run not found')
})
