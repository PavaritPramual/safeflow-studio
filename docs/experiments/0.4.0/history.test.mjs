// P1 data checks. No Studio reader, trace verification or device calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson } from "./strict-json.mjs";

const examples = readJson("history-examples.json");
const { legacy, timed, display, invalid } = examples;
const failures = readJson("../../../apps/api/tests/fixtures/device-failures.json");
const ce06 = readJson("runtime-examples.json").runs.find(r => r.id === "CE06");
const bits = (code, timeMs) => code === null ? null : {
  windowOpen: code[0] === "1", acOn: code[1] === "1", fanOn: code[2] === "1",
  ...(timeMs === undefined ? {} : { timeMs }),
};

function checkLegacy({ id, version, status, run }) {
  assert.equal(version, "legacy");
  assert.equal(run.runId, id);
  assert.deepEqual(run.initialState, bits("010", 0));
  // These constructed histories carry no digest. Never claim a match.
  assert.ok(!("traceSchema" in run) && !("traceDigest" in run));
  for (const step of run.entries) assert.ok(!("violatedAfter" in step));
  const command = run.entries.at(-1);
  assert.equal(command.source, "controlled-command");
  assert.equal(command.command, "ac.off");
  assert.equal(command.outcome, "allow");
  assert.ok(command.reason.trim());
  if (id === "NO-READBACK") {
    assert.equal(run.entries.length, 1);
    assert.equal(command.sequence, 1);
    assert.deepEqual(command.stateBefore, run.initialState);
    assert.deepEqual(command.stateAfter, bits("000", 10));
    for (const key of ["observedState", "readStatus", "execution"]) assert.ok(!(key in command));
    return;
  }
  assert.equal(run.halted, true);
  assert.equal(run.entries.length, 2);
  assert.deepEqual(run.entries[0], {
    sequence: 1, requestId: "K1", source: "external-event", event: "window.open",
    evaluatedAt: 60, stateBefore: bits("010", 60), stateAfter: bits("110", 60),
  });
  const { status: http, predictedState, observedState, stateAfter, ...fields } = failures[id];
  assert.equal(status, http);
  assert.deepEqual([command.sequence, command.requestId, command.evaluatedAt], [2, "K2", 65]);
  assert.equal(command.reasonCode, "RECOVERY_ALLOWED");
  assert.deepEqual(command.violatedRuleIds, ["window-ac"]);
  assert.deepEqual(command.stateBefore, bits("110", 65));
  assert.deepEqual(command.predictedState, bits(predictedState));
  assert.deepEqual(command.observedState, bits(observedState));
  assert.deepEqual(command.stateAfter, bits(stateAfter, 65));
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(command[key], value, id + "/" + key);
}

function checkTimed(row) {
  const { id } = row;
  const setup = id.startsWith("M6-")
    ? { setup: "CE06 through K2", stateBefore: ce06.steps[1].after,
        requestId: ce06.steps[2].requestId, at: ce06.steps[2].at }
    : id === "CE31"
      ? { setup: "initial", stateBefore: "010", requestId: "K1", at: 25 }
      : { setup: "window.open", stateBefore: "110", requestId: "K2", at: 65 };
  assert.deepEqual(row, {
    id, version: "timed-draft", runId: id, ...setup, ...failures[id], violatedAfter: [],
    ...(id === "CE24" ? { execution: "mismatch", violatedAfter: ["window-ac"] } : {}),
    ...(id === "CE25" ? {
      predictedState: "100", observedState: null, stateAfter: null, violatedAfter: null,
      lastTrusted: { state: "110", at: 60 }, retryExtraAttempts: 0,
    } : {}),
  }, id);
}

test("Legacy histories keep predictionMismatch, failed reads and omitted evidence distinct", () => {
  assert.equal(examples.kind, "P1-expected-only");
  assert.equal(examples.defaultUnit, "ms");
  assert.deepEqual(legacy.map(x => x.id).sort(), ["CE24", "CE25", "NO-READBACK"]);
  legacy.forEach(checkLegacy);
});

