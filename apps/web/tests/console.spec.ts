import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mockStart } from './mock-start.ts'

const evidence = process.env.STUDIO_EVIDENCE
if (evidence) mkdirSync(evidence, { recursive: true })
async function capture(page: Page, name: string) {
  if (!evidence) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' })
}

const cases = [
  ['H1', ['window.open', 'ac.off'], 'allow', '100', 'RECOVERY_ALLOWED'],
  ['H2', ['window.open', 'fan.on'], 'deny', '110', 'POST_STATE_VIOLATION'],
  ['H3', ['window.open', 'ac.off', 'fan.on'], 'allow', '101', 'TRANSITION_ALLOWED'],
  ['H4', ['window.open', 'fan.on', 'fan.on'], 'deny', '110', 'POST_STATE_VIOLATION'],
  ['NEW-01', ['fan.on', 'ac.off', 'fan.on'], 'deny', '001', 'NO_ENABLED_TRANSITION'],
  ['NEW-02', ['fan.on', 'window.open', 'ac.off'], 'allow', '101', 'RECOVERY_ALLOWED'],
] as const

test.describe('Real simulator', () => {
  test.skip(!process.env.RUN_HISTORY_E2E, 'Requires the Rust API')
  for (const [id, actions, outcome, bits, reason] of cases)
    test(id + ' through the console', async ({ page, request }) => {
      await page.goto('/experiments')
      await page.getByRole('button', { name: 'Start new run' }).click()
      const link = page.getByRole('link', { name: 'View history' })
      await expect(link).toBeVisible()
      const runId = new URL((await link.getAttribute('href'))!, 'http://localhost').searchParams.get(
        'runId',
      )
      expect(runId).toBeTruthy()
      for (const [i, action] of actions.entries()) {
        if (action === 'window.open') {
          await page.getByRole('button', { name: 'Open window' }).click()
          await expect(page.getByRole('button', { name: 'Close window' })).toBeEnabled()
        } else {
          await page.getByLabel('Controlled command').selectOption(action)
          await page.getByRole('button', { name: 'Send command' }).click()
          const decision = page.getByRole('region', { name: 'Latest decision' })
          await expect(decision).toContainText('#' + (i + 1))
          if (i === actions.length - 1 || id === 'H4') {
            await expect(decision).toContainText(reason)
            await expect(decision).toContainText(outcome === 'allow' ? 'Allowed' : 'Denied')
            await expect(decision).toContainText(outcome === 'allow' ? 'Applied' : 'Skipped')
          }
        }
      }
      const state = await (await request.get('/api/v1/home/state')).json()
      const history = await (await request.get('/api/v1/home/runs/' + runId)).json()
      const core = JSON.parse(readFileSync(join(import.meta.dirname,
        '../../../packages/automata-core/docs/evidence/a02/result.json'), 'utf8'))
      expect(history.binding.semanticHash).toEqual(core.semanticHash)
      expect(history.traceSchema).toEqual(core.schema)
      expect(history.traceDigest).toMatch(/^[0-9a-f]{64}$/)
      expect(history.entries).toHaveLength(actions.length)
      expect(history.halted).toBe(false)
      expect(new Set(history.entries.map((e: { requestId: string }) => e.requestId)).size).toBe(
        actions.length,
      )
      expect(history.entries.at(-1)).toMatchObject({ outcome, reasonCode: reason, stateAfter: state })
      expect([state.windowOpen, state.acOn, state.fanOn].map(Number).join('')).toBe(bits)
      if (id === 'H4')
        expect(history.entries.slice(1).map((e: { outcome: string }) => e.outcome)).toEqual([
          'deny',
          'deny',
        ])
      if (id === 'H2') await capture(page, 'experiments')
      await link.click()
      await expect(page.getByText('Trace matches the recorded digest.')).toBeVisible()
      await expect(page.getByRole('listitem')).toHaveCount(actions.length)
      await expect(page.getByRole('listitem').last()).toContainText(reason)
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export JSON' }).click()
      const data = readFileSync(await (await download).path(), 'utf8')
      expect(JSON.parse(data)).toEqual(history)
      if (evidence) writeFileSync(join(evidence, id + '.json'), data)
      if (id === 'H1') {
        await capture(page, 'history')
        await page.getByRole('button', { name: /window.open/ }).click()
        await expect(page.getByText('Closed → Open')).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.locator('.run-evidence summary').click()
        await expect(page.getByText(core.semanticHash, { exact: true })).toBeVisible()
        await expect(page.getByText(history.traceDigest, { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Dark mode' }).click()
        await page.getByRole('button', { name: 'Refresh history' }).click()
        await expect(page.getByText('Trace matches the recorded digest.')).toBeVisible()
        const details = page.locator('.run-evidence')
        if (!await details.evaluate(el => el.hasAttribute('open'))) await details.locator('summary').click()
        await expect(details).toContainText(core.semanticHash)
        await expect(details).toContainText(history.traceDigest)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
        await details.scrollIntoViewIfNeeded()
        await capture(page, 'a02-mobile')
        const change = (s: string) => (s[0] === 'a' ? 'b' : 'a') + s.slice(1)
        await page.goto('/run-history')
        for (const modified of [
          { ...history, traceDigest: change(history.traceDigest) },
          { ...history, binding: { ...history.binding, semanticHash: change(core.semanticHash) } },
        ]) {
          await page.getByLabel('Run file', { exact: true }).setInputFiles({
            name: 'changed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(modified)),
          })
          await expect(page.getByText('Trace digest mismatch.')).toBeVisible()
          await page.getByRole('button', { name: 'Close file' }).click()
        }
      }
    })
})

test('layout history, save, reload, cancel and storage isolation', async ({ page }) => {
  await page.goto('/dashboard')
  const node = page.locator('.react-flow__node').first()
  await expect(node).toBeVisible()
  await page.getByRole('button', { name: 'Edit layout' }).click()
  const before = await node.evaluate((n) => n.style.transform)
  async function move() {
    const rect = (await node.boundingBox())!
    await page.mouse.move(rect.x + 30, rect.y + 30)
    await page.mouse.down()
    await page.mouse.move(rect.x + 108, rect.y + 98, { steps: 10 })
    await page.mouse.up()
  }
  await move()
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => node.evaluate((n) => n.style.transform)).toBe(before)
  await page.getByRole('button', { name: 'Redo' }).click()
  await page.getByRole('button', { name: 'Save layout' }).click()
  const after = await node.evaluate((n) => n.style.transform)
  expect(after).not.toEqual(before)
  await page.reload()
  await expect(node).toBeVisible()
  await expect.poll(() => node.evaluate((n) => n.style.transform)).toBe(after)
  await page.getByRole('button', { name: 'Edit layout' }).click()
  await move()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => node.evaluate((n) => n.style.transform)).toBe(after)
})

test('four pages in both themes at each width, with keyboard navigation', async ({ page }) => {
  for (const width of [1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const theme of ['light', 'dark']) {
      for (const path of ['/dashboard', '/rules', '/experiments', '/run-history']) {
        await page.goto(path)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await expect(page.getByRole('button', { name: theme === 'light' ? 'Dark mode' : 'Light mode' })).toBeVisible()
        if (path === '/dashboard') {
          await expect(page.getByRole('article')).toHaveCount(3)
          await capture(page, (theme === 'dark' ? 'dark-' : 'dashboard-') + width)
        }
        const main = page.getByRole('main')
        expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        const toggle = page.getByRole('button', { name: 'Toggle navigation' })
        await toggle.press('Enter')
        if (width === 390) {
          await expect(page.getByRole('dialog')).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(page.getByRole('dialog')).toBeHidden()
        } else {
          await expect(page.locator('.studio')).toHaveAttribute('data-compact', 'true')
          await toggle.press('Space')
          await expect(page.locator('.studio')).toHaveAttribute('data-compact', 'false')
        }
      }
      await page.getByRole('button', { name: theme === 'light' ? 'Dark mode' : 'Light mode' }).click()
    }
  }
})

test('invalid history fixture is distinct from a denial', async ({ page }) => {
  const state = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 }
  await page.route('**/home/runs/test-invalid', (r) =>
    r.fulfill({
      json: {
        runId: 'test-invalid',
        initialState: state,
        entries: [
          {
            sequence: 1,
            source: 'controlled-command',
            command: 'ac.off',
            outcome: 'invalid',
            reason: 'Model unavailable',
            execution: 'skipped',
            stateBefore: state,
            stateAfter: state,
          },
        ],
      },
    }),
  )
  await page.goto('/run-history?runId=test-invalid')
  const entry = page.getByRole('listitem')
  await expect(entry).toContainText('Invalid')
  await expect(entry).toContainText('Model unavailable')
  await expect(entry).toContainText('On → On')
})

