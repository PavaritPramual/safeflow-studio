import assert from "node:assert/strict";
import { test } from "node:test";
import { readJson } from "./strict-json.mjs";

const examples = readJson("retry-examples.json");
const { runs } = readJson("runtime-examples.json");
const { timed } = readJson("history-examples.json");

// P1 case matrix, not the API's retry implementation. Keep source identity
// and coverage independent from the expected answers supplied in the file.
const coverage = {
  CE03: ["pending", "closed", "time", "group", "index", "stale-command"],
  CE07: ["operation", "late"],
  "CE12-B": ["live"],
  CE25: ["CE25", "halted-new"],
  CE24: ["CE24"],
  "M6-BEFORE": ["M6-BEFORE"],
  "M6-AFTER": ["M6-AFTER"],
  CE31: ["CE31"],
  R11: ["event-v1", "event-type", "event-payload", "stale-event"],
  boundary: ["boundary"],
  reset: ["token", "token-conflict", "token-ids"],
};

function checkExamples({ retries, additional, sources, controlledContext }) {
  assert.deepEqual(additional, {
    coreCalls: 0, deviceAttempts: 0, historyEntries: 0, confirmedResets: 0,
    createdRuns: 0, advanceTraceTime: false,
  });
  assert.deepEqual(retries.map(r => r.id).sort(), Object.values(coverage).flat().sort());
  assert.deepEqual(sources.reset, { expectedRunId: "R0", resetToken: "Z1",
    requireRequestIds: true, createdRunId: "R1", currentRunId: "R2" });
  assert.deepEqual(sources.R11.steps.map(s => [s.requestId, s.op, s.after]),
    [["K1", "window.open", "110"], ["K2", "window.close", "010"]]);
  assert.equal(sources.boundary.steps[0].at, 179999);
  for (const r of retries) {
    const { id, key, change, expect, when } = r;
    assert.ok(coverage[r.case]?.includes(id), id);
    if (r.case === "reset") {
      assert.equal(key, sources.reset.resetToken);
      assert.equal(when, "R2");
      if (id === "token") {
        assert.equal(change, null);
        assert.deepEqual(expect, { createdRunId: "R1", currentRunId: "R2",
          replayed: true, isCurrent: false });
      } else {
        assert.deepEqual(change, id === "token-ids" ? {requireRequestIds:false} : {expectedRunId:"R2"});
        assert.equal(expect, 409);
      }
      continue;
    }
    const failed = timed.find(h => h.runId === r.case);
    const steps = failed ? [failed] : (runs.find(run => run.id === r.case) ?? sources[r.case]).steps;
    const original = steps.find(s => s.requestId === key);
    if (id === "late" || id === "halted-new") {
      assert.equal(original, undefined);
      assert.equal(key, id === "late" ? "K4" : "K3");
      assert.equal(when, id === "late" ? "closed" : "halted");
      assert.deepEqual(change, id === "late" ? {op:"fan.on", at:180050} : {op:"ac.off"});
      assert.equal(expect, id === "late" ? "reject-late" : 409);
      continue;
    }
    assert.ok(original, "No original request for " + id);
    if (failed) {
      assert.equal(when, "halted");
      assert.equal(change, null);
      assert.equal(expect, "replay");
      assert.deepEqual(r.original, { status: failed.status, attempts: failed.attemptCount,
        after: failed.stateAfter });
      continue;
    }
    assert.equal(key, ["boundary", "R11"].includes(r.case) ? "K1" : "K2");
    if (id.startsWith("stale-")) {
      assert.equal(when, "new-run");
      assert.equal(change, null);
      assert.equal(r.lookupBeforeReject, false);
      assert.equal(expect, 409);
      continue;
    }
    const live = r.case === "R11" || r.case === "CE12-B";
    assert.equal(when, live ? "complete" : id === "pending" ? "pending" : "closed");
    const changes = {
      time: {at:180051}, group: {group:"other"}, index: {inputIndex:3},
      boundary: {at:180000}, operation: {op:"ac.off"},
      "event-payload": {op:"window.close"}, "event-type": {op:"ac.off"},
    };
    assert.deepEqual(change, changes[id] ?? null);
    if (change) {
      const input = { ...original, ...controlledContext[r.case]?.[key] };
      for (const [field, value] of Object.entries(change)) {
        assert.ok(Object.hasOwn(input, field));
        assert.notEqual(value, input[field]);
      }
      assert.equal(expect, 409);
    } else {
      assert.equal(expect, id === "pending" ? "join" : "replay");
      if (id === "live") assert.ok(r.newServerReceipt > original.at);
      if (id === "event-v1") {
        assert.equal(r.response, original.after);
        assert.equal(r.current, steps.at(-1).after);
        assert.deepEqual(r.historyOrder, steps.map(s => s.requestId));
      }
    }
  }
}

test("C05 retries bind to their original request and cannot repeat side effects", () => {
  checkExamples(examples);
});

for (const [id, field, value] of [
  ["CE25", "key", "NO_SUCH_REQUEST"], ["CE31", "original", {status:500, attempts:1, after:"011"}],
  ["M6-BEFORE", "expect", 409], ["M6-AFTER", "key", "K2"],
  ["stale-command", "lookupBeforeReject", true], ["stale-event", "expect", "replay"],
  ["boundary", "expect", "replay"], ["live", "expect", 409],
  ["event-v1", "current", "110"], ["token", "expect", 409],
]) {
  test("Retry rejects corrupt " + id + " " + field, () => {
    const copy = structuredClone(examples);
    copy.retries.find(r => r.id === id)[field] = value;
    assert.throws(() => checkExamples(copy), assert.AssertionError);
  });
}

test("Retry rejects extra execution, re-evaluation or history writes", () => {
  for (const field of Object.keys(examples.additional)) {
    const copy = structuredClone(examples);
    copy.additional[field] = field === "advanceTraceTime" ? true : 1;
    assert.throws(() => checkExamples(copy), assert.AssertionError);
  }
});
