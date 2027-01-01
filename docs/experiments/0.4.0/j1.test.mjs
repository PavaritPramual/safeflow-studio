// J1 draft: compare independently prepared examples. No Runtime or UPPAAL calls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readJson } from "./strict-json.mjs";

const draft = readJson("j1-examples.json");
const { controlled, verification: job } = draft;
const { runs } = readJson("runtime-examples.json");
const p1 = readJson("verification-examples.json");
const bits = s => s && [s.windowOpen, s.acOn, s.fanOn].map(Number).join("");
const decision = id => readJson("core/decisions/" + id + ".json");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

// Only these draft samples, with ASCII keys and integer times. Preserve trace order.
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
}
const digest = value => sha(JSON.stringify(ordered(value)));

function bind(request, report) {
  const binding = controlled.history.binding;
  assert.equal(request.jobId, report.jobId);
  assert.equal(request.semanticHash, binding.semanticHash);
  assert.equal(report.semanticHash, binding.semanticHash);
  assert.equal(request.oracle.oracleHash, digest(readJson("policy.json")));
  assert.equal(request.oracle.oracleHash, binding.oracleHash);
  assert.equal(report.oracleHash, binding.oracleHash);
  assert.equal(request.oracle.referenceRestMs, 180000);
  assert.equal(request.referenceSha256, job.referenceSha256);
  assert.equal(report.referenceSha256, job.referenceSha256);
  assert.equal(report.eligibleForAcceptance, false);
}

test("P1 and T1 bind to one draft without editing either source", () => {
  assert.equal(draft.exampleOnly, true);
  assert.equal(draft.eligibleForActivation, false);
  const request = readJson("core/verification/request.json");
  const report = readJson("core/verification/report.json");
  assert.equal(request.oracle.oracleHash, null);
  assert.equal(report.oracleHash, null);
  assert.throws(() => bind(request, report), assert.AssertionError);
  request.jobId = report.jobId = job.jobId;
  request.oracle = { source: "policy.json", oracleHash: job.oracleHash,
    referenceRestMs: job.referenceRestMs };
  report.oracleHash = job.oracleHash;
  bind(request, report);
  assert.equal(job.semanticHash, request.semanticHash);
  assert.equal(job.source, "mock");
  assert.equal(job.source, report.source);
  assert.equal(job.aggregate, request.aggregate);
  assert.deepEqual(job.properties.map(p => p.id), request.properties);
  assert.equal(job.referenceRestMs, controlled.history.binding.T_ref);
  assert.equal(report.exampleOnly, true);
  assert.equal(job.eligibleForAcceptance, false);
  assert.throws(() => bind(request, { ...report, oracleHash: null }), assert.AssertionError);
  assert.throws(() => bind(request, { ...report, jobId: "other" }), assert.AssertionError);
});

test("T1 manifest hashes apply to Git blobs, including the original line endings", () => {
  const dir = new URL("./core/", import.meta.url);
  const blob = path => execFileSync("git", ["show", "HEAD:./" + path], { cwd: dir });
  const manifest = blob("SHA256SUMS.txt").toString("utf8");
  const files = new Map();
  for (const line of manifest.trimEnd().split("\n")) {
    const [hash, path] = line.split("  ");
    assert.ok(!files.has(path) && /^[a-zA-Z0-9._/-]+$/.test(path) && !path.includes(".."));
    const bytes = blob(path);
    assert.equal(sha(bytes), hash, path);
    files.set(path, hash);
    // Text checkouts on Windows can differ from the Git bytes by CRLF alone.
    const local = readFileSync(new URL(path, dir));
    assert.ok(local.equals(bytes) || Buffer.from(local.toString().replaceAll("\r\n", "\n")).equals(bytes), path);
  }
  assert.equal(files.size, 28);
  assert.equal(files.get("canonical.json"), job.semanticHash);
  assert.equal(files.get("verification/reference.json"), job.referenceSha256);
  for (const [name, hash] of Object.entries(readJson("core/verification/report.json").files))
    assert.equal(files.get("verification/" + name), hash);
  const definition = readJson("core/model.json").definition;
  for (const list of [definition.bindings, definition.locations, definition.transitions,
      definition.rules, definition.clocks, ...definition.transitions.map(t => t.guard)])
    list.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  assert.equal(digest(definition), job.semanticHash);
});

