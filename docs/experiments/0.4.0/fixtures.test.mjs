// P1 fixture consistency only. No application, verifier or simulator is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const policy = json("policy.json");
const { runs, retries, history } = json("runtime-examples.json");
const { reference, base, cases, eligibleForActivation } = json("verification-examples.json");
const fixture = name => json("../../../apps/api/tests/fixtures/" + name + ".json");
const byId = (xs, id) => {
  const matches = xs.filter(row => row.id === id);
  assert.equal(matches.length, 1, id);
  return matches[0];
};

function sorted(x) {
  if (Array.isArray(x)) return x.map(sorted);
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(Object.keys(x).sort().map(k => [k, sorted(x[k])]));
}

test("P* is pinned independently of candidate M1", () => {
  assert.equal(policy.T_ref, 180000);
  assert.equal(base.request.T_ref, policy.T_ref);
  assert.equal(base.request.oracleHash,
    createHash("sha256").update(JSON.stringify(sorted(policy))).digest("hex"));
  const { mutant, steps } = byId(runs, "CE23");
  const last = steps.at(-1);
  assert.equal(last.expected, "deny");
  assert.ok(mutant.candidateThresholdMs <= last.elapsedMs && last.elapsedMs < policy.T_ref);
  assert.deepEqual([mutant.runtime, mutant.model], ["allow", "allow"]);
});

test("Controlled expectations retain the agreed sequences and the idle observation", () => {
  const original = fixture("controlled-time");
  assert.deepEqual(runs.filter(r => r.mode === "Controlled" && r.id !== "CE23")
    .map(r => r.id).sort(), Object.keys(original).sort());
  for (const [id, rows] of Object.entries(original)) {
    const run = byId(runs, id);
    const steps = run.steps.map((s, i) =>
      [i + 1, s.at, s.op, s.expected, s.after, s.elapsedMs ?? null]);
    if (run.idleUntil) steps.push([steps.length + 1, run.idleUntil, "idle", "wait",
      run.afterIdle, run.idleUntil - run.steps[0].resetAt]);
    assert.deepEqual(steps, rows, id);
  }
  const group = byId(runs, "CE07");
  assert.deepEqual(group.inputOrder, ["K1", "K3", "K2"]);
  assert.notDeepEqual(group.steps.map(s => s.requestId), group.rejectHistoryOrder);
});

test("Elapsed time starts at each physical off, including delayed confirmation and ns", () => {
  for (const run of runs) {
    let off = null;
    const changes = [], resets = [];
    for (const s of run.steps) {
      if (off !== null) {
        const delta = BigInt(s.at) - BigInt(off);
        if (run.unit === "ns") assert.equal(s.elapsedNs, String(delta));
        assert.equal(s.elapsedMs, Number(delta / (run.unit === "ns" ? 1000000n : 1n)), run.id);
      }
      if (s.op === "ac.off" && s.expected === "allow") {
        off = s.changedAt ?? s.at;
        assert.equal(s.resetAt, off);
        changes.push(off);
        resets.push(s.resetAt);
      } else assert.equal(s.resetAt, undefined);
      assert.equal(s.attempts, Number(s.expected === "allow"));
    }
    if (run.id === "CE06") {
      assert.deepEqual(changes, [50, 180100]);
      assert.deepEqual(run.observedOffTimes, changes);
      assert.deepEqual(run.confirmedResetTimes, resets);
    }
  }
  const live = ["A","B","C","D"].map(letter => byId(runs, "CE12-" + letter));
  assert.deepEqual(live.map(r => r.steps.at(-1).expected), ["deny","allow","deny","deny"]);
  assert.deepEqual(live.map(r => r.steps.at(-1).elapsedMs), [179999,180000,179998,180001]);
  assert.equal(live[2].steps[0].observedAt, 55);
  assert.deepEqual(live[3].steps.map(s => s.after), ["000","100","100"]);
  for (const i of [1,3]) assert.equal(live[i].steps.at(-1).receivedAt, 180049);
});

