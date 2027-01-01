// Draft fixtures only. Nothing here runs prepare, verify, or the Runtime.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { digest } from "./j1-digest.mjs";
import { readJson } from "./strict-json.mjs";

const registry = readJson("j1-properties.json");
const { controlled, verification } = readJson("j1-examples.json");
const sample = readJson("j1-verification.json");
const t1 = name => readJson("core/verification/" + name);
const pair = ({ id, subId }) => ({ id, subId });
const links = [
  { p1Id: "EARLY", p1Part: 1, id: "NO_EARLY", subId: "main" },
  { p1Id: "FALSE_DENY", p1Part: 1, id: "NO_FALSE_DENY", subId: "main" },
];

// Keep the expected identity outside all three documents under test.
const summary = {
  jobId: "J1-proposal-MC04", source: "mock", aggregate: "all-required",
  semanticHash: "1e65e6d9f472213dc800027f7f64c82a42705757ce9c33dad38e40e62f307466",
  oracleHash: "a1d213e8f5566708c3254a55c34626ad6ebc4cb1240e19f1f9d2c36e8b828ce4",
  referenceSha256: "1a07cd9a295e4fe6d084133f08e36160dbe28efa73e3c377b92d1dbc136ea553",
  referenceRestMs: 180000, properties: links, eligibleForAcceptance: false,
};
const binding = {
  ...summary, properties: links.map(pair), exampleOnly: true,
  mode: "open", timeUnit: "ms", timeDomain: "dense", order: "one-pending-at-idle",
  provider: "mock", providerVersion: "mock-example/1", exporterVersion: null,
  tool: null, options: [], runtimeBuild: null,
  modelFile: "core/model.json", modelSchema: "safeflow.model/0.4-draft.1",
  modelId: "smart-home", modelRevision: 3, ruleId: "window-ac", ruleRevision: 1,
  oracleFile: "policy.json", oracleId: "home-P-star-p1", oracleRevision: 1,
  referenceFile: "core/verification/reference.json",
};

function bind({ request, report }, index = verification) {
  assert.deepEqual(index, summary);
  assert.deepEqual(request, { schema: "verification-request/draft-2", ...binding });
  const { files, results, verdict, ...identity } = report;
  assert.deepEqual(identity, { schema: "verification-report/draft-2", ...binding });
}

test("J1 mock binds one new job to the independent P1 policy and T1 definition", () => {
  bind(sample);
  const { definition } = readJson(binding.modelFile);
  const policy = readJson(binding.oracleFile);
  assert.deepEqual([policy.id, policy.revision, policy.units, policy.T_ref, digest(policy)],
    [binding.oracleId, binding.oracleRevision, binding.timeUnit, binding.referenceRestMs, binding.oracleHash]);
  assert.deepEqual([definition.schemaVersion, definition.model, definition.activeRuleIds,
    definition.rules[0].revision, definition.timeUnit],
    [binding.modelSchema, { id: binding.modelId, revision: binding.modelRevision },
      [binding.ruleId], binding.ruleRevision, binding.timeUnit]);
  assert.deepEqual(controlled.history.binding, {
    modelId: binding.modelId, revision: binding.modelRevision, ruleId: binding.ruleId,
    ruleRevision: binding.ruleRevision, semanticHash: binding.semanticHash,
    oracleHash: binding.oracleHash, T_ref: binding.referenceRestMs,
  });
  assert.equal(t1("request.json").oracle.oracleHash, null);
  assert.equal(t1("report.json").oracleHash, null);
  assert.throws(() => bind({ request: t1("request.json"), report: t1("report.json") }), assert.AssertionError);
});

test("J1 rejects absent, reused or foreign jobs and matching alterations on both sides", () => {
  for (const jobId of [undefined, "", t1("request.json").jobId, "J1-other"]) {
    for (const sides of [["index"], ["request"], ["report"], ["request", "report"], ["request", "report", "index"]]) {
      const changed = structuredClone({ ...sample, index: verification });
      for (const key of sides) {
        if (jobId === undefined) delete changed[key].jobId;
        else changed[key].jobId = jobId;
      }
      assert.throws(() => bind(changed, changed.index), assert.AssertionError);
    }
  }
  for (const field of ["schema", ...Object.keys(binding)]) {
    for (const sides of [["request"], ["report"], ["request", "report"]]) {
      const changed = structuredClone(sample);
      for (const side of sides) changed[side][field] = "changed";
      assert.throws(() => bind(changed), assert.AssertionError, field);
    }
  }
  assert.throws(() => bind(sample, { ...verification, source: "uppaal" }), assert.AssertionError);
});

