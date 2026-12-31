import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const key = 'safeflow.rule-draft.v3'
const workspace = 'safeflow.rule-workspace.v1'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const saved = (page: Page) => page.evaluate(([w, k]) => JSON.parse(localStorage.getItem(w) ?? localStorage.getItem(k)!), [workspace, key])
const drafts = (page: Page) => button(page, 'Drafts').click()
const name = (page: Page) => page.getByLabel('Rule name', { exact: true })
const example = {
  definition: {
    name: 'Window & AC', initial: 'off',
    states: [{ id: 'on', name: 'Cooling', invariant: 't ≤ 30' }, { id: 'off', name: 'Idle', invariant: '' }],
    transitions: [
      { id: 'a', source: 'off', target: 'on', deviceId: 'ac', event: 'ac.on', guard: '!windowOpen', update: 'acOn = true', reset: 't' },
      { id: 'b', source: 'on', target: 'off', deviceId: 'ac', event: 'ac.off', guard: '', update: 'acOn = false', reset: '' },
      { id: 'c', source: 'off', target: 'off', deviceId: '', event: 'wait?', guard: '', update: '', reset: '' },
    ],
  },
  layout: [{ id: 'off', x: 10, y: 90 }, { id: 'on', x: 480, y: 110 }],
}

async function openExample(page: Page) {
  await page.goto('/rules')
  await expect(name(page)).toBeVisible()
  await page.evaluate(([k, value]) => localStorage.setItem(k, value), [key, JSON.stringify(example)])
  await page.reload()
  await expect(name(page)).toHaveValue(example.definition.name)
}
async function upload(page: Page, value: unknown) {
  await page.getByLabel('Draft file').setInputFiles({
    name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
  })
}
async function capture(page: Page, file: string) {
  const dir = process.env.STUDIO_EVIDENCE
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, file + '.png'), animations: 'disabled' })
}

