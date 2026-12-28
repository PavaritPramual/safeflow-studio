import { expect, test } from '@playwright/test'
import { startTracked, ids } from './tracked.ts'

test('dashboard reads the current simulator state without sending any mutations', async ({ page, request }) => {
  const run = process.env.RUN_HISTORY_E2E ? await startTracked(request) : null
  const event = (type: string) => ({ data: { type, ...(run && ids(run.runId)) } })
  const setClosed = await request.post('/api/v1/home/events', event('window.close'))
  expect(setClosed.ok()).toBe(true)

  const mutations: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/api/v1/home/')) mutations.push(req.url())
  })
  await page.goto('/')
  await expect(page).toHaveURL(/\/dashboard$/)
  const windowCard = page.getByRole('article', { name: 'Window' })
  await expect(windowCard.getByText('Closed', { exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Air conditioner' }).getByText('On', { exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Fan' }).getByText('Off', { exact: true })).toBeVisible()

  await expect(windowCard.getByRole('button')).toHaveCount(0)
  const opened = await request.post('/api/v1/home/events', event('window.open'))
  expect(opened.ok()).toBe(true)
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(windowCard.getByText('Open', { exact: true })).toBeVisible()
  expect(mutations).toEqual([])
})

test('dashboard shows API failure and recovers with Retry at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/v1/home/state', (route) => route.abort(), { times: 1 })
  await page.goto('/dashboard')
  await expect(page.getByRole('alert')).toContainText('Could not read the simulator')
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('status')).toContainText('Simulator connected')
  await expect(page.getByRole('article')).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  if (page.viewportSize()!.width <= 760) await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await page.getByRole('link', { name: 'Rule Editor' }).click()
  await expect(page.locator('.react-flow__pane')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('API badge checks the simulator again when offline, recovers and rejects invalid success responses', async ({ page }) => {
  const badge = page.locator('.desktop .connection')
  await page.goto('/dashboard')
  await expect(badge).toHaveText('API connected')
  await expect(badge).toHaveAttribute('title', /Last valid home state/)
  try {
    await page.context().setOffline(true)
    await expect(badge).toHaveText('API offline', { timeout: 12000 })
    await expect(page.getByRole('alert')).toContainText('Showing the last known state')
  } finally {
    await page.context().setOffline(false)
  }
  await expect(badge).toHaveText('API connected', { timeout: 8000 })
  await page.route('**/api/v1/home/state', route => route.fulfill({ json: { ok: true } }))
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(badge).toHaveText('API offline')
})

test('rule draft keeps the initial state and transition after navigating and reloading', async ({ page }) => {
  await page.goto('/dashboard')
  if (page.viewportSize()!.width <= 760) await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await page.getByRole('link', { name: 'Rule Editor' }).click()
  const pane = page.locator('.react-flow__pane')
  const names = ['Idle', 'Running']
  for (const [index, name] of names.entries()) {
    await page.getByRole('button', { name: 'State', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Click the canvas')
    await pane.click({ position: { x: 160 + index * 270, y: 160 } })
    const editor = page.getByRole('textbox', { name: 'State name' })
    await editor.fill(name)
    await editor.press('Enter')
    if (index === 0) await page.getByRole('button', { name: 'Set initial' }).click()
  }

  await page.getByRole('button', { name: 'Transition', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Choose the source state')
  await page.getByText('Idle', { exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Choose the target state')
  await page.getByText('Running', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Transition label' }).fill('start?')
  await page.getByRole('button',{name:'Undo'}).click()
  await expect(page.getByText('start?',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Redo'}).click()
  await expect(page.getByText('start?',{exact:true})).toBeVisible()
  if(process.env.STUDIO_EVIDENCE) await page.screenshot({path:process.env.STUDIO_EVIDENCE+'/rules.png'})

  if (page.viewportSize()!.width <= 760) await page.getByRole('button', { name: 'Toggle navigation' }).click()
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.goBack()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Rule Editor' })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.state-node[data-initial="true"]')).toHaveText('Idle')
  await expect(page.getByText('Running', { exact: true })).toBeVisible()
  await expect(page.getByText('start?', { exact: true })).toBeVisible()
})
