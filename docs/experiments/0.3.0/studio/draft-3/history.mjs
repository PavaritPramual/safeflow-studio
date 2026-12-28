// Expand only the checked-in, synthetic P1 examples. No API calls or writes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const history = read('history.json')

export function historyExample(caseId) {
  if (caseId === 'V1-H1') return read('../' + history.legacy)
  const example = history.examples.find(row => row.caseId === caseId)
  assert.ok(example, 'Unknown P1 case ' + caseId)
  const fixture = read('../' + example.source)
  assert.equal(fixture.caseId, caseId)
  assert.equal(fixture.contract, history.previousContract)
  fixture.contract = history.contract
  const definitionCaseId = example.definitionCaseId
  const row = read('../../core/cases.json').cases.find(c => c.caseId === definitionCaseId)
  assert.equal(row?.expected.validation, 'pass')
  const { model } = read('../../core/' + row.input).definition
  for (const run of Object.values(fixture.expectedHistory)) {
    assert.equal(run.schema, 'home-history-p1-draft.2')
    // Pin the expected input only. Neither a build nor a device execution is certified here.
    Object.assign(run, structuredClone(history.run), {
      schema: history.schema,
      reference: { ...history.run.reference, caseId },
      model: { ...model, definitionCaseId, semanticHash: row.expected.semanticHash }
    })
  }
  const responses = fixture.exchanges.map(e => e.expectedResponse.body).filter(b => b?.outcome)
  const entries = Object.values(fixture.expectedHistory).flatMap(h => h.entries).filter(e => e.command)
  for (const records of [responses, entries]) {
    assert.equal(records.length, example.commands.length)
    for (const record of records) {
      const matches = example.commands.filter(c =>
        c.runId === record.runId && c.requestId === record.requestId)
      assert.equal(matches.length, 1, 'Expected one annotation per runId and requestId')
      const [{ reason, relatedTransitionIds, diagnostic }] = matches
      Object.assign(record, { reason, relatedTransitionIds: [...relatedTransitionIds], diagnostic })
    }
  }
  return fixture
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(historyExample(process.argv[2]), null, 2))
}