test("Timed outcomes retain device attempts and clocks, with M6 at CE06 K3", () => {
  assert.deepEqual(timed.map(x => x.id).sort(), ["CE24", "CE25", "CE31", "M6-AFTER", "M6-BEFORE"]);
  assert.deepEqual(ce06.steps.slice(0, 3).map(s => [s.requestId, s.at, s.op, s.after]), [
    ["K1", 50, "ac.off", "000"], ["K2", 180050, "ac.on", "010"], ["K3", 180100, "ac.off", "000"],
  ]);
  timed.forEach(checkTimed);
});

test("Display expectations do not infer an observation from stateAfter or a prediction", () => {
  const labels = { predictionMismatch: "Prediction mismatch", mismatch: "Prediction mismatch",
    applied: "Applied", skipped: "Skipped", unknown: "Unknown" };
  const code = state => typeof state === "string" ? state :
    [state.windowOpen, state.acOn, state.fanOn].map(Number).join("");
  assert.equal(display.length, legacy.length + timed.length);
  for (const row of [...legacy, ...timed]) {
    const { id, version } = row;
    const step = row.run ? row.run.entries.at(-1) : row;
    const readback = step.observedState ? code(step.observedState) :
      ({ notRead: "Not read", unknown: "Unknown" }[step.readStatus] ?? "Not recorded");
    assert.deepEqual(display.filter(d => d.id === id && d.version === version), [{
      id, version, execution: labels[step.execution] ?? "Not recorded", readback,
      stateAfter: step.stateAfter ? code(step.stateAfter) : "Unknown",
      violatedAfter: version === "legacy" ? "Not recorded" : step.violatedAfter ?? "Unknown",
    }]);
  }
});

test("Wrong execution names, unsupported versions and contradictory CE25 fail the data checks", () => {
  assert.equal(invalid.length, 4);
  const variants = new Set();
  for (const { id, version, replace, expect } of invalid) {
    const isLegacy = version === "legacy";
    const sample = structuredClone((isLegacy ? legacy : timed).find(r => r.id === id && r.version === version));
    const target = isLegacy ? sample.run.entries.at(-1) : sample;
    const field = Object.keys(replace).join();
    variants.add([id, version, field].join("/"));
    if (field === "execution") assert.equal(replace.execution, isLegacy ? "mismatch" : "predictionMismatch");
    if (field === "version") assert.ok(!["legacy", "timed-draft"].includes(replace.version));
    if (field === "violatedAfter") assert.deepEqual(replace.violatedAfter, []);
    assert.equal(expect, field === "violatedAfter" ? "inconsistent" : "unverifiable");
    Object.assign(target, replace);
    assert.throws(() => isLegacy ? checkLegacy(sample) : checkTimed(sample), assert.AssertionError);
  }
  assert.deepEqual(variants, new Set(["CE24/legacy/execution", "CE24/timed-draft/execution",
    "CE24/timed-draft/version", "CE25/timed-draft/violatedAfter"]));
});

test("CE25 rejects guessed device results and a changed or missing trusted snapshot", () => {
  const row = timed.find(r => r.id === "CE25");
  for (const patch of [
    { lastTrusted: null }, { lastTrusted: { state: "100", at: 60 } },
    { lastTrusted: { state: "110", at: 65 } }, { predictedState: "000" },
    { observedState: "100" }, { stateAfter: "100" }, { confirmedReset: ["acRestMs"] },
  ]) assert.throws(() => checkTimed({ ...row, ...patch }), assert.AssertionError);
  const old = structuredClone(legacy.find(r => r.id === "CE25"));
  old.run.entries.at(-1).violatedAfter = null;
  assert.throws(() => checkLegacy(old), assert.AssertionError);
});