test('F8 · independent drafts, rename, switch and delete keep each home isolated', async ({ page }) => {
  const writes: string[] = []
  page.on('request', req => { if (req.url().includes('/api/') && req.method() !== 'GET') writes.push(req.url()) })
  await openExample(page)
  await drafts(page)
  await button(page, 'Duplicate').click()
  await expect(name(page)).toHaveValue('Window & AC copy')
  await expect(button(page, 'Undo')).toBeDisabled()
  await drafts(page)
  await button(page, 'Rename').click()
  await page.getByLabel('Draft name').fill('Cooling trial')
  await button(page, 'Save name').click()
  await expect(name(page)).toHaveValue('Cooling trial')
  await drafts(page)
  await button(page, 'New draft').click()
  await expect(page.locator('.state-node')).toHaveCount(0)
  await drafts(page)
  await page.getByRole('button', { name: /Cooling trial/ }).click()
  await page.reload()
  await expect(name(page)).toHaveValue('Cooling trial')
  await expect(page.locator('.state-node')).toHaveCount(2)
  await drafts(page)
  await button(page, 'Delete draft').click()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Confirm delete')).toHaveCount(0)
  await button(page, 'Delete draft').click()
  await button(page, 'Confirm delete').click()
  await drafts(page)
  await expect(page.getByRole('button', { name: /Cooling trial/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Window & AC/ }).click()
  expect((await saved(page)).definition).toEqual(example.definition)
  const before = await saved(page)
  await page.goto('/rules?home=experimental')
  await expect(name(page)).toHaveValue('Untitled rule')
  await drafts(page)
  await expect(page.getByRole('button', { name: /Window & AC/ })).toHaveCount(0)
  await button(page, 'Duplicate').click()
  await expect(name(page)).toHaveValue('Untitled rule copy')
  expect(await saved(page)).toEqual(before)
  expect(writes).toEqual([])
})

test('S2 · theme and diagram positions stay outside the exported draft definition', async ({ page }) => {
  await openExample(page)
  async function exportDraft() {
    await drafts(page)
    const download = page.waitForEvent('download')
    await button(page, 'Export JSON').click()
    const draft = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
    await page.keyboard.press('Escape')
    return draft
  }
  const light = await exportDraft()
  expect(light.definition).toEqual(example.definition)
  await button(page, 'Dark mode').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(await exportDraft()).toEqual(light)
  await button(page, 'Auto layout').click()
  const arranged = await exportDraft()
  expect(arranged.layout).not.toEqual(light.layout)
  expect(arranged.definition).toEqual(light.definition)
})

test('F8 · JSON round trip exports one draft and rejects malformed or bundled imports', async ({ page }) => {
  await openExample(page)
  await drafts(page)
  await button(page, 'Save version').click()
  const download = page.waitForEvent('download')
  await button(page, 'Export JSON').click()
  const backup = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  expect(Object.keys(backup)).toEqual(['definition', 'layout'])
  expect(backup.definition).toEqual(example.definition)
  const before = await saved(page)
  for (const invalid of [before, { ...backup, layout: [] }, { ...backup, definition: { ...backup.definition, initial: 'missing' } }]) {
    await upload(page, invalid)
    await expect(page.getByRole('alert')).toContainText('Invalid draft')
    expect(await saved(page)).toEqual(before)
  }
  await upload(page, backup)
  await expect(name(page)).toHaveValue('Window & AC 2')
  expect((await saved(page)).workspace.versions).toEqual([])
  expect((await saved(page)).workspace.others[0].versions).toHaveLength(1)
  await page.reload()
  expect((await saved(page)).definition.transitions).toEqual(example.definition.transitions)
})

test('F8 · restore saved version, undo and guard the last ten snapshots', async ({ page }) => {
  await openExample(page)
  for (let i = 1; i <= 11; i++) {
    await name(page).fill('Revision ' + i)
    await drafts(page)
    await button(page, 'Save version').click()
    await expect(button(page, 'Save version')).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(button(page, 'Drafts')).toBeFocused()
  }
  await page.reload()
  await drafts(page)
  const versions = page.locator('.revision')
  await expect(versions).toHaveCount(10)
  await expect(versions.last()).toContainText('Revision 2')
  await versions.last().getByRole('button', { name: 'Restore' }).click()
  await expect(name(page)).toHaveValue('Revision 2')
  await button(page, 'Undo').click()
  await expect(name(page)).toHaveValue('Revision 11')
})

test('F8 · storage failure, competing tab and corrupt history never overwrite drafts', async ({ page }) => {
  await openExample(page)
  const before = await saved(page)
  await drafts(page)
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = write
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await button(page, 'New draft').click()
  await expect(page.getByRole('alert')).toContainText('could not be saved')
  expect(await saved(page)).toEqual(before)
  const external = { ...before, workspace: { format: 1, versions: [], others: [{ draft: before, versions: [{}] }] } }
  await page.evaluate(([k, value]) => localStorage.setItem(k, value), [workspace, JSON.stringify(external)])
  await button(page, 'Duplicate').click()
  await expect(page.getByRole('alert')).toContainText('another tab')
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Storage is unchanged')
  await expect(button(page, 'Drafts')).toBeDisabled()
  expect(await saved(page)).toEqual(external)
})

test('F8 · a v3 tab cannot erase the workspace and an older editor cannot silently fork it', async ({ page }) => {
  await openExample(page)
  const previous = await saved(page)
  const other = await page.context().newPage()
  await other.goto('/rules')
  await expect(name(other)).toHaveValue('Window & AC')
  await drafts(page)
  await button(page, 'Duplicate').click()
  await expect(button(page, 'Drafts')).toBeFocused()
  expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), key)).toEqual(previous)
  await name(other).fill('Stale tab')
  await expect(other.getByRole('alert')).toContainText('another tab')
  await other.evaluate(k => localStorage.setItem(k, '{bad'), key)
  await other.close()
  await page.reload()
  await expect(name(page)).toHaveValue('Window & AC copy')
  await drafts(page)
  await expect(page.getByRole('button', { name: /Window & AC States/ })).toBeEnabled()
})