test("J1 proposed registry preserves every subquery, mode, condition and proof", () => {
  // Revision lock on the proposal, not a joint sign-off.
  assert.equal(digest(registry), "06600440548b6690496d22b9722715638eafc97ebbbff07e66a796741c994814");
  const rows = registry.properties;
  assert.equal(new Set(rows.map(p => p.id + "/" + p.subId)).size, 27);
  assert.deepEqual(rows.filter(p => p.mode === "driver").map(p => p.subId), ["COMPLETE", "PREFIX", "FINISH"]);
  assert.deepEqual(rows.filter(p => p.requiredWhen !== "always").map(p => p.id), ["NO_UNEXPECTED_INVALID"]);
  assert.deepEqual(rows.filter(p => !p.expectedRaw).map(p => p.id), ["NO_WA_ALWAYS"]);
  for (const row of rows) {
    assert.equal(row.proof, !row.expectedRaw ? "counterexample" : row.operator === "E<>" ? "witness" : "complete");
    assert.ok(row.meaning.trim());
  }
  const p1 = readJson("verification-examples.json");
  const ref = t1("reference.json");
  assert.equal(ref.aggregate, registry.aggregate);
  assert.equal(ref.aggregate, binding.aggregate);
  assert.deepEqual(ref.properties.map(pair), binding.properties);
  for (const [i, t] of ref.properties.entries()) {
    const p = p1.reference.find(r => r.id === links[i].p1Id && r.part === links[i].p1Part);
    const r = rows.find(r => r.id === t.id && r.subId === t.subId);
    assert.deepEqual([r.mode, r.kind, r.operator, r.predicate, r.meaning, r.expectedRaw, r.requiredWhen],
      ["open", t.kind, t.operator, t.predicate, t.flagWhen, t.expectedRaw, "always"]);
    assert.deepEqual([p.kind, p.predicate, p.expected, p.proof], [r.operator, r.predicate, r.expectedRaw, r.proof]);
  }
  for (const [p1Id, id] of [["OPEN_AT_T", "OPEN_AT_T"], ["MOD-03", "NO_WA_ALWAYS"]]) {
    const p = p1.reference.find(r => r.id === p1Id && r.part === 1);
    const r = rows.find(r => r.id === id && r.subId === "main");
    const predicate = p.predicate.replace(/\bW\b/g, "windowOpen").replace(/\bA\b/g, "acOn");
    assert.deepEqual([p.kind, predicate, p.expected, p.proof], [r.operator, r.predicate, r.expectedRaw, r.proof]);
  }
});

// T1 text samples use LF in Git. j1.test.mjs also checks the original Git blobs.
function text(name) {
  return readFileSync(new URL("core/verification/" + name, import.meta.url), "utf8").replaceAll("\r\n", "\n");
}
const hash = name => createHash("sha256").update(text(name)).digest("hex");
const pinnedFiles = t1("report.json").files;
const prepared = t1("prepared.json");
const swapped = t1("swapped.json");

function checkMapping(rows) {
  const queries = text("sample.q").trimEnd().split("\n");
  const ref = t1("reference.json").properties;
  assert.equal(queries.length, ref.length);
  assert.equal(rows.length, ref.length);
  for (const [i, item] of ref.entries()) {
    const n = i + 1;
    assert.deepEqual(rows.find(r => r.formulaNumber === n),
      { ...pair(item), file: "sample.q", line: n, formulaNumber: n });
    assert.equal(queries[i], item.operator + " " + item.predicate);
  }
}

function checkReport({ files, results, verdict }) {
  assert.deepEqual(files, pinnedFiles);
  const raw = text("mock-results.txt").trimEnd().split("\n");
  assert.equal(raw.length, prepared.length);
  assert.equal(results.length, prepared.length);
  for (const row of prepared) {
    const n = row.formulaNumber;
    const result = results.find(r => r.id === row.id && r.subId === row.subId);
    assert.deepEqual(result, { ...pair(row), formulaNumber: n, rawFile: "mock-results.txt",
      line: n, raw: true, proof: "complete", trace: null, error: null, verdict: "PASSED" });
    assert.equal(raw[result.line - 1], n + " " + result.raw);
  }
  assert.equal(verdict, "PASSED");
}

test("MC04 checks file hashes and raw positions independently of report row order", () => {
  assert.equal(hash("reference.json"), binding.referenceSha256);
  for (const name of ["sample.q", "prepared.json", "mock-results.txt"])
    assert.equal(hash(name), pinnedFiles[name]);
  checkMapping(prepared);
  checkReport(sample.report);
  checkReport({ ...sample.report, results: [...sample.report.results].reverse() });
  for (const patch of [{ line: 2 }, { raw: false }, { proof: null }, { verdict: "FAILED" }]) {
    const report = structuredClone(sample.report);
    Object.assign(report.results[0], patch);
    assert.throws(() => checkReport(report), assert.AssertionError);
  }
});

test("MC04 rejects initial, pre-verify and post-verify swaps despite equal raw truths", () => {
  assert.throws(() => checkMapping(swapped), assert.AssertionError);
  assert.notEqual(hash("swapped.json"), pinnedFiles["prepared.json"]);
  const report = structuredClone(sample.report);
  for (const result of report.results)
    Object.assign(result, pair(swapped.find(r => r.formulaNumber === result.formulaNumber)));
  assert.throws(() => checkReport(report), assert.AssertionError);
  report.files["prepared.json"] = hash("swapped.json");
  assert.throws(() => checkReport(report), assert.AssertionError);
});
