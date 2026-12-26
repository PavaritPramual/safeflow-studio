import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

async function capture(page: Page, name: string) {
  const dir = process.env.STUDIO_EVIDENCE
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('drag preview tracks the original tile and peer alignment at different zoom levels', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(r.url())
  })
  await page.goto('/dashboard')
  await button(page, 'Edit layout').click()
  const fan = page.getByRole('group', { name: 'Fan', exact: true })
  const windowTile = page.getByRole('group', { name: 'Window', exact: true })
  for (const zoom of ['Reset zoom', 'Zoom out']) {
    await button(page, zoom).click()
    await expect(button(page, 'Reset zoom')).toHaveText(zoom === 'Reset zoom' ? '100%' : '83%')
    const before = (await fan.boundingBox())!
    const target = (await windowTile.boundingBox())!
    await page.mouse.move(before.x + 20, before.y + 30)
    await page.mouse.down()
    await page.mouse.move(before.x + 16, before.y + 30)
    await page.mouse.move(target.x + 20, before.y + 30, { steps: 12 })
    const line = page.locator('.guide-x')
    const ghost = page.locator('.tile-origin')
    await expect(ghost).toBeAttached()
    await expect.poll(() => fan.evaluate((n) => n.style.transform)).toBe('translate(40px, 240px)')
    await expect(line).toBeAttached()
    const rect = (await ghost.boundingBox())!
    expect(Math.abs(rect.x - before.x)).toBeLessThan(1)
    expect(Math.abs(rect.y - before.y)).toBeLessThan(1)
    expect(Math.abs((await line.boundingBox())!.x - target.x - target.width / 2)).toBeLessThan(1)
    await expect(page.locator('.guide-y')).toHaveCount(0)
    if (zoom === 'Reset zoom') await capture(page, 'edit-drag')
    await page.mouse.up()
    await expect(ghost).toHaveCount(0)
    await expect(line).toHaveCount(0)
    await button(page, 'Undo').click()
    await expect(button(page, 'Undo')).toBeDisabled()
  }
  await button(page, 'Zoom in').click()
  await expect(button(page, 'Reset zoom')).toHaveText('100%')
  await button(page, 'Fit view').click()
  await button(page, 'Save layout').click()
  expect(writes).toEqual([])
})

test('keyboard nudge, redo, reset and cancel preserve the saved board', async ({ page }) => {
  await page.goto('/dashboard')
  await button(page, 'Edit layout').click()
  const fan = page.getByRole('group', { name: 'Fan', exact: true })
  const position = () => fan.evaluate((n) => n.style.transform)
  const original = await position()
  await fan.press('ArrowRight')
  await expect.poll(position).toBe('translate(260px, 240px)')
  await page.keyboard.press('Control+z')
  await expect.poll(position).toBe(original)
  await page.keyboard.press('Control+Shift+z')
  await expect.poll(position).toBe('translate(260px, 240px)')
  await page.getByLabel('Snap to grid').uncheck()
  await fan.press('ArrowDown')
  await expect.poll(position).toBe('translate(260px, 241px)')
  const options = button(page, 'Arrange Fan')
  await options.press('Enter')
  await button(page, 'Move left').click()
  await expect.poll(position).toBe('translate(259px, 241px)')
  await button(page, 'Reset position').click()
  await expect.poll(position).toBe(original)
  await page.keyboard.press('Escape')
  await expect(options).toBeFocused()
  await button(page, 'Undo').click()
  await button(page, 'Cancel').click()
  await expect(button(page, 'Fan')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('safeflow.standard-home.board.v1'))).toBeNull()
})

test('mobile edit fits, failed save retains draft and narrow layout is isolated', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/dashboard')
  await button(page, 'Edit layout').click()
  await expect(button(page, 'Arrange Air conditioner')).toBeInViewport()
  await capture(page, 'edit-mobile')
  const main = page.getByRole('main')
  expect(await main.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await button(page, 'Arrange Window').click()
  await button(page, 'Move right').click()
  await button(page, 'Close').click()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = write
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await button(page, 'Save layout').click()
  await expect(page.getByRole('alert')).toContainText('Could not save')
  await expect(button(page, 'Undo')).toBeEnabled()
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Save layout').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 40, 40)')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 60, 40)')
  await page.reload()
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 60, 40)')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.reload()
  await expect(button(page, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 40, 40)')
})
