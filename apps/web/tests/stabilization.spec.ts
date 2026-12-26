import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const experimental = '/dashboard?home=experimental'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const tile = (page: Page, name: string) => page.getByRole('group', { name, exact: true })
const position = (page: Page, name: string) => tile(page, name).evaluate((el) => el.style.transform)

async function add(page: Page, name: string) {
  await button(page, 'Add device').click()
  await page.getByLabel('Device name').fill(name)
  await button(page, 'Add to board').click()
  await expect(tile(page, name)).toBeVisible()
}

test('FE01 · Back, Forward and reload protect pending devices and layout edits', async ({ page }) => {
  await page.goto(experimental)
  await page.getByRole('link', { name: 'Rule Editor' }).click()
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await button(page, 'Edit layout').click()
  await add(page, 'East window')
  const dialogs: string[] = []
  page.on('dialog', async (d) => { dialogs.push(d.type()); await d.dismiss() })
  await page.evaluate(() => history.back())
  await expect.poll(() => dialogs.length).toBe(1)
  await expect(page).toHaveURL(/dashboard\?home=experimental$/)
  await expect(tile(page, 'East window')).toBeVisible()
  await page.evaluate(() => location.reload())
  await expect.poll(() => dialogs).toEqual(['confirm', 'beforeunload'])
  await button(page, 'Save layout').click()
  await page.goBack()
  await page.goBack()
  await button(page, 'Edit layout').click()
  await tile(page, 'Fan').press('ArrowDown')
  await page.evaluate(() => history.forward())
  await expect.poll(() => dialogs.length).toBe(3)
  await expect(page).toHaveURL(/dashboard\?home=experimental$/)
  await expect(button(page, 'Undo')).toBeEnabled()
  page.removeAllListeners('dialog')
  page.once('dialog', d => d.accept())
  await page.goForward()
  await expect(page).toHaveURL(/rules\?home=experimental$/)
})

test('FE02 · failed autosave protects the live draft and allows a backup and retry', async ({ page }) => {
  await page.goto('/rules')
  const name = page.getByLabel('Rule name')
  await expect(name).toBeVisible()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = write
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await name.fill('My unsaved rule')
  await expect(page.getByRole('alert')).toContainText('could not be saved')
  page.once('dialog', d => d.dismiss())
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(name).toHaveValue('My unsaved rule')
  const pending = page.waitForEvent('download')
  await button(page, 'Export draft').click()
  const backup = JSON.parse(readFileSync(await (await pending).path(), 'utf8'))
  expect(backup.definition.name).toBe('My unsaved rule')
  await button(page, 'Retry').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.goBack()
  await expect(name).toHaveValue('My unsaved rule')
})

test('FE03 · overlapping tiles cannot be saved and reset respects later additions', async ({ page }) => {
  await page.goto(experimental)
  await button(page, 'Edit layout').click()
  await add(page, 'East window')
  for (let i = 0; i < 7; i++) await tile(page, 'East window').press('ArrowDown')
  await add(page, 'West window')
  await button(page, 'Arrange East window').click()
  await button(page, 'Reset position').click()
  await page.keyboard.press('Escape')
  expect(await position(page, 'East window')).not.toBe(await position(page, 'West window'))
  for (let i = 0; i < 20; i++) await tile(page, 'Window').press('ArrowRight')
  await expect(page.getByRole('alert')).toContainText('Window, Air conditioner')
  await expect(button(page, 'Save layout')).toBeDisabled()
  // The frontmost tile covers the other one's menu. Its keyboard control must still work.
  await button(page, 'Arrange Window').press('Enter')
  await button(page, 'Reset position').click()
  await page.keyboard.press('Escape')
  await button(page, 'Save layout').click()
  await page.reload()
  await expect(page.locator('.tile')).toHaveCount(5)
})

test('FE04 · an older tab cannot overwrite the newer standard layout', async ({ page, context }) => {
  const other = await context.newPage()
  for (const p of [page, other]) {
    await p.goto('/dashboard')
    await button(p, 'Edit layout').click()
  }
  await tile(page, 'Window').press('ArrowRight')
  await button(page, 'Save layout').click()
  await tile(other, 'Fan').press('ArrowDown')
  await button(other, 'Save layout').click()
  await expect(other.getByRole('alert')).toContainText('another tab')
  await button(other, 'Cancel').click()
  await expect(button(other, 'Window')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 60, 40)')
})

test('FE08 · impossible auto-suggestions give a length error and allow manual commands', async ({ page }) => {
  await page.goto(experimental)
  await button(page, 'Edit layout').click()
  await button(page, 'Add device').click()
  await button(page, 'Create device type').click()
  await page.getByLabel('Type name').fill('W'.repeat(40))
  await page.getByLabel('State 1', { exact: true }).fill('Closed'.repeat(4))
  const field = page.getByLabel('Command 2')
  await expect(field).toHaveAttribute('placeholder', 'Enter command')
  await button(page, 'Save type').click()
  await expect(page.getByRole('alert')).toContainText('64 characters')
  await field.fill('door.close')
  await button(page, 'Save type').click()
  await expect(page.getByRole('dialog')).toContainText('door.close')
})

test('FE09–11 · run search includes transition IDs, lookup resets and status has a keyboard cue', async ({ page }) => {
  const initialState = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 }
  await page.route('**/home/runs/old', route => route.fulfill({ json: {
    runId: 'old', initialState, entries: [{
      sequence: 1, source: 'controlled-command', command: 'fan.on', stateBefore: initialState,
      stateAfter: initialState, outcome: 'deny', reason: 'Blocked', evaluatedTransitionId: 'switch-fan-on',
    }],
  } }))
  await page.goto('/run-history?runId=old')
  await page.getByRole('searchbox').fill('SWITCH-FAN-ON')
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(page.locator('.record .result svg')).toBeVisible()
  await page.getByRole('link', { name: 'Run History' }).click()
  await expect(page.getByLabel('Run ID')).toHaveValue('')
  await page.goBack()
  await expect(page.getByLabel('Run ID')).toHaveValue('old')
  await button(page, 'Toggle navigation').click()
  await page.locator('.desktop .connection').focus()
  await expect(page.locator('.desktop .connection span')).toHaveText('API connected')
  await expect(page.locator('.desktop .connection span')).toBeVisible()
})
