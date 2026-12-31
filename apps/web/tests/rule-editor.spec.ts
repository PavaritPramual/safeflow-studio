import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const standard = 'safeflow.rule-draft.v3'
const local = 'safeflow.experimental-home.rule-draft.v3'
const v2 = 'safeflow.rule-draft.v2'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const prop = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const state = (page: Page, name: string) => page.locator('.state-node').filter({ hasText: name })
const saved = (page: Page, key = standard) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), key)

async function capture(page: Page, name: string) {
  const dir = process.env.STUDIO_EVIDENCE
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
}

async function place(page: Page, name: string, x: number, y = 220) {
  await button(page, 'State').click()
  await page.locator('.react-flow__pane').click({ position: { x, y } })
  await prop(page, 'State name').fill(name)
  await prop(page, 'State name').press('Enter')
}

async function connect(page: Page, from: string, to: string, event: string) {
  await button(page, 'Transition').click()
  await state(page, from).click()
  await state(page, to).click()
  await prop(page, 'Transition label').fill(event)
}

test('editing a definition is distinct from moving its states, including across reload', async ({ page, request }) => {
  const snapshot = async () => (await request.get('/api/v1/home/snapshot')).json()
  const before = process.env.RUN_HISTORY_E2E ? await snapshot() : null
  const writes: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/') && req.method() !== 'GET') writes.push(req.url())
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/rules')
  await prop(page, 'Rule name').fill('Window–AC policy')
  await place(page, 'AC_On', 215, 280)
  await button(page, 'Set initial').click()
  await place(page, 'AC_Off', 635, 280)
  await prop(page, 'Invariant').fill('cooldown <= 30')
  await capture(page, 'rule-state')
  await connect(page, 'AC_Off', 'AC_On', 'acOn?')
  await prop(page, 'Guard').fill('!windowOpen')
  await prop(page, 'Update').fill('acOn = true')
  await connect(page, 'AC_On', 'AC_Off', 'acOff?')
  await page.getByRole('combobox', { name: 'Device' }).selectOption('ac')
  await prop(page, 'Update').fill('acOn = false')
  await prop(page, 'Reset clocks').fill('cooldown')
  await expect(page.locator('.edge-fields .reset')).toContainText('cooldown')
  await capture(page, 'rule-transition')
  const original = await saved(page)
  expect(original.definition.transitions).toHaveLength(2)
  expect(original.definition.transitions[0].guard).toBe('!windowOpen')
  expect(original.definition.states[1].invariant).toBe('cooldown <= 30')
  expect(original.definition.states[1]).not.toHaveProperty('position')
  await button(page, 'Clear selection').click()
  await capture(page, 'rule-overview')
  const box = (await state(page, 'AC_On').boundingBox())!
  await page.mouse.move(box.x + 36, box.y + 35)
  await page.mouse.down()
  await page.mouse.move(box.x + 86, box.y + 95, { steps: 15 })
  await page.mouse.up()
  await expect.poll(async () => (await saved(page)).layout).not.toEqual(original.layout)
  expect((await saved(page)).definition).toEqual(original.definition)
  await button(page, 'Undo').click()
  await expect.poll(async () => (await saved(page)).layout).toEqual(original.layout)
  await button(page, 'Redo').click()
  await page.reload()
  await expect(page.locator('.state-node[data-initial="true"]')).toHaveText('AC_On')
  await page.locator('.edge-fields .event').filter({ hasText: 'acOn?' }).click()
  await expect(prop(page, 'Guard')).toHaveValue('!windowOpen')
  await prop(page, 'Guard').fill('!windowOpen && cooldown >= 30')
  await expect.poll(async () => (await saved(page)).definition.transitions[0].guard).toContain('>= 30')
  await button(page, 'Dark mode').click()
  await capture(page, 'rule-dark')
  expect(writes).toEqual([])
  if (before) expect(await snapshot()).toEqual(before)
})

