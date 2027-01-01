// Expected transport and projection relationships only. These are not HTTP handlers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./strict-json.mjs";

const draft = readJson("j1-examples.json");
const { runs } = readJson("runtime-examples.json");
const { controlledContext } = readJson("retry-examples.json");
const { traces } = readJson("j1-traces.json");
const { legacy, timed } = readJson("history-examples.json");
const scenario = id => runs.find(run => run.id === id);

function checkBatches(batches, id, order) {
  const { steps, inputOrder } = scenario(id);
  const expectedInput = inputOrder ?? steps.map(step => step.requestId);
  const groups = new Set();
  let prior = -1, position = 0;
  const processed = [];
  for (const batch of batches) {
    const { groupId, atMs, inputs, closed } = batch;
    assert.equal(typeof groupId, "string");
    assert.ok(groupId.trim() && !groups.has(groupId));
    groups.add(groupId);
    assert.equal(closed, true);
    assert.ok(Number.isSafeInteger(atMs) && atMs > prior && inputs.length);
    prior = atMs;
    for (const { inputIndex, request } of inputs) {
      assert.equal(inputIndex, ++position);
      const key = expectedInput[position - 1];
      const step = steps.find(s => s.requestId === key);
      assert.ok(step);
      assert.equal(atMs, step.at);
      const op = step.expected === "external" ? { type: step.op } : { command: step.op };
      assert.deepEqual(request, { expectedRunId: "J1-" + id, requestId: key, ...op });
      const retry = controlledContext[id]?.[key];
      if (retry) assert.deepEqual({ group: groupId, inputIndex }, retry);
    }
    // Stable partition applies to incoming batches only. Never repair replay data.
    for (const kind of ["type", "command"])
      for (const { request } of inputs) if (kind in request) processed.push(request.requestId);
  }
  assert.deepEqual(processed, steps.map(s => s.requestId));
  assert.deepEqual(order, processed);
}

function confirm(request, response, history) {
  assert.equal(history.runId, request.expectedRunId);
  assert.equal(response.status, 200);
  const matches = history.entries.filter(s => s.requestId === request.requestId);
  assert.equal(matches.length, 1);
  const [step] = matches;
  assert.equal(step.command, request.command);
  assert.deepEqual(response, { status: 200, entry: { runId: history.runId, ...step } });
  assert.equal(history.entries[step.sequence - 1], step);
}

function checkControlled({ controlled, sameTime }) {
  const { batches, response, history } = controlled;
  assert.equal(history.runId, "J1-CE03");
  checkBatches(batches, "CE03", history.entries.map(s => s.requestId));
  confirm(batches[1].inputs[0].request, response, history);
  assert.equal(sameTime.caseId, "CE07");
  assert.equal(sameTime.runId, "J1-CE07");
  checkBatches(sameTime.batches, "CE07", sameTime.historyOrder);
  assert.deepEqual(sameTime.rejectHistoryOrder, scenario("CE07").rejectHistoryOrder);
}

function checkInsertion({ caseId, unit, prior, request, response, history, snapshot }) {
  assert.equal(caseId, "CE12-D");
  assert.equal(unit, "ns");
  assert.deepEqual(request, {expectedRunId:"J1-CE12-D", requestId:"K3", command:"ac.on"});
  assert.equal(prior.runId, request.expectedRunId);
  assert.equal(prior.entries.length, 1);
  assert.deepEqual(history.entries.slice(0, prior.entries.length), prior.entries);
  confirm(request, response, history);

  // K4 is an extra event AFTER the P1 prefix, before the history refresh.
  const steps = [...scenario(caseId).steps, {
    requestId:"K4", op:"window.close", at:180052, before:"100", after:"000",
    expected:"external", attempts:0,
  }];
  const ns = ms => String(BigInt(ms) * 1000000n);
  assert.equal(history.entries.length, steps.length);
  steps.forEach((s, i) => assert.deepEqual(history.entries[i], {
    sequence: i + 1, requestId: s.requestId,
    ...(s.expected === "external" ? {event:s.op} : {command:s.op}),
    receivedAt: ns(s.receivedAt ?? s.at), evaluatedAt: ns(s.at),
    stateBefore:s.before, stateAfter:s.after, outcome:s.expected, attemptCount:s.attempts,
    ...(s.expected === "deny" ? {reasonCode:s.reason, failedGuardIds:["w-closed"]} : {}),
  }));
  const last = history.entries.at(-1);
  assert.deepEqual(snapshot, {currentRunId:history.runId, state:last.stateAfter, sequence:last.sequence});
}