test("Seven shared decisions agree, retaining both CE12-A evaluation timestamps", () => {
  for (const id of ["CE02", "CE03", "CE04", "CE12-A", "CE12-B", "CE12-C", "CE12-D"]) {
    const run = runs.find(r => r.id === id);
    const first = run.steps[0], step = run.steps.at(-1);
    const { caseId, semanticHash, input, context, expectedCore: core, expectedRuntime: rt } = decision(id);
    assert.equal(caseId, id);
    assert.equal(semanticHash, job.semanticHash);
    assert.deepEqual([bits(input.state), input.command, input.clocks.acRestMs],
      [step.before, step.op, step.elapsedMs], id);
    assert.deepEqual([core.outcome, core.reasonCode, core.evaluatedTransitionId],
      [step.expected, step.reason ?? "TRANSITION_ALLOWED", "switch-ac-on"]);
    assert.deepEqual(core.failedGuardIds, step.blockedBy === "window" ? ["w-closed"] :
      step.blockedBy === "rest" ? ["rest-ready"] : []);
    assert.deepEqual(core.candidateViolations, step.expected === "deny" ? null : []);
    assert.equal(bits(core.predictedState), step.observedState);
    assert.deepEqual([rt.attemptCount, bits(rt.stateAfter), rt.execution, rt.appliedTransitionId],
      [step.attempts, step.after, step.attempts ? "applied" : "skipped", step.attempts ? "switch-ac-on" : null]);
    assert.deepEqual(rt.confirmedReset, []);
    if (run.mode === "Controlled") {
      assert.deepEqual([context.evaluatedMs, context.offChangedMs, context.modelResetMs],
        [step.at, first.at, first.resetAt]);
      continue;
    }
    const ns = time => String(BigInt(time) * (run.unit === "ns" ? 1n : 1000000n));
    assert.equal(context.receivedNs, ns(step.receivedAt ?? step.at));
    assert.equal(context.evaluatedNs, ns(step.at));
    assert.equal(context.offChangedNs, ns(first.changedAt ?? first.at));
    assert.equal(context.offConfirmedNs, ns(first.observedAt ?? first.at));
    assert.equal(context.modelResetNs, ns(first.resetAt));
    if (id === "CE12-A") {
      const x = draft.live;
      assert.equal(first.at, "900000");
      assert.equal(x.offEvaluatedAt, "0");
      assert.deepEqual([x.offEvaluatedAt, x.offChangedAt, x.offConfirmedAt, x.modelResetAt, x.evaluatedAt],
        [context.offEvaluatedNs, context.offChangedNs, context.offConfirmedNs, context.modelResetNs, context.evaluatedNs]);
      assert.equal(BigInt(x.evaluatedAt) - BigInt(x.offChangedAt), BigInt(x.elapsedNs));
      assert.equal(BigInt(x.elapsedNs) / 1000000n, BigInt(x.elapsedMs));
      assert.equal(x.elapsedMs, step.elapsedMs);
      assert.equal(x.comparison, run.integerTraceComparison);
      assert.equal(x.expected, step.expected);
      assert.equal(x.unit, "ns");
      // A 1 ns alteration survives millisecond truncation, but must change the evidence.
      const drift = { ...x, evaluatedAt: String(BigInt(x.evaluatedAt) + 1n) };
      assert.equal(BigInt(drift.evaluatedAt) / 1000000n, BigInt(x.evaluatedAt) / 1000000n);
      assert.notEqual(digest(drift), digest(x));
    } else assert.equal(context.offEvaluatedNs, ns(first.at));
    if (id === "CE12-D") assert.deepEqual(context.interveningEvent,
      {event:"window.open", evaluatedNs:ns(run.steps[1].at), stateAfter:step.before});
  }
});

test("Core-only examples distinguish a missing clock, a bad clock and recovery", () => {
  for (const [id, outcome, reason, failed] of [
    ["CE09-MISSING", "invalid", "INVALID_CLOCK", []],
    ["CE09-W", "deny", "GUARD_NOT_SATISFIED", ["w-closed"]],
    ["CE10", "invalid", "INVALID_CLOCK", null],
    ["RECOVER", "allow", "RECOVERY_ALLOWED", []],
  ]) {
    const d = decision(id);
    assert.equal(d.semanticHash, job.semanticHash);
    assert.equal(d.expectedRuntime, undefined);
    const core = d.expectedCore;
    assert.deepEqual([core.outcome, core.reasonCode, core.failedGuardIds], [outcome, reason, failed]);
    if (id === "RECOVER") {
      assert.equal(bits(core.predictedState), "100");
      assert.deepEqual(core.proposedReset, ["acRestMs"]);
    }
  }
});

