// Offline contract review. Never send these cases to HTTP or treat them as observed runs.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync, readdirSync} from 'node:fs'
import test from 'node:test'
import {isDeepStrictEqual} from 'node:util'
import {archivedT1} from './t1-version.mjs'

const bytes = path => readFileSync(new URL(path, import.meta.url))
const read = path => JSON.parse(bytes(path))
const names = dir => readdirSync(new URL(dir, import.meta.url))
  .filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort()
const hash = data => createHash('sha256').update(data).digest('hex')
const rows = read('core/cases.json').cases
const byId = new Map(rows.map(row => [row.caseId, row]))
const studio = name => read('studio/' + name + '.json')
const core = id => read('core/decisions/' + id + '.json')
const body = (name, i) => studio(name).exchanges[i].expectedResponse.body

test('T1 original bytes, restricted canonical examples and independent reference', () => {
  const lines = bytes('core/SHA256SUMS.txt').toString().trim().split('\n')
  assert.equal(lines.length, 45)
  const files = new Set()
  for (const line of lines) {
    const [digest, path] = line.split('  ')
    assert.equal(hash(bytes('core/' + path)), digest, path)
    files.add(path)
  }
  assert.equal(files.size, 45)
  assert.equal(byId.size, 21)
  assert.deepEqual(rows.map(r => r.caseId).sort(), names('core/models'))
  const ref = read('core/reference.json')
  assert.deepEqual(ref.initial, state('010'))
  assert.equal(ref.T_ref_ms, 180000)
  assert.deepEqual(ref.activeRuleIds, ['window-ac'])
  assert.deepEqual(ref.rules, [{id:'window-ac', revision:1, forbidden:{windowOpen:true, acOn:true}}])
  const valid = rows.filter(r => r.expected.validation === 'pass')
  assert.equal(valid.length, 7)
  for (const row of rows) {
    const {expected, caseId} = row
    // Rejected inputs include a duplicate key. Never round-trip them through JSON.parse.
    if (expected.validation === 'reject') {
      assert.equal(expected.semanticHash, null)
      assert.ok(expected.issues[0].path && expected.issues[0].code && expected.issues[0].elementId)
      continue
    }
    assert.equal(expected.validation, 'pass')
    assert.equal(row.input, 'models/' + caseId + '.json')
    assert.equal(row.canonical, 'canonical/' + caseId + '.json')
    const def = read('core/' + row.input).definition
    assert.equal(def.schemaVersion, 'safeflow.model/0.3-draft.1')
    assert.equal(def.timeUnit, 'ms')
    assert.deepEqual(def.initial, ref.initial)
    assert.deepEqual(def.activeRuleIds, ref.activeRuleIds)
    assert.deepEqual(def.rules, ref.rules)
    const byName = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    for (const key of ['locations','bindings','clocks','transitions','rules']) def[key].sort(byName)
    assert.deepEqual(def.bindings, [...ref.profiles[def.profile]].sort(byName))
    def.activeRuleIds.sort()
    for (const t of def.transitions) {
      t.guard.sort(byName)
      t.reset.sort()
    }
    // Known ASCII keys and safe integer examples only. Rust remains authoritative.
    const ordered = JSON.stringify(def, (_, v) => {
      if (typeof v === 'number') assert.ok(Number.isSafeInteger(v))
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v
      return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    })
    assert.deepEqual(Buffer.from(ordered), bytes('core/' + row.canonical), caseId)
    assert.equal(hash(ordered), expected.semanticHash, caseId)
  }
  const digest = id => byId.get(id).expected.semanticHash
  assert.equal(digest('TIME'), digest('LAYOUT'))
  assert.equal(digest('TIME'), digest('REORDER'))
  assert.notEqual(digest('TIME'), digest('THRESHOLD'))
  assert.equal(digest('CE16'), digest('CE16-SWAP'))
})

function state(s) {
  assert.match(s, /^[01]{3}$/)
  return {windowOpen:s[0] === '1', acOn:s[1] === '1', fanOn:s[2] === '1'}
}

