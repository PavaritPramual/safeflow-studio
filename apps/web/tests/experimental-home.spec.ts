import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const path = '/dashboard?home=experimental'
const storage = 'safeflow.experimental-home.initial.v1'
const standard = 'safeflow.standard-home.board.v1'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const picker = (page: Page) => page.getByRole('group', { name: 'Choose home' })
const editor = (page: Page) => page.getByRole('dialog', { name: /Initial state/ })

async function capture(page: Page, name: string) {
  const dir = process.env.STUDIO_EVIDENCE
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
}

test('draft values and layout stay isolated from the Standard Home run and board', async ({ page, request }) => {
  const snapshot = async () => (await request.get('/api/v1/home/snapshot')).json()
  const before = process.env.RUN_HISTORY_E2E ? await snapshot() : null
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(r.url())
  })
  await page.goto('/dashboard')
  await button(page, 'Edit layout').click()
  await page.getByRole('group', { name: 'Window', exact: true }).press('ArrowRight')
  await button(page, 'Save layout').click()
  const original = await page.evaluate((key) => localStorage.getItem(key), standard)
  expect(original).toBeTruthy()
  await button(page, 'Standard Home').press('Enter')
  await expect(picker(page)).toBeVisible()
  await capture(page, 'choose-home')
  await page.keyboard.press('Escape')
  await expect(button(page, 'Standard Home')).toBeFocused()
  await button(page, 'Standard Home').click()
  await picker(page).getByRole('button', { name: /Experimental Home/ }).click()
  await expect(page).toHaveURL(new RegExp('home=experimental$'))
  await expect(button(page, 'Explain Draft initial state 010')).toBeVisible()
  await expect(button(page, 'Refresh')).toHaveCount(0)
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 40, 40)')
  await button(page, 'Initial state').click()
  await editor(page).getByRole('group', { name: 'Fan' }).getByRole('button', { name: 'On' }).click()
  await capture(page, 'draft-initial')
  await button(page, 'Save draft').click()
  await expect(button(page, 'Explain Draft initial state 011')).toBeVisible()
  await button(page, 'Edit layout').click()
  await page.getByRole('group', { name: 'Window', exact: true }).press('ArrowDown')
  await button(page, 'Save layout').click()
  await page.reload()
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 40, 60)')
  await expect(button(page, 'Explain Draft initial state 011')).toBeVisible()
  await capture(page, 'experimental-home')
  await button(page, 'Fan').click()
  await expect(page.getByRole('dialog')).toContainText('Local draft')
  await expect(page.getByRole('dialog')).not.toContainText('Last state write')
  await page.keyboard.press('Escape')
  await button(page, 'Experimental Home').click()
  await picker(page).getByRole('button', { name: /Standard Home/ }).click()
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 60, 40)')
  expect(await page.evaluate((key) => localStorage.getItem(key), standard)).toBe(original)
  await expect(button(page, 'Initial state')).toHaveCount(0)
  await page.goBack()
  await expect(button(page, 'Explain Draft initial state 011')).toBeVisible()
  await page.getByRole('link', { name: 'Experiments' }).click()
  await expect(page.locator('.topbar')).toContainText('Standard Home')
  await expect(button(page, 'Start new run')).toBeVisible()
  expect(writes).toEqual([])
  if (before) expect(await snapshot()).toEqual(before)
})

test('draft works without API, supports cancellation and never polls the simulator', async ({ page }) => {
  const calls: string[] = []
  await page.route('**/api/**', (route) => {
    calls.push(route.request().url())
    return route.abort()
  })
  await page.goto(path)
  await button(page, 'Initial state').click()
  await button(page, 'Open').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(editor(page)).toContainText('110')
  await page.keyboard.press('Escape')
  await expect(button(page, 'Explain Draft initial state 010')).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), storage)).toBeNull()
  await button(page, 'Edit layout').click()
  await page.getByRole('group', { name: 'Fan', exact: true }).press('ArrowRight')
  page.once('dialog', (dialog) => dialog.dismiss())
  await button(page, 'Experimental Home').click()
  await picker(page).getByRole('button', { name: /Standard Home/ }).click()
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Cancel').click()
  await page.reload()
  await expect(button(page, 'Explain Draft initial state 010')).toBeVisible()
  expect(calls).toEqual([])
})

test('invalid and blocked storage keep recovery explicit and preserve unsaved changes', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, '{"acOn":"false"}'), storage)
  await page.goto(path)
  await expect(page.getByRole('alert')).toContainText('Could not read the draft')
  await button(page, 'Initial state').click()
  await button(page, 'Open').click()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = write
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await button(page, 'Replace draft').click()
  await expect(editor(page).getByRole('alert')).toContainText('Could not save')
  await expect(editor(page)).toContainText('110')
  expect(await page.evaluate((key) => localStorage.getItem(key), storage)).toBe('{"acOn":"false"}')
  await button(page, 'Replace draft').click()
  await expect(button(page, 'Explain Draft initial state 110')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('draft controls fit both themes and narrow layouts have independent storage', async ({ page }) => {
  await page.goto(path)
  for (const width of [1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const theme of ['light', 'dark']) {
      for (const name of ['Fan', 'Window', 'Air conditioner']) {
        await expect(button(page, name)).toBeInViewport({ ratio: 0.99 })
      }
      await button(page, 'Experimental Home').click()
      await expect(picker(page)).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      if (width === 390 && theme === 'light') await capture(page, 'draft-mobile')
      await button(page, 'Initial state').click()
      await expect(editor(page)).toBeInViewport({ ratio: 1 })
      expect(await editor(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      if (width === 390 && theme === 'dark') await capture(page, 'draft-mobile-dark')
      await button(page, 'Cancel').click()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await button(page, theme === 'light' ? 'Dark mode' : 'Light mode').click()
    }
  }
  await button(page, 'Edit layout').click()
  await page.getByRole('group', { name: 'Window', exact: true }).press('ArrowRight')
  await button(page, 'Save layout').click()
  await page.reload()
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 60, 40)')
  await page.setViewportSize({ width: 1280, height: 844 })
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 40, 40)')
  expect(await page.evaluate(() => localStorage.getItem('safeflow.standard-home.board.narrow.v1'))).toBeNull()
})