test('F8 · keyboard copy after a state click, disconnected layout and deleting the last draft', async ({ page }) => {
  await openExample(page)
  await page.locator('.state-node').filter({ hasText: 'Cooling' }).click()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect(page.locator('.state-node')).toHaveCount(3)
  await button(page, 'Auto layout').click()
  const { layout, definition } = await saved(page)
  expect(layout[2].y).toBeGreaterThan(layout[0].y)
  expect(definition.transitions).toEqual(example.definition.transitions)
  await drafts(page)
  await button(page, 'Save version').click()
  await button(page, 'Delete draft').click()
  await button(page, 'Confirm delete').click()
  await page.reload()
  await expect(name(page)).toHaveValue('Untitled rule')
  await expect(page.locator('.state-node')).toHaveCount(0)
  expect((await saved(page)).workspace).toEqual({ format: 1, versions: [], others: [] })
})

test('F8 · clipboard remaps selected states, internal edges and loops without altering the original', async ({ page }) => {
  await openExample(page)
  await page.locator('.state-node').filter({ hasText: 'Idle' }).click()
  await page.locator('.state-node').filter({ hasText: 'Cooling' }).click({ modifiers: ['Control'] })
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2)
  await button(page, 'Copy selection').click()
  await button(page, 'Paste').click()
  await expect(page.locator('.state-node')).toHaveCount(4)
  const { states, transitions, initial } = (await saved(page)).definition
  expect(initial).toBe('off')
  expect(states[2]).toMatchObject({ name: 'Cooling copy', invariant: 't ≤ 30' })
  expect(new Set(transitions.map((t: { id: string }) => t.id)).size).toBe(6)
  expect(transitions[3]).toMatchObject({ source: states[3].id, target: states[2].id, reset: 't', deviceId: 'ac' })
  expect(transitions[5]).toMatchObject({ source: states[3].id, target: states[3].id })
  await button(page, 'Undo').click()
  await expect.poll(async () => (await saved(page)).definition).toEqual(example.definition)
  await page.locator('.diagram-index button').filter({ hasText: 'ac.on' }).click()
  const canvas = page.getByLabel('Automata canvas')
  await canvas.press('Control+c')
  await canvas.press('Control+v')
  await expect(page.locator('.react-flow__edge')).toHaveCount(4)
  await page.getByLabel('Transition label').fill('trial?')
  await page.getByLabel('Transition label').press('Control+v')
  await expect(page.locator('.react-flow__edge')).toHaveCount(4)
  expect((await saved(page)).definition.transitions[0]).toEqual(example.definition.transitions[0])
  await drafts(page)
  await button(page, 'Duplicate').click()
  await expect(button(page, 'Paste')).toBeDisabled()
})

test('F8 · auto layout changes positions only, fits the workspace and supports undo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openExample(page)
  const before = await saved(page)
  await button(page, 'Auto layout').click()
  const after = await saved(page)
  expect(after.definition).toEqual(before.definition)
  expect(after.layout[1].x).toBeLessThan(after.layout[0].x)
  await button(page, 'Undo').click()
  expect((await saved(page)).layout).toEqual(before.layout)
  await button(page, 'Redo').click()
  await expect(page.locator('.edge-fields')).toHaveCount(3)
  await capture(page, 'workspace-layout')
  await drafts(page)
  await button(page, 'Duplicate').click()
  await name(page).fill('Cooling trial')
  await drafts(page)
  await button(page, 'Save version').click()
  await expect(page.locator('.revision')).toHaveCount(1)
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const panel = page.getByRole('dialog')
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(button(page, 'Save version')).toBeInViewport()
    if (width !== 768) await capture(page, 'workspace-drafts-' + width)
  }
  await page.keyboard.press('Escape')
  await button(page, 'Dark mode').click()
  await expect(button(page, 'Auto layout')).toBeInViewport()
  await expect(page.locator('.state-node').first()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await capture(page, 'workspace-mobile')
})