function checkFailure({ caseId, unit, command, snapshot, status, stateRead, restart }) {
  assert.equal(caseId, "CE25");
  assert.equal(unit, "ms");
  const row = timed.find(s => s.id === caseId);
  const { history } = traces.CE25;
  assert.deepEqual(command, { expectedRunId: row.runId, requestId: row.requestId, command: row.command });
  assert.equal(status, row.status);
  assert.equal(history.runId, row.runId);
  assert.equal(history.unit, unit);
  assert.deepEqual(snapshot, { currentRunId: history.runId, state:null, readStatus:"unknown",
    lastTrusted:{state:history.entries[0].stateAfter, at:history.entries[0].changedAt}, runStatus:"halted" });
  assert.deepEqual(snapshot.lastTrusted, row.lastTrusted);
  assert.deepEqual(stateRead, {status:409, code:"STATE_UNKNOWN"});
  assert.deepEqual(restart, {request:{expectedRunId:history.runId, resetToken:"J1-Z2", requireRequestIds:true},
    snapshot:{currentRunId:"J1-NEW", state:"010", runStatus:"running"}});
}

test("CE03 and CE07 match P1 input order, closed groups, retry identity and response", () => {
  checkControlled(draft);
});
test("CE12-D validates the intervening event and separates the reply from the latest state", () => {
  checkInsertion(draft.interleaved);
});
test("CE25 can identify the halted run and start a separate run without guessing a state", () => {
  checkFailure(draft.afterReadFailure);
});
test("CE24 and CE25 keep old evidence separate from timed traces", () => {
  for (const id of ["CE24", "CE25"]) {
    const old = legacy.find(s => s.id === id).run.entries.at(-1);
    const next = traces[id].history.entries.at(-1);
    assert.equal(old.execution, id === "CE24" ? "predictionMismatch" : "unknown");
    assert.equal(next.execution, id === "CE24" ? "mismatch" : "unknown");
    assert.ok(!("violatedAfter" in old));
    assert.deepEqual(next.violatedAfter, id === "CE24" ? ["window-ac"] : null);
  }
});

function rejectCopies(name, data, check, changes) {
  test(name, () => {
    for (const change of changes) {
      const copy = structuredClone(data);
      change(copy);
      assert.throws(() => check(copy), assert.AssertionError, change.toString());
    }
  });
}

rejectCopies("Reject ambiguous batches, stale responses and injected HTTP fields", draft, checkControlled, [
  d => delete d.controlled.batches[0].groupId,
  d => d.controlled.batches[1].groupId = "G1",
  d => d.controlled.batches[1].closed = false,
  d => d.controlled.batches[1].inputs[0].inputIndex = 1,
  d => d.controlled.batches[0].inputs[0].request.evaluatedAt = 50,
  d => d.controlled.batches[0].inputs[0].request.modelVersion = 3,
  d => d.controlled.response.entry.runId = "old",
  d => delete d.controlled.response.entry.runId,
  d => d.controlled.response.runId = "old",
  d => d.controlled.response.entry.requestId = "K1",
  d => d.controlled.response.entry.sequence = 1,
  d => d.sameTime.historyOrder = d.sameTime.rejectHistoryOrder,
  d => d.sameTime.batches[1].inputs.reverse(),
]);
rejectCopies("Reject lost, duplicate or inconsistent Live evidence", draft.interleaved, checkInsertion, [
  d => d.history.runId = "old",
  d => d.response.entry.runId = "old",
  d => d.history.entries.splice(1,1),
  d => d.history.entries.push(d.response.entry),
  d => d.history.entries[1].sequence = 3,
  d => d.history.entries[1].event = "window.close",
  d => d.prior.entries[0].stateAfter = "100",
  d => d.request.command = "ac.off",
  d => d.snapshot.state = d.response.entry.stateAfter,
  d => d.snapshot.currentRunId = "old",
]);
rejectCopies("Reject guessed or misidentified CE25 and a reset against a stale run", draft.afterReadFailure, checkFailure, [
  d => d.caseId = "CE03",
  d => d.unit = "ns",
  d => d.snapshot.state = "100",
  d => d.snapshot.lastTrusted.state = "100",
  d => d.stateRead.status = 200,
  d => d.restart.request.expectedRunId = "old",
  d => d.restart.snapshot.currentRunId = "CE25",
]);