test('parallel transitions, loops, delete and undo retain independent IDs', async ({ page }) => {
  await page.goto('/rules')
  await place(page, 'On', 170)
  await button(page, 'Set initial').click()
  await place(page, 'Off', 510)
  await connect(page, 'On', 'Off', 'first')
  await connect(page, 'On', 'Off', 'second')
  await connect(page, 'Off', 'Off', 'stay')
  await expect(page.locator('.react-flow__edge')).toHaveCount(3)
  const original = (await saved(page)).definition
  expect(new Set(original.transitions.map((item: { id: string }) => item.id)).size).toBe(3)
  const paths = await page.locator('.react-flow__edge-path').evaluateAll((els) => els.map((e) => e.getAttribute('d')))
  expect(new Set(paths).size).toBe(3)
  await page.getByRole('combobox', { name: 'From' }).selectOption(original.states[0].id)
  await button(page, 'Undo').click()
  await expect.poll(async () => (await saved(page)).definition).toEqual(original)
  await state(page, 'On').click()
  await button(page, 'Delete').click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)
  await expect.poll(async () => (await saved(page)).definition.initial).toBeNull()
  await button(page, 'Undo').click()
  await expect.poll(async () => (await saved(page)).definition).toEqual(original)
})

test('experimental rules reference saved F4 instance IDs without changing either home', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => { if (req.url().includes('/api/')) requests.push(req.url()) })
  await page.goto('/dashboard?home=experimental')
  await button(page, 'Edit layout').click()
  await button(page, 'Add device').click()
  await button(page, 'Create device type').click()
  await prop(page, 'Type name').fill('Lamp')
  await button(page, 'Save type').click()
  for (const name of ['Desk lamp', 'Bedroom lamp']) {
    if (name === 'Bedroom lamp') {
      await button(page, 'Add device').click()
      await button(page, 'Lamp').click()
    }
    await prop(page, 'Device name').fill(name)
    await button(page, 'Add to board').click()
  }
  await button(page, 'Save layout').click()
  const inventory = () => page.evaluate(() => localStorage.getItem('safeflow.experimental-home.draft.v2'))
  const initial = await inventory()
  await page.getByRole('link', { name: 'Rule Editor' }).click()
  await expect(page).toHaveURL(/rules\?home=experimental/)
  await place(page, 'Off', 155)
  await button(page, 'Set initial').click()
  await place(page, 'On', 530)
  await connect(page, 'Off', 'On', 'lamp.on')
  await page.getByRole('combobox', { name: 'Device' }).selectOption('desk_lamp')
  await button(page, 'lamp.on').click()
  await connect(page, 'Off', 'On', 'lamp.on')
  await page.getByRole('combobox', { name: 'Device' }).selectOption('bedroom_lamp')
  await expect(page.locator('.edge-fields .device')).toHaveText(['@desk_lamp', '@bedroom_lamp'])
  await capture(page, 'rule-lamps')
  const draft = (await saved(page, local)).definition
  expect(draft.transitions.map((item: { deviceId: string }) => item.deviceId)).toEqual(['desk_lamp', 'bedroom_lamp'])
  expect(await inventory()).toBe(initial)
  expect(await saved(page)).toBeNull()
  expect(requests).toEqual([])
  await button(page, 'Experimental Home').click()
  await page.getByRole('group', { name: 'Choose home' }).getByRole('button', { name: /Standard Home/ }).click()
  await expect(page.locator('.state-node')).toHaveCount(0)
  await page.goBack()
  await expect(page.locator('.state-node')).toHaveCount(2)
  expect((await saved(page, local)).definition).toEqual(draft)
})

test('legacy draft migrates without overwriting the original and malformed v3 stays intact', async ({ page }) => {
  await page.goto('/dashboard')
  const legacy = JSON.stringify({
    nodes: [{ id: 's', type: 'state', position: { x: 200, y: 180 }, data: { name: 'Legacy' } }],
    edges: [{ id: 't', source: 's', target: 's', label: 'tick?' }], initial: 's',
  })
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [v2, legacy])
  await page.goto('/rules')
  await expect(page.locator('.edge-fields')).toContainText('tick?')
  expect((await saved(page)).definition.transitions[0]).toMatchObject({ id: 't', event: 'tick?' })
  expect(await page.evaluate((key) => localStorage.getItem(key), v2)).toBe(legacy)
  await page.evaluate((key) => localStorage.setItem(key, '{bad'), standard)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Storage is unchanged')
  expect(await page.evaluate((key) => localStorage.getItem(key), standard)).toBe('{bad')
})