test('F11 · structural diagnostics find a disconnected cycle and both duplicate triggers, without saving highlights', async ({ page }) => {
  const run = structuredClone(example)
  const { states, transitions } = run.definition
  for (const [i, id] of ['warm', 'hot'].entries()) {
    states.push({ id, name: i ? 'Hot' : 'Warm', invariant: '' })
    run.layout.push({ id, x: 10 + 470 * i, y: 360 })
  }
  transitions.push(
    { ...transitions[0], id: 'conflict', event: ' ac.on ', guard: ' !windowOpen ' },
    { ...transitions[0], id: 'heat', source: 'warm', target: 'hot' },
    { ...transitions[1], id: 'cool', source: 'hot', target: 'warm' },
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/rules')
  await drafts(page)
  await upload(page, run)
  const checks = page.locator('.draft-notes')
  await expect(checks).toContainText('No path from the initial state')
  await expect(page.locator('.react-flow__node.has-issue')).toHaveCount(2)
  await expect(page.locator('.react-flow__edge.has-issue')).toHaveCount(2)
  await button(page, 'Auto layout').click()
  await expect.poll(() => page.locator('.edge-fields rect').evaluateAll(elements => {
    const boxes = elements.map(el => el.getBoundingClientRect())
    return boxes.some((a, i) => boxes.slice(i + 1).some(b =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top))
  })).toBe(false)
  const before = await saved(page)
  await capture(page, 'rule-diagnostics')
  await checks.getByRole('button', { name: /State 3.*Warm/ }).press('Enter')
  await expect(page.getByLabel('State name', { exact: true })).toBeFocused()
  await expect(page.locator('.react-flow__node.selected')).toContainText('Warm')
  await button(page, 'Clear selection').click()
  await checks.getByRole('button', { name: /Edge 4/ }).click()
  await expect(page.getByLabel('Transition label')).toBeFocused()
  await expect(page.locator('.react-flow__edge.selected')).toHaveAttribute('data-id', 'conflict')
  expect(await saved(page)).toEqual(before)
  await page.getByLabel('Guard', { exact: true }).fill('otherCondition')
  await page.getByRole('combobox', { name: 'To', exact: true }).selectOption('warm')
  await button(page, 'Clear selection').click()
  await expect(checks).toContainText('No structural issues found')
  await expect(page.locator('.has-issue')).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(checks).toContainText('No path from the initial state')
  await page.reload()
  await expect(page.locator('.react-flow__node.has-issue')).toHaveCount(2)
})

test('F11 · do not infer reachability without an initial state or merge different device IDs', async ({ page }) => {
  const extra = { ...example.definition.transitions[0], id: 'second', deviceId: 'missing_device' }
  await page.goto('/rules?home=experimental')
  await drafts(page)
  await upload(page, { ...example, definition: { ...example.definition, initial: null,
    transitions: [...example.definition.transitions, extra] } })
  const checks = page.locator('.draft-notes')
  await expect(checks).toContainText('Choose an initial state')
  await expect(checks).toContainText('A referenced device is missing')
  await expect(checks).not.toContainText('No path')
  await expect(checks).not.toContainText('same source')
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Dark mode').click()
  await checks.getByRole('button', { name: /Edge 4/ }).scrollIntoViewIfNeeded()
  await capture(page, 'rule-diagnostics-mobile')
  await checks.getByRole('button', { name: /Edge 4/ }).click()
  await expect(page.getByRole('combobox', { name: 'Device' })).toHaveValue('missing_device')
  await expect(page.getByLabel('Transition label')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('F12 · compare layout and field edits separately, including two saved versions without restore', async ({ page }) => {
  const requests: string[] = []
  page.on('request', req => { if (req.url().includes('/api/') && req.method() !== 'GET') requests.push(req.url()) })
  await page.setViewportSize({ width: 1440, height: 900 })
  await openExample(page)
  const compare = page.locator('.revision').getByRole('button', { name: 'Compare' })
  await drafts(page)
  await expect(compare).toHaveCount(0)
  await button(page, 'Save version').click()
  await compare.first().click()
  await expect(page.getByText('No differences')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(compare.first()).toBeFocused()
  await page.keyboard.press('Escape')
  await button(page, 'Auto layout').click()
  await drafts(page)
  await compare.first().click()
  await expect(page.getByText('Layout only · Definition unchanged')).toBeVisible()
  await expect(page.getByLabel('Layout changes').locator('article')).toHaveCount(2)
  await button(page, 'Back to drafts').click()
  await button(page, 'Save version').click()
  await button(page, 'Close drafts').click()
  await page.locator('.diagram-index button').filter({ hasText: 'ac.on' }).click()
  await page.getByLabel('Guard', { exact: true }).fill('!windowOpen && t >= 180')
  await page.getByLabel('Reset clocks').fill('t, idle')
  await page.getByRole('combobox', { name: 'To', exact: true }).selectOption('off')
  await button(page, 'Clear selection').click()
  await page.locator('.diagram-index button').filter({ hasText: 'Cooling' }).first().click()
  await page.getByLabel('Invariant').fill('t ≤ 45')
  await button(page, 'Set initial').click()
  await button(page, 'Clear selection').click()
  const changed = await saved(page)
  await drafts(page)
  await compare.first().click()
  const definition = page.getByLabel('Definition changes')
  await expect(definition).toContainText('Initial state')
  await expect(definition).toContainText('Invariant')
  await expect(definition).toContainText('Reset clocks')
  await expect(definition).toContainText('To')
  const guard = definition.locator('.revision-field').filter({ hasText: 'Guard' })
  await expect(guard.locator('code')).toHaveText(['Before!windowOpen', 'After!windowOpen && t >= 180'])
  await expect(page.getByLabel('Layout changes').locator('article')).toHaveCount(0)
  await capture(page, 'rule-versions')
  await button(page, 'Swap versions').click()
  await expect(guard.locator('code').first()).toHaveText('Before!windowOpen && t >= 180')
  await page.getByRole('combobox', { name: 'Before' }).selectOption('1')
  await expect(page.getByText('Layout only · Definition unchanged')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  expect(await saved(page)).toEqual(changed)
  expect(requests).toEqual([])
})

test('F12 · state deletion includes its transitions, swap shows additions and keeps history intact on mobile', async ({ page }) => {
  await openExample(page)
  await drafts(page)
  await button(page, 'Save version').click()
  await button(page, 'Close drafts').click()
  await page.locator('.state-node').filter({ hasText: 'Cooling' }).click()
  await button(page, 'Delete').click()
  await expect(page.locator('.state-node')).toHaveCount(1)
  await page.reload()
  await button(page, 'Dark mode').click()
  await drafts(page)
  await button(page, 'Compare').click()
  await expect(page.locator('[data-kind="Removed"]')).toHaveCount(3)
  await expect(page.getByLabel('Layout changes').locator('article')).toHaveCount(0)
  await button(page, 'Swap versions').click()
  await expect(page.locator('[data-kind="Added"]')).toHaveCount(3)
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const panel = page.getByRole('dialog')
    await expect(button(page, 'Swap versions')).toBeInViewport()
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await capture(page, 'rule-versions-mobile')
  await button(page, 'Back to drafts').click()
  await button(page, 'Restore').click()
  await expect(page.locator('.state-node')).toHaveCount(2)
  expect((await saved(page)).definition).toEqual(example.definition)
})
