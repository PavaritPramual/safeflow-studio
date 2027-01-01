// Four proposed J1 projections only. No HTTP, device, Studio or XML evaluation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readJson } from "./strict-json.mjs";
import { digest } from "./j1-digest.mjs";

const { controlled } = readJson("j1-examples.json");
const { traces, ...metadata } = readJson("j1-traces.json");
const samples = { CE03: controlled, ...traces };
const { runs } = readJson("runtime-examples.json");
const { timed } = readJson("history-examples.json");
const policy = readJson("policy.json");
const { definition } = readJson("core/model.json");
const decisions = Object.fromEntries(["CE03", "CE12-A", "RECOVER"].map(id =>
  [id, readJson("core/decisions/" + id + ".json")]));
const bits = state => state && [state.windowOpen, state.acOn, state.fanOn].map(Number).join("");
const empty = { lastOffObservedAt: null, modelResetAt: null };
const running = { runStatus: "running", failureReason: null };

// Only the decision fields transfer from RECOVER. The two fault cases have
// their own setup, timing and device observations, independent of the prediction.
function coreFields(id) {
  const { reason, predictedState, ...fields } = decisions[id].expectedCore;
  return { ...fields, predictedState: bits(predictedState) };
}

function dispatch(command, sentAt, changed) {
  const target = definition.bindings.find(b => b.id === command).deviceId;
  return { attemptCount: 1, attempts: [
    { ordinal: 1, target, command, sentAt, acknowledgment: "accepted", changed },
  ] };
}

function restEntries(id) {
  const live = id === "CE12-A";
  const [off, on] = runs.find(r => r.id === id).steps;
  const { context, expectedRuntime } = decisions[id];
  // P1 marks the first step at the physical change. J1 takes evaluation
  // and confirmation separately from T1, preserving the original P1 sample.
  const start = live ? context.offEvaluatedNs : off.at;
  const confirmed = live ? context.offConfirmedNs : off.at;
  const clock = { lastOffObservedAt: off.at, modelResetAt: off.resetAt };
  const source = live ? "live-command" : "controlled-command";
  const elapsed = BigInt(on.at) - BigInt(off.at);
  const elapsedMs = Number(elapsed / (live ? 1000000n : 1n));
  assert.equal(elapsedMs, on.elapsedMs);
  assert.equal(elapsedMs >= policy.T_ref, on.expected === "allow");
  if (live) assert.equal(String(elapsed), on.elapsedNs);
  return [
    {
      sequence: 1, requestId: "K1", source, command: "ac.off",
      receivedAt: start, evaluatedAt: start, changedAt: off.at, observedAt: confirmed,
      stateBefore: "010", clockBefore: empty, elapsedMs: null, ...(live && { elapsedNs: null }),
      outcome: "allow", reasonCode: "TRANSITION_ALLOWED", evaluatedTransitionId: "switch-ac-off",
      relatedTransitionIds: ["switch-ac-off"], failedGuardIds: [], relatedRuleIds: [],
      violatedBefore: [], candidateViolations: [], predictedState: "000", proposedReset: ["acRestMs"],
      ...dispatch("ac.off", start, true), execution: "applied", appliedTransitionId: "switch-ac-off",
      readStatus: off.readStatus, observedState: off.observedState, stateAfter: off.after,
      violatedAfter: [], confirmedReset: ["acRestMs"], resetConsistency: true, clockAfter: clock, ...running,
    },
    {
      sequence: 2, requestId: "K2", source, command: "ac.on",
      receivedAt: live ? context.receivedNs : on.at, evaluatedAt: on.at,
      changedAt: on.attempts ? on.at : null, observedAt: on.attempts ? on.at : null,
      stateBefore: off.after, clockBefore: clock, elapsedMs, ...(live && { elapsedNs: String(elapsed) }),
      ...coreFields(id), ...expectedRuntime, stateAfter: bits(expectedRuntime.stateAfter),
      ...(on.attempts ? dispatch("ac.on", on.at, true) : { attemptCount: 0, attempts: [] }),
      readStatus: on.readStatus, observedState: on.observedState, violatedAfter: [],
      resetConsistency: true, clockAfter: clock, ...running,
    },
  ];
}

function failureEntries(id) {
  const row = timed.find(r => r.id === id);
  // CE24 changes F, not A. CE25 cannot establish whether anything changed.
  const changedAt = id === "CE24" ? 65 : null;
  const observedAt = row.readStatus === "observed" ? row.at : null;
  const sent = dispatch("ac.off", row.at, id === "CE24" ? true : null);
  assert.deepEqual(sent.attempts, row.attempts);
  assert.equal(sent.attemptCount, row.attemptCount);
  return [
    {
      sequence: 1, requestId: "K1", source: "external-event", event: "window.open",
      receivedAt: 60, evaluatedAt: 60, changedAt: 60,
      stateBefore: "010", clockBefore: empty, elapsedMs: null, violatedBefore: [],
      attemptCount: 0, attempts: [], stateAfter: "110", violatedAfter: ["window-ac"],
      clockAfter: empty, ...running,
    },
    {
      sequence: 2, requestId: "K2", source: "controlled-command", command: "ac.off",
      receivedAt: row.at, evaluatedAt: row.at, changedAt, observedAt,
      stateBefore: "110", clockBefore: empty, elapsedMs: null,
      ...coreFields("RECOVER"), ...sent, execution: row.execution, appliedTransitionId: null,
      readStatus: row.readStatus, observedState: row.observedState, stateAfter: row.stateAfter,
      violatedAfter: row.violatedAfter, confirmedReset: [], resetConsistency: row.resetConsistency,
      clockAfter: empty, runStatus: "halted", failureReason: row.failureReason,
    },
  ];
}

