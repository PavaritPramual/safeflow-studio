// J1 draft: compare independently prepared examples. No Runtime or UPPAAL calls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readJson } from "./strict-json.mjs";
import { digest } from "./j1-digest.mjs";
import "./j1-runtime.test.mjs";
import "./j1-traces.test.mjs";
import "./j1-verification.test.mjs";

const draft = readJson("j1-examples.json");
const { controlled, verification: job } = draft;
const { runs } = readJson("runtime-examples.json");
const p1 = readJson("verification-examples.json");
const bits = s => s && [s.windowOpen, s.acOn, s.fanOn].map(Number).join("");
const decision = id => readJson("core/decisions/" + id + ".json");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

test("J1 Draft 2 is a proposal, never an activation record", () => {
  assert.equal(draft.status, "proposed-for-J1");
  assert.equal(draft.draft, 2);
  assert.equal(draft.exampleOnly, true);
  assert.equal(draft.eligibleForActivation, false);
  assert.equal(job.oracleHash, digest(readJson("policy.json")));
  assert.equal(job.oracleHash, controlled.history.binding.oracleHash);
  assert.equal(job.referenceRestMs, controlled.history.binding.T_ref);
  assert.equal(job.semanticHash, controlled.history.binding.semanticHash);
  assert.equal(readJson("core/verification/request.json").oracle.oracleHash, null);
  assert.equal(readJson("core/verification/report.json").oracleHash, null);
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
    assert.equal(input.nowMs, run.unit === "ns" ? Number(BigInt(step.at) / 1000000n) : step.at);
    assert.deepEqual(input.activeRuleIds, ["window-ac"]);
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
      assert.equal(x.caseId, id);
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

test("CE03 K2 matches the independent T1 decision as well as the P1 history", () => {
  const { entry } = controlled.response;
  const { expectedCore, expectedRuntime } = decision("CE03");
  for (const key of ["outcome", "reasonCode", "evaluatedTransitionId", "relatedTransitionIds",
      "failedGuardIds", "relatedRuleIds", "violatedBefore", "candidateViolations", "proposedReset"])
    assert.deepEqual(entry[key], expectedCore[key], key);
  assert.equal(entry.predictedState, bits(expectedCore.predictedState));
  assert.equal(entry.appliedTransitionId, expectedRuntime.appliedTransitionId);
  assert.equal(entry.execution, expectedRuntime.execution);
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
