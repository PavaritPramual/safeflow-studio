import { expect, type APIRequestContext } from '@playwright/test'

export async function startTracked(request: APIRequestContext) {
  const snapshot = await request.get('/api/v1/home/snapshot')
  expect(snapshot.ok()).toBe(true)
  const reset = await request.post('/api/v1/home/reset', {
    data: {
      expectedRunId: (await snapshot.json()).currentRunId,
      resetToken: crypto.randomUUID(),
      requireRequestIds: true,
    },
  })
  expect(reset.ok()).toBe(true)
  const { createdRunId: runId, state } = await reset.json()
  return { runId, state }
}

export function ids(runId: string) {
  return { expectedRunId: runId, requestId: crypto.randomUUID() }
}
