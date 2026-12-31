import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ids, startTracked } from './tracked.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const position = (page: Page) => page.getByLabel('Step position')
const state = { windowOpen: false, acOn: false, fanOn: false, timeMs: 0 }
const command = { source: 'controlled-command', command: 'fan.on', stateBefore: state,
  stateAfter: state, outcome: 'deny', reason: 'Denied by rule', sequence: 1 }
const example = {
  contract: '0.3.0-studio-draft.3', layer: 'studio-decision-fixture', caseId: 'CE16', definitionCaseId: 'CE16',
  model: { id: 'ce16', revision: 1, semanticHash: 'a'.repeat(64) }, rules: [{ id: 'window-ac', revision: 1 }],
  input: { command: 'fan.on', stateBefore: { windowOpen: false, acOn: false, fanOn: false }, evaluatedAt: 50, clocks: {} },
  expectedDecision: { outcome: 'deny', reason: 'No matching guard', reasonCode: 'GUARD_NOT_SATISFIED',
    evaluatedTransitionId: null, relatedTransitionIds: ['fan-a', 'fan-b'], failedGuardIds: ['a1', 'w1'],
    violatedBefore: [], candidateViolations: null, relatedRuleIds: [], predictedState: null, proposedReset: [], diagnostic: null },
  policyComparison: { reference: 'HOME-030-S1/1', expectedOutcome: 'allow', classification: 'false-denial',
    expectedState: { windowOpen: false, acOn: false, fanOn: true } },
}
async function open(page: Page, data: unknown) {
  await page.getByLabel('Run file', { exact: true }).setInputFiles({
    name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  })
}
async function capture(page: Page, file: string) {
  const dir = process.env.STUDIO_EVIDENCE
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(dir, file + '.png'), animations: 'disabled', fullPage: file === 'draft-ce15' })
}

test('F14 · real Rust replay stops at denial and inspecting a later step pauses without writes', async ({ page, request }) => {
  test.skip(!process.env.RUN_HISTORY_E2E, 'Requires Rust')
  const { runId } = await startTracked(request)
  expect((await request.post('/api/v1/home/events', { data: { ...ids(runId), type: 'window.open' } })).ok()).toBe(true)
  for (const action of ['fan.on', 'ac.off', 'fan.on'])
    expect((await request.post('/api/v1/home/commands', { data: { ...ids(runId), command: action } })).ok()).toBe(true)
  const writes: string[] = []
  page.on('request', req => { if (req.url().includes('/api/') && req.method() !== 'GET') writes.push(req.url()) })
  await page.goto('/dashboard')
  await button(page, 'State flow').click()
  await button(page, 'Graph').click()
  await page.getByLabel('Playback speed').selectOption('2')
  await page.getByLabel('Pause on issues').check()
  await button(page, 'Replay').click()
  await expect(position(page)).toHaveText('1 / 4')
  await expect(page.locator('.observed-motion')).toHaveCSS('animation-duration', '0.4s')
  await expect(button(page, 'Inspect decision')).toHaveCount(0)
  await expect(position(page)).toHaveText('2 / 4')
  await expect(button(page, 'Play')).toBeVisible()
  await expect(page.locator('.observed-stop')).toBeVisible()
  await expect(page.locator('.observed-motion')).toHaveCount(0)
  await capture(page, 'review-blocked')
  await button(page, 'Inspect decision').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('POST_STATE_VIOLATION')
  await expect(dialog).toContainText('Not read')
  await expect(dialog).toContainText('switch-fan-on')
  await capture(page, 'decision-denied')
  await page.keyboard.press('Escape')
  await expect(button(page, 'Inspect decision')).toBeFocused()
  await page.getByLabel('Playback speed').selectOption('1')
  await button(page, 'Play').click()
  await expect(position(page)).toHaveText('3 / 4')
  await button(page, 'Inspect decision').click()
  await expect(dialog.locator('.inspection-states code')).toHaveText(['110','100','100'])
  await button(page, 'Close inspector').click()
  await expect(button(page, 'Play')).toBeVisible()
  await button(page, 'First issue · 1').click()
  await expect(position(page)).toHaveText('2 / 4')
  expect(writes).toEqual([])
})