// Manually specified Studio-side expectations for direct Core inputs, including mutants.
// The last column is the proposed failedGuardIds. null means evaluation stopped before guards.
const fan = 'switch-fan-on', on = 'switch-ac-on', off = 'switch-ac-off'
const matrix = [
  // case, model, WAF, command, now, elapsed, outcome, reason, primary edge, prediction, failed guards
  ['ALLOW','BASE','010','fan.on',8,null,'allow','TRANSITION_ALLOWED',fan,'011',[]],
  ['BOUNDARY','TIME','000','ac.on',180050,180000,'allow','TRANSITION_ALLOWED',on,'010',[]],
  ['RECOVER','BASE','110','ac.off',47,null,'allow','RECOVERY_ALLOWED',off,'100',[]],
  ['SOURCE','BASE','111','fan.on',32,null,'deny','NO_ENABLED_TRANSITION',null,null,null],
  ['CE15','CE15','000','fan.on',50,null,'invalid','AMBIGUOUS_TRANSITION',null,null,null],
  ['CE16','CE16','000','fan.on',50,null,'deny','GUARD_NOT_SATISFIED',null,null,['a1','w1']],
  ['CE16-SWAP','CE16-SWAP','000','fan.on',50,null,'deny','GUARD_NOT_SATISFIED',null,null,['a1','w1']],
  ['CE09-MISSING','TIME','000','ac.on',50,null,'invalid','INVALID_CLOCK',on,null,[]],
  ['CE09-W','TIME','100','ac.on',50,null,'deny','GUARD_NOT_SATISFIED',on,null,['w-closed']],
  ['CE10','TIME','100','ac.on',50,51,'invalid','INVALID_CLOCK',null,null,null],
  ['POST','BASE','110','fan.on',29,null,'deny','POST_STATE_VIOLATION',fan,null,[]],
  ['THRESHOLD','THRESHOLD','000','ac.on',180050,180000,'deny','GUARD_NOT_SATISFIED',on,null,['rest-ready']],
]

test('12 direct cases retain input, IDs, diagnostics and versioned guard evidence', () => {
  assert.deepEqual(names('core/decisions'), matrix.map(r => r[0]).sort())
  const gaps = []
  for (const [id,model,bits,command,nowMs,elapsed,outcome,reasonCode,edge,predicted,failed] of matrix) {
    const d = core(id)
    assert.equal(d.caseId, id)
    assert.equal(d.definitionCaseId, model)
    assert.equal(d.semanticHash, byId.get(model).expected.semanticHash)
    const clocks = elapsed === null ? {} : {acRestMs:elapsed}
    assert.deepEqual(d.input, {state:state(bits),command,nowMs,clocks,activeRuleIds:['window-ac']}, id)
    const {reason,failedGuardIds,diagnostic,...actual} = d.expectedCore
    assert.ok(typeof reason === 'string' && reason.trim())
    const before = bits.startsWith('11') ? ['window-ac'] : []
    const multiple = ['CE15','CE16','CE16-SWAP'].includes(id)
    assert.deepEqual(actual, {
      outcome, reasonCode, evaluatedTransitionId:edge,
      relatedTransitionIds: multiple ? ['fan-a','fan-b'] : edge ? [edge] : [],
      violatedBefore:['CE10','CE15'].includes(id) ? null : before, relatedRuleIds:before,
      candidateViolations: predicted ? [] : id === 'POST' ? ['window-ac'] : null,
      predictedState: predicted ? state(predicted) : null, proposedReset: edge === off ? ['acRestMs'] : [],
    }, id)
    if (outcome === 'invalid') {
      assert.equal(diagnostic.code, reasonCode)
      if (id === 'CE15') assert.deepEqual(diagnostic, byId.get(id).expected.issues[0])
      else assert.equal(diagnostic.path, '/input/clocks/acRestMs')
    } else assert.equal(diagnostic, undefined)
    if (!isDeepStrictEqual(failedGuardIds, failed)) gaps.push([id, failedGuardIds, failed])
  }
  // Characterize the disagreement. Update this assertion when both contracts are revised.
  assert.deepEqual(gaps, archivedT1 ? ['SOURCE','CE15','CE10'].map(id => [id, [], null]) : [])
  assert.deepEqual(core('CE16').expectedCore, core('CE16-SWAP').expectedCore)
  assert.deepEqual(core('THRESHOLD').input, core('BOUNDARY').input)
})