function check(id, { history, traceDigest }) {
  const live = id === "CE12-A";
  const { entries, ...header } = history;
  assert.deepEqual(header, {
    schema: "safeflow.home-trace/0.4-draft.1", caseId: id, runId: id === "CE03" ? "J1-CE03" : id,
    mode: live ? "live" : "controlled", clockSource: "test", unit: live ? "ns" : "ms", initialState: "010",
    binding: {
      modelId: "smart-home", revision: 3, ruleId: "window-ac", ruleRevision: 1,
      semanticHash: decisions.CE03.semanticHash, oracleHash: digest(policy), T_ref: 180000,
    },
    builds: { core: "example-core", adapter: "example-api", simulator: "example-simulator", suite: "example-P1" },
  });
  assert.deepEqual(entries, live || id === "CE03" ? restEntries(id) : failureEntries(id));
  assert.equal(traceDigest, digest(history));
}

test("J1 timed histories are examples bound to the proposed home and rule", () => {
  assert.deepEqual(metadata, { status: "proposed-for-J1", draft: 2, exampleOnly: true, eligibleForActivation: false });
  assert.deepEqual(Object.keys(traces).sort(), ["CE12-A", "CE24", "CE25"]);
  for (const trace of Object.values(traces)) assert.deepEqual(Object.keys(trace).sort(), ["history", "traceDigest"]);
  assert.deepEqual(definition.model, { id: "smart-home", revision: 3 });
  assert.deepEqual(definition.rules.map(r => [r.id, r.revision]), [["window-ac", 1]]);
  assert.equal(definition.schemaVersion, "safeflow.model/0.4-draft.1");
  assert.equal(definition.profile, "home-timed");
});

const common = [
  h => h.schema = "safeflow.home-trace/1",
  h => h.binding.revision--,
  h => h.builds.simulator = "other",
  h => h.unit = h.unit === "ms" ? "ns" : "ms",
  h => h.entries.reverse(),
  h => h.entries[1].sequence = 1,
  h => delete h.entries[1].observedState,
  h => h.entries[1].clockAfter.modelResetAt = 0,
];
const corruptions = {
  CE03: [
    h => h.entries[0].attempts[0].target = "fan",
    h => h.entries[1].attempts[0].target = "fan",
    h => h.entries[0].execution = "skipped",
    h => h.entries[1].execution = "skipped",
    h => h.entries[0].attempts.pop(),
    h => h.entries[0].clockAfter.lastOffObservedAt++,
    h => h.entries[0].clockAfter.modelResetAt++,
    h => h.entries[0].outcome = "deny",
    h => delete h.entries[0].observedState,
    h => h.entries[1].evaluatedAt--,
  ],
  "CE12-A": [
    h => h.entries[1].evaluatedAt = "180000100001",
    h => h.entries[0].evaluatedAt = "900000",
    h => h.entries[0].changedAt = 900000,
    h => h.entries[1].failedGuardIds = ["w-closed"],
    h => h.entries[1].candidateViolations = [],
    h => h.entries[1].attemptCount = 1,
  ],
  CE24: [
    h => h.entries[0].event = "window.close",
    h => h.entries[1].execution = "predictionMismatch",
    h => h.entries[1].confirmedReset = ["acRestMs"],
    h => h.entries[1].stateAfter = "100",
  ],
  CE25: [
    h => h.entries[1].violatedAfter = [],
    h => h.entries[1].readStatus = "notRead",
    h => h.entries[1].attempts[0].changed = true,
    h => h.entries[1].failureReason = null,
  ],
};

for (const [id, mutations] of Object.entries(corruptions)) {
  const sample = samples[id];
  test(id + " matches P1, T1 and its full history digest", () => {
    check(id, sample);
    assert.throws(() => check(id, { ...sample, traceDigest: "0".repeat(64) }), assert.AssertionError);
  });
  test(id + " rejects altered evidence with original and recomputed digests", () => {
    if (id === "CE03") {
      // A consistent reply, history and digest can still identify the wrong device.
      const copy = structuredClone(sample);
      const entry = copy.history.entries[1];
      entry.attempts[0].target = "fan";
      copy.response.entry.attempts[0].target = "fan";
      copy.traceDigest = digest(copy.history);
      assert.deepEqual(copy.response.entry, { runId: copy.history.runId, ...entry });
      assert.throws(() => check(id, copy), assert.AssertionError);
    }
    for (const mutate of [...common, ...mutations]) {
      const history = structuredClone(sample.history);
      mutate(history);
      const changed = digest(history);
      assert.notEqual(changed, sample.traceDigest, String(mutate));
      for (const traceDigest of [sample.traceDigest, changed])
        assert.throws(() => check(id, { history, traceDigest }), assert.AssertionError, String(mutate));
    }
  });
}