test('fixture · halt on prediction mismatch and keep the observed state', async ({ page }) => {
  const before = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 }
  const runId = 'halt-fixture'
  await mockStart(page, runId, before)
  await page.route('**/home/commands', async (r) => {
    const entry = {
      sequence: 1,
      runId,
      requestId: r.request().postDataJSON().requestId,
      source: 'controlled-command',
      command: 'ac.off',
      stateBefore: before,
      stateAfter: before,
      outcome: 'allow',
      reason: 'Allowed by fixture',
      reasonCode: 'TRANSITION_ALLOWED',
      execution: 'predictionMismatch',
      model: { id: 'fixture', version: 1 },
      rules: [],
      observedState: before,
      predictedState: { ...before, acOn: false },
    }
    await page.route('**/home/runs/' + runId, (h) =>
      h.fulfill({ json: { runId, initialState: before, entries: [entry], halted: true } }),
    )
    await r.fulfill({ status: 500, json: entry })
  })
  await page.goto('/experiments')
  await page.getByRole('button', { name: 'Start new run' }).click()
  const send = page.getByRole('button', { name: 'Send command' })
  await send.click()
  await expect(page.getByRole('alert')).toContainText('Prediction mismatch')
  await expect(send).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Open window' })).toBeDisabled()
  await page.getByRole('link', { name: 'View history' }).click()
  await expect(page.locator('.run-decision')).toContainText('Prediction mismatch')
  await expect(page.locator('tbody tr').nth(1).locator('td').last()).toHaveText('On')
})

test('v1 diagram survives opening the editor and creating a new draft', async ({ page }) => {
  await page.goto('/dashboard')
  const draft = JSON.stringify({
    nodes: [{ id: 'old', type: 'state', position: { x: 130, y: 120 }, data: { name: 'Legacy' } }],
    edges: [],
    initial: 'old',
  })
  await page.evaluate((s) => localStorage.setItem('safeflow.rule-draft.v1', s), draft)
  await page.goto('/rules')
  await expect(page.getByText('Legacy', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('safeflow.rule-draft.v1'))).toBe(draft)
  expect(await page.evaluate(() => localStorage.getItem('safeflow.rule-draft.v2'))).toBeTruthy()
})