test('failed save keeps undo available, retries and detects stale writes', async ({ page }) => {
  await page.goto('/rules')
  await expect(prop(page, 'Rule name')).toBeVisible()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = write
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await prop(page, 'Rule name').fill('Unsaved rule')
  await expect(page.getByRole('alert')).toContainText('Draft could not be saved')
  await expect(button(page, 'Undo')).toBeEnabled()
  await button(page, 'Retry').click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await saved(page)).definition.name).toBe('Unsaved rule')
  await page.evaluate((key) => localStorage.setItem(key, 'changed'), standard)
  await prop(page, 'Rule name').fill('Stale')
  await expect(page.getByRole('alert')).toContainText('another tab')
  expect(await page.evaluate((key) => localStorage.getItem(key), standard)).toBe('changed')
})

test('keyboard placement and draft checks work with no mouse', async ({ page }) => {
  await page.goto('/rules')
  for (const name of ['Open', 'Closed']) {
    await button(page, 'State').press('Enter')
    await page.keyboard.press('Enter')
    await prop(page, 'State name').fill(name)
    await prop(page, 'State name').press('Enter')
  }
  await button(page, 'Clear selection').press('Enter')
  await expect(page.getByText('Choose an initial state.')).toBeVisible()
  const layout = (await saved(page)).layout
  expect(layout[0].x).not.toEqual(layout[1].x)
  await page.getByRole('button', { name: '1. Open' }).press('Enter')
  await button(page, 'Set initial').press('Enter')
  await button(page, 'Transition').press('Enter')
  await page.getByRole('button', { name: /1\. Open/ }).press('Enter')
  await page.getByRole('button', { name: '2. Closed' }).press('Enter')
  await button(page, 'Clear selection').press('Enter')
  await expect(page.getByText('Add an event to each transition.')).toBeVisible()
})

test('FE05–06 · duplicate checks survive reload and device suggestions never replace custom events', async ({ page }) => {
  await page.goto('/rules')
  await place(page, 'A', 160)
  await button(page, 'Set initial').click()
  await place(page, 'B', 510)
  const device = page.getByRole('combobox', { name: 'Device' })
  await connect(page, 'A', 'B', 'fan.on')
  await device.selectOption('fan')
  await page.reload()
  await connect(page, 'A', 'B', 'fan.on')
  await device.selectOption('ac')
  await expect(page.getByRole('alert')).toContainText('not listed for Air conditioner')
  await prop(page, 'Transition label').fill('custom?')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await device.selectOption('fan')
  await button(page, 'fan.on').click()
  await button(page, 'Clear selection').click()
  const notes = page.locator('.draft-notes')
  await expect(notes).toContainText('Review transitions')
  const before = await notes.innerText()
  await page.reload()
  await expect(notes).toHaveText(before, { useInnerText: true })
})

test('FE07 · fit view includes each loop label on a phone', async ({ page }) => {
  await page.goto('/rules')
  await place(page, 'Idle', 220)
  for (const label of ['one', 'two', 'three']) await connect(page, 'Idle', 'Idle', label)
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Fit view').click()
  await expect(page.locator('.edge-fields')).toHaveCount(3)
  for (const field of await page.locator('.edge-fields').all())
    await expect(field).toBeInViewport({ ratio: 0.99 })
  await capture(page, 'fit-loops')
})

test('properties and canvas remain accessible at small widths', async ({ page }) => {
  await page.goto('/rules')
  await place(page, 'Idle', 165)
  await place(page, 'Running', 510)
  await connect(page, 'Idle', 'Running', 'start?')
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const name of ['Idle', 'Running']) await expect(state(page, name)).toBeInViewport({ ratio: 0.98 })
    await button(page, 'Fit view').click()
    const panel = page.getByRole('complementary', { name: 'Properties' })
    await expect(panel).toBeInViewport()
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 390) {
      await panel.evaluate((el) => el.scrollTop = 0)
      await capture(page, 'rule-mobile')
    }
    await prop(page, 'Update').fill('ready = true')
  }
})