test("History keeps observed, not read, unknown and version-specific labels distinct", () => {
  const legacy = fixture("device-failures");
  assert.equal(history.length, 6);
  for (const row of history) {
    const src = legacy[row.id];
    for (const key of ["command","outcome","status","predictedState","observedState",
      "stateAfter","attemptCount","readStatus","failureReason","proposedReset",
      "confirmedReset","resetConsistency","runStatus","clockAfter"])
      assert.deepEqual(row[key], src[key], row.id + "/" + key);
    assert.equal(row.execution, row.id === "CE24" && row.version === "timed-draft"
      ? "mismatch" : src.execution);
  }
  assert.deepEqual(history.filter(h => h.id === "CE24").map(h => h.execution),
    ["predictionMismatch","mismatch"]);
  const unknown = byId(history, "CE25");
  assert.equal(unknown.violatedAfter, null);
  assert.equal(unknown.predictedState, "100");
  assert.equal(unknown.retryExtraAttempts, 0);
  assert.equal(byId(history, "M6-BEFORE").attemptCount, 0);
  assert.equal(byId(history, "M6-AFTER").clockAfter.lastOffObservedMs, 180100);
});

test("Retry examples separate pending, replay, conflicts and cross-run reset", () => {
  assert.equal(retries.length, 12);
  for (const r of retries) {
    if (r.case === "reset" && !r.change) {
      assert.deepEqual(r.expect, {createdRunId:"R1",currentRunId:"R2",replayed:true,isCurrent:false});
    } else if (r.change) {
      assert.equal(r.expect, r.key === "K4" ? "reject-late" : 409);
    } else assert.equal(r.expect, r.when === "pending" ? "join" : "replay");
  }
});

test("Independent formula pair catches a swap even with equal raw results", () => {
  assert.equal(eligibleForActivation, false);
  assert.equal(base.report.source, "mock");
  const { mapping, queries } = base.prepared;
  const formula = id => {
    const spec = byId(reference, id);
    return spec.kind + " " + spec.predicate;
  };
  assert.equal(formula("EARLY"), "A[] !badEarly");
  assert.equal(formula("FALSE_DENY"), "A[] !badFalseDeny");
  for (const m of mapping) {
    assert.equal(formula(m.id), queries[m.number - 1]);
    const row = byId(base.report.rows, m.id);
    assert.equal(row.number, m.number);
    assert.equal(base.report.raw[row.rawLine - 1], byId(reference, m.id).expected);
  }
  assert.deepEqual(base.report.raw, [true,true,true,false]);
  const swap = byId(cases, "MC04-prepare-swap").replace;
  for (const i of [0,1]) assert.notEqual(formula(swap["mapping." + i + ".id"]), queries[i]);
  assert.deepEqual(["control","prepare-swap","file-changed","both-swapped"]
    .map(k => byId(cases, "MC04-" + k).verifyCalls), [1,0,0,1]);
  assert.equal(byId(cases, "MC04-keep-failure").retainFailure, "EARLY");
  assert.equal(byId(cases, "MC06-runtime").expected, "retest-runtime");
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
});

test("Mock variants are independent and specify when to stop", () => {
  const counts = {};
  for (const row of cases) {
    const group = row.id.split("-")[0];
    counts[group] = (counts[group] ?? 0) + 1;
    assert.equal(row.verifyCalls, Number(["returned", "report"].includes(row.stage)), row.id);
    if (group === "MC02") {
      assert.equal(row.expected, "UNAVAILABLE");
      assert.equal(row.fallbackCalls, 0);
    }
    if (group === "MC03") assert.equal(row.expected, "UNSUPPORTED");
    if (row.stage === "request") assert.equal(row.expected, "reject-input");
    if (row.stage === "beforeVerify") assert.equal(row.expected, "reject-change");
    if (row.stage === "reuse") assert.equal(row.expected,
      Object.hasOwn(row.replace, "runtime") ? "retest-runtime" : "reverify-model");

    // Verify that every path in each input patch addresses its own sample.
    const sample = structuredClone(base);
    const target = { request: sample.request, reuse: sample.request,
      prepared: sample.prepared, beforeVerify: sample.prepared,
      report: sample.report, returned: sample }[row.stage];
    if (!target) {
      assert.ok(["availability", "capability"].includes(row.stage));
      continue;
    }
    for (const [path, value] of Object.entries(row.replace)) {
      const keys = path.split(".");
      const key = keys.pop();
      const parent = keys.reduce((obj, k) => obj[k], target);
      assert.ok(Object.hasOwn(parent, key) || key === "error", row.id + "/" + path);
      assert.notDeepEqual(parent[key], value, row.id);
      parent[key] = value;
    }
  }
  assert.deepEqual(counts, {MC02:3, MC03:2, MC04:21, MC06:3});
  assert.deepEqual(cases.filter(row => row.expected === "accept-mock").map(row => row.id),
    ["MC04-control"]);
});