test('F13 · offline Draft 3 guard evidence and policy are isolated from runs', async ({ page }) => {
  await page.goto('/run-history')
  await page.context().setOffline(true)
  await open(page, example)
  const inspector = page.getByLabel('Decision example')
  await expect(inspector).toContainText('False denial')
  await expect(inspector).toContainText('a1')
  await expect(inspector).toContainText('w1')
  await expect(inspector).toContainText('Not applicable')
  await expect(button(page, 'State flow')).toHaveCount(0)
  await expect(button(page, 'Export JSON')).toHaveCount(0)
  for (const override of [{failedGuardIds: null}, {execution: 'applied'}, {predictedState: state}, {relatedRuleIds: [3]}]) {
    await open(page, { ...example, expectedDecision: { ...example.expectedDecision, ...override } })
    await expect(page.getByText('Invalid Draft 3 decision example.')).toBeVisible()
    await expect(inspector).toHaveCount(0)
  }
})

test('F13 · offline preview of all supplied P1 examples, null guards and diagnostic paths', async ({ page }) => {
  const dir = process.env.STUDIO_DRAFT_DIR
  test.skip(!dir, 'Optional local P1 bundle')
  await page.goto('/run-history')
  await page.context().setOffline(true)
  const files = readdirSync(dir!).filter(file => file.endsWith('.json'))
  expect(files).toHaveLength(12)
  for (const file of files) {
    const data = JSON.parse(readFileSync(join(dir!, file), 'utf8'))
    await open(page, data)
    const inspector = page.getByLabel('Decision example')
    await expect(inspector, file).toContainText(data.caseId)
    await expect(inspector).toContainText(data.expectedDecision.reasonCode)
    const guards = data.expectedDecision.failedGuardIds
    await expect(inspector.locator('dt', {hasText:'Failed guards'}).locator('+ dd')).toHaveText(
      guards === null ? 'Not evaluated' : guards.length ? guards.join('') : 'None')
    if (data.caseId === 'CE15') {
      await expect(inspector).toContainText('/definition/transitions/1/guard')
      await capture(page, 'draft-ce15')
      await open(page, { ...data, expectedDecision: { ...data.expectedDecision, diagnostic: {
        ...data.expectedDecision.diagnostic, code: 'INVALID_CLOCK' } } })
      await expect(page.getByText('Invalid Draft 3 decision example.')).toBeVisible()
    }
  }
})

test('F13 · offline legacy history and malformed optional evidence', async ({ page }) => {
  await page.goto('/run-history')
  await page.context().setOffline(true)
  const run = { runId: 'old', initialState: state, entries: [command] }
  await open(page, run)
  const toggle = page.locator('.run-entry > button')
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  await button(page, 'Inspect decision').click()
  await expect(page.getByRole('dialog')).toContainText('Not recorded')
  await page.keyboard.press('Escape')
  await open(page, { ...run, entries: [{ ...command, failedGuardIds: [false] }] })
  await expect(page.getByText(/Could not read this file/)).toBeVisible()
})

test('F14 · offline issue navigation, unknown result, compact dark inspector and reduced motion', async ({ page }) => {
  await page.goto('/run-history')
  await button(page, 'Dark mode').click()
  await page.context().setOffline(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, { runId: 'issues', initialState: state, halted: true, entries: [
    command, { ...command, sequence: 2, outcome: 'invalid', reason: 'Invalid input' },
    { ...command, sequence: 3, outcome: 'allow', execution: 'unknown', runStatus: 'halted',
      predictedState: { ...state, fanOn: true }, observedState: null, readStatus: 'unknown',
      reason: 'Allowed', failureReason: 'Device not reachable', stateAfter: null },
  ] })
  await button(page, 'State flow').click()
  await button(page, 'First issue · 3').click()
  await expect(position(page)).toHaveText('1 / 3')
  await button(page, 'Next issue · 3').click()
  await expect(position(page)).toHaveText('2 / 3')
  await expect(page.locator('.observed-stop')).toHaveCount(0)
  await button(page, 'Next issue · 3').click()
  await expect(page.locator('.observed-graph')).toHaveAccessibleName(/Result unknown/)
  await page.setViewportSize({width: 390, height: 844})
  await button(page, 'Inspect decision').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.inspection-states code')).toHaveText(['000','001','Unknown'])
  await expect(dialog).toContainText('Device not reachable')
  await expect(page.getByText('API offline').first()).toBeAttached({ timeout: 8000 })
  await capture(page, 'decision-unknown-mobile')
  for (const width of [390,320]) {
    await page.setViewportSize({width, height: 720})
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})
