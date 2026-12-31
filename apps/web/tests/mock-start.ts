import type { Page } from '@playwright/test'

export async function mockStart(page: Page, runId: string, state: object) {
  let currentRunId = 'previous'
  await page.route('**/home/snapshot', r => r.fulfill({ json: { currentRunId, state } }))
  await page.route('**/home/reset', r => {
    currentRunId = runId
    return r.fulfill({ json: {
      createdRunId: runId, currentRunId, state, replayed: false, isCurrent: true,
    } })
  })
  await page.route('**/home/runs/' + runId, r =>
    r.fulfill({ json: { runId, initialState: state, entries: [], halted: false } }),
  )
}
