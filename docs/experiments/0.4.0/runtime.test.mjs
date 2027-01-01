import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./strict-json.mjs";

const { runs, defaultUnit, kind } = readJson("runtime-examples.json");
const previous = readJson("../../../apps/api/tests/fixtures/controlled-time.json");

// Input pins from CE12-A–D and CE23, independent of the expected output fields.
const extraInputs = {
  "CE12-A": [["ac.off", "900000"], ["ac.on", "180000100000"]],
  "CE12-B": [["ac.off", 50], ["ac.on", 180050]],
  "CE12-C": [["ac.off", 50], ["ac.on", 180050]],
  "CE12-D": [["ac.off", 50], ["window.open", 180050], ["ac.on", 180051]],
  CE23: [["ac.off", 50], ["ac.on", 180049]],
};

function checkRun(run) {
  const { id, steps } = run;
  const live = id.startsWith("CE12-");
  const ns = id === "CE12-A";
  assert.equal(run.mode, live ? "Live-test" : "Controlled");
  assert.equal(run.unit ?? defaultUnit, ns ? "ns" : "ms");
  assert.equal(run.integerTraceComparison, ns ? "Incomparable" : undefined);
  const inserted = id === "CE07" || id === "CE12-D";
  assert.deepEqual(run.inputOrder, inserted ? ["K1", "K3", "K2"] : undefined);
  assert.deepEqual(run.rejectHistoryOrder, id === "CE07" ? ["K1", "K3", "K2"] : undefined);
  if (previous[id]) {
    const rows = steps.map((s, i) => [i + 1, s.at, s.op, s.expected, s.after, s.elapsedMs ?? null]);
    if (id === "CE02") rows.push([3, run.idleUntil, "idle", "wait", run.afterIdle, run.idleUntil - 50]);
    assert.deepEqual(rows, previous[id], id);
  } else {
    assert.deepEqual(steps.map(s => [s.op, s.at]), extraInputs[id]);
  }

  // Only the 15 agreed, normal-device examples. Derive state and rest from
  // the inputs, never from a candidate model, reported outcome or reset.
  let state = "010", lastOff = null;
  const changes = [], resets = [];
  for (const [i, s] of steps.entries()) {
    assert.equal(s.requestId, "K" + (i + 1), id);
    assert.equal(s.before, state);
    const queued = ["CE12-B", "CE12-D"].includes(id) && s.op === "ac.on";
    assert.equal(s.receivedAt, queued ? 180049 : undefined);
    const delayed = id === "CE12-C" && i === 0;
    assert.equal(s.changedAt, delayed ? 52 : undefined);
    assert.equal(s.observedAt, delayed ? 55 : undefined);
    const delta = lastOff === null ? null : BigInt(s.at) - BigInt(lastOff);
    const elapsed = delta === null ? undefined : Number(delta / (ns ? 1000000n : 1n));
    assert.equal(s.elapsedMs, elapsed);
    assert.equal(s.elapsedNs, ns && delta !== null ? String(delta) : undefined);

    const external = s.op === "window.open";
    const duplicate = s.op === "ac.off" && state[1] === "0";
    let blocked;
    if (s.op === "ac.on") {
      assert.notEqual(lastOff, null);
      if (state[0] === "1") blocked = "window";
      else if (elapsed < 180000) blocked = "rest";
    }
    const allow = !external && !duplicate && !blocked;
    assert.equal(s.expected, external ? "external" : allow ? "allow" : "deny");
    assert.equal(s.blockedBy, blocked);
    assert.equal(s.reason, duplicate ? "NO_ENABLED_TRANSITION" :
      blocked ? "GUARD_NOT_SATISFIED" : undefined);
    assert.equal(s.attempts, Number(allow));
    const closing = allow && s.op === "ac.off";
    if (closing) {
      lastOff = s.changedAt ?? s.at;
      changes.push(lastOff);
      resets.push(s.resetAt);
      state = "000";
    } else if (allow) state = "010";
    else if (external) state = "1" + state.slice(1);
    assert.equal(s.resetAt, closing ? lastOff : undefined);
    assert.equal(s.after, state);
    assert.deepEqual(s.violatedAfter, state === "110" ? ["window-ac"] : undefined);
    if (!external) {
      assert.equal(s.readStatus, allow ? "observed" : "notRead");
      assert.equal(s.observedState, allow ? state : null);
    }
  }
  if (id === "CE06") {
    assert.deepEqual(changes, [50, 180100]);
    assert.deepEqual(run.observedOffTimes, changes);
    assert.deepEqual(run.confirmedResetTimes, resets);
  }
  if (id === "CE23") {
    assert.deepEqual(run.mutant, {
      candidateThresholdMs: 179000, runtime: "allow", model: "allow",
      flags: ["badFalseAllow", "badEarly"],
    });
    assert.equal(steps[1].expected, "deny");
  }
}

test("P1 inputs, event order, actual off times, decisions and readbacks agree", () => {
  assert.equal(kind, "P1-expected-only");
  assert.equal(defaultUnit, "ms");
  assert.deepEqual(runs.map(r => r.id).sort(), Object.keys({ ...previous, ...extraInputs }).sort());
  runs.forEach(checkRun);
});

for (const [id, label, corrupt] of [
  ["CE02", "wrong deny reason", r => r.steps[1].reason = "NO_ENABLED_TRANSITION"],
  ["CE02", "invented read", r => r.steps[1].observedState = "000"],
  ["CE05-B", "duplicate ID at same time", r => r.steps[1].requestId = "K1"],
  ["CE05-B", "reset on denial", r => r.steps[1].resetAt = 50],
  ["CE06", "lost second physical off", r => r.observedOffTimes.pop()],
  ["CE06", "stale reset", r => r.steps[2].resetAt = 50],
  ["CE07", "missing rejected permutation", r => delete r.rejectHistoryOrder],
  ["CE07", "command before external", r => {
    [r.steps[1], r.steps[2]] = [r.steps[2], r.steps[1]];
  }],
  ["CE08", "hidden violation", r => delete r.steps[2].violatedAfter],
  ["CE12-A", "false comparison", r => r.integerTraceComparison = "Equal"],
  ["CE12-A", "one ns drift", r => r.steps[1].at = "180000100001"],
  ["CE12-B", "wrong resulting state", r => r.steps[1].after = "000"],
  ["CE12-C", "confirmation as reset", r => r.steps[0].resetAt = 55],
  ["CE12-D", "wrong cause", r => r.steps[2].blockedBy = "rest"],
  ["CE12-D", "lost insertion", r => delete r.inputOrder],
  ["CE23", "missing mutant detection", r => r.mutant.flags = []],
]) {
  test(id + " rejects " + label, () => {
    const copy = structuredClone(runs.find(r => r.id === id));
    corrupt(copy);
    assert.throws(() => checkRun(copy), assert.AssertionError);
  });
}