const inputs = {state:'stateBefore',command:'command',nowMs:'evaluatedAt',clocks:'clocks'}
const outputs = ['outcome','reasonCode','evaluatedTransitionId','predictedState','proposedReset',
  'violatedBefore','relatedRuleIds','candidateViolations','failedGuardIds']

function differences(d, b) {
  const diff = []
  for (const [key, field] of Object.entries(inputs)) {
    if (!isDeepStrictEqual(d.input[key], b[field])) diff.push(key)
  }
  for (const key of outputs) {
    if (!isDeepStrictEqual(d.expectedCore[key], b[key])) diff.push(key)
  }
  return diff
}

test('P1 vs T1: only BOUNDARY matches every shared field, in both M6 histories', () => {
  const all = names('studio').map(studio)
  assert.equal(all.length, 6)
  assert.equal(all.flatMap(x => x.exchanges).length, 36)
  const matches = []
  for (const p of all) {
    if (p.contract === '0.2.0') continue
    for (const [i,e] of p.exchanges.entries()) {
      const b = e.expectedResponse.body
      if (!b?.outcome) continue // skip event, reset, rejected request and replay references
      const h = p.expectedHistory[b.runId]
      assert.deepEqual(h.rules, [{id:'window-ac', version:1}])
      assert.equal(h.model.semanticHash, null)
      assert.equal(h.reference.oracleHash, null)
      assert.ok(!('reason' in b) && !('relatedTransitionIds' in b))
      for (const [id] of matrix) {
        if (!differences(core(id), b).length) matches.push([id,p.caseId,i])
      }
    }
  }
  assert.deepEqual(matches, [['BOUNDARY','M6-AFTER',1], ['BOUNDARY','M6-BEFORE',1]])
  assert.deepEqual(differences(core('ALLOW'), body('ce31-duplicate',0)), ['nowMs'])
  assert.deepEqual(differences(core('RECOVER'), body('ce28-retry',1)), ['nowMs'])
  assert.deepEqual(differences(core('SOURCE'), body('ce28-retry',3)),
    ['state','command','nowMs','clocks','violatedBefore','relatedRuleIds', ...(archivedT1 ? ['failedGuardIds'] : [])])
  const legacy = body('v1-h1',2)
  const recovery = core('RECOVER').expectedCore
  assert.equal(legacy.transitionId, recovery.evaluatedTransitionId)
  assert.deepEqual(legacy.reset, recovery.proposedReset)
  assert.deepEqual(legacy.violatedRuleIds, recovery.violatedBefore)
  assert.equal(legacy.stateBefore.timeMs, 50)
})

test('P1 runtime failures match all corresponding P3 offline fields including actual attempts', () => {
  const fixtures = read('../../../apps/api/tests/fixtures/device-failures.json')
  for (const [file,index] of [['m6-before',2],['m6-after',2],['ce31-duplicate',0]]) {
    const p = studio(file)
    const {status,body:b} = p.exchanges[index].expectedResponse
    const expected = fixtures[p.caseId]
    assert.equal(status, expected.status)
    for (const [key,value] of Object.entries(expected)) {
      if (key === 'status') continue
      const bits = ['predictedState','observedState','stateAfter'].includes(key)
      assert.deepEqual(b[key], bits && value !== null ? state(value) : value, file + '/' + key)
    }
  }
  assert.equal(fixtures.CE25.readStatus, 'unknown')
  assert.equal(fixtures.CE25.observedState, null)
  assert.equal(fixtures.CE25.stateAfter, null)
})

test('negative controls: elapsed, missing evidence, fabricated primary edge and array vs null', () => {
  const d = core('BOUNDARY')
  const b = body('m6-before',1)
  assert.deepEqual(differences(d, {...b,clocks:{acRestMs:179999}}), ['clocks'])
  assert.deepEqual(differences(d, {...b,failedGuardIds:null}), ['failedGuardIds'])
  const missing = {...b}
  delete missing.candidateViolations
  assert.deepEqual(differences(d, missing), ['candidateViolations'])
  const ce = core('CE16')
  const sample = {...ce.expectedCore, stateBefore:ce.input.state, command:'fan.on',
    evaluatedAt:50, clocks:{}, evaluatedTransitionId:'fan-a'}
  assert.deepEqual(differences(ce, sample), ['evaluatedTransitionId'])
})