test("CE03 response, closed batches and history agree, altered evidence fails", () => {
  const { history, response, batches, traceDigest } = controlled;
  const { steps } = runs.find(r => r.id === history.caseId);
  assert.equal(digest(history), traceDigest);
  assert.equal(history.caseId, "CE03");
  assert.equal(history.binding.T_ref, 180000);
  assert.equal(response.status, 200);
  assert.deepEqual(response.entry, history.entries[1]);
  assert.equal(history.entries.length, steps.length);
  assert.equal(batches.length, steps.length);
  for (const [index, step] of steps.entries()) {
    const entry = history.entries[index];
    const batch = batches[index];
    assert.equal(batch.closed, true);
    assert.equal(batch.atMs, step.at);
    assert.deepEqual(batch.inputs, [{expectedRunId: history.runId, requestId: step.requestId, command: step.op}]);
    assert.deepEqual([entry.sequence, entry.requestId, entry.command, entry.evaluatedAt, entry.stateBefore,
      entry.outcome, entry.observedState, entry.stateAfter, entry.attemptCount, entry.attempts.length],
      [index + 1, step.requestId, step.op, step.at, step.before, step.expected, step.observedState,
        step.after, step.attempts, step.attempts]);
    assert.deepEqual(entry.confirmedReset, step.resetAt === undefined ? [] : ["acRestMs"]);
    if (index === 1) {
      const { expectedCore, expectedRuntime } = decision(history.caseId);
      for (const key of ["outcome", "reasonCode", "evaluatedTransitionId", "relatedTransitionIds",
          "failedGuardIds", "relatedRuleIds", "violatedBefore", "candidateViolations", "proposedReset"])
        assert.deepEqual(entry[key], expectedCore[key], key);
      assert.equal(entry.predictedState, bits(expectedCore.predictedState));
      assert.equal(entry.appliedTransitionId, expectedRuntime.appliedTransitionId);
      assert.equal(entry.execution, expectedRuntime.execution);
    }
  }
  for (const mutate of [
    h => h.entries.reverse(),
    h => delete h.entries[1].observedState,
    h => h.entries[0].clockAfter.modelResetAt++,
    h => h.entries[0].attempts.pop(),
    h => h.entries[1].evaluatedAt--,
  ]) {
    const changed = structuredClone(history);
    mutate(changed);
    assert.notEqual(digest(changed), traceDigest);
  }
});

test("CE25 keeps the current run identifiable without presenting a guessed state", () => {
  const row = readJson("history-examples.json").timed.find(h => h.id === "CE25");
  const { command, snapshot, status } = draft.afterReadFailure;
  assert.deepEqual(command, { expectedRunId: row.runId, requestId: row.requestId, command: row.command });
  assert.equal(status, 500);
  assert.equal(row.stateAfter, null);
  assert.deepEqual(snapshot, {currentRunId: row.runId, state: null, readStatus: "unknown",
    lastTrusted: row.lastTrusted, runStatus: "halted"});
});

test("MC04 matches both proposals by meaning before inspecting output", () => {
  const { properties, aggregate } = readJson("core/verification/reference.json");
  const read = name => readFileSync(new URL("core/verification/" + name, import.meta.url), "utf8")
    .trimEnd().split(/\r?\n/);
  const queries = read("sample.q");
  assert.equal(aggregate, job.aggregate);
  assert.equal(properties.length, 2);
  assert.equal(job.properties.length, 2);
  function mismatches(rows) {
    assert.equal(rows.length, properties.length);
    return properties.filter(t => {
      const link = job.properties.find(x => x.id === t.id && x.subId === t.subId);
      const p = p1.reference.find(x => x.id === link.p1Id && x.part === link.p1Part);
      assert.deepEqual([p.kind, p.predicate, p.expected], [t.operator, t.predicate, t.expectedRaw]);
      const pair = rows.find(x => x.id === t.id && x.subId === t.subId);
      assert.equal(pair.file, "sample.q");
      assert.equal(pair.line, pair.formulaNumber);
      return queries[pair.line - 1] !== t.operator + " " + t.predicate;
    });
  }
  const prepared = readJson("core/verification/prepared.json");
  assert.equal(mismatches(prepared).length, 0);
  assert.equal(mismatches(readJson("core/verification/swapped.json")).length, 2);
  const { results } = readJson("core/verification/report.json");
  assert.equal(results.length, prepared.length);
  const raw = read("mock-results.txt");
  for (const pair of prepared) {
    const item = results.find(r => r.id === pair.id && r.subId === pair.subId);
    assert.equal(item.rawFile, "mock-results.txt");
    assert.equal(item.formulaNumber, pair.formulaNumber);
    assert.equal(item.raw, true);
    assert.equal(raw[item.line - 1], pair.formulaNumber + " true");
  }
});
