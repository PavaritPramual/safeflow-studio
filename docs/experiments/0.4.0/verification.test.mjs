// P1 checks the data examples only. verifyCalls is a prediction for T3a.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readJson } from "./strict-json.mjs";

const examples = readJson("verification-examples.json");
const { base, cases } = examples;

// Independent of the mapping and result order. This four-query sample has
// one part per ID and one numbered output line per query in home.q.
const formulas = [
  ["EARLY", "A[]", "!badEarly", true, "complete"],
  ["FALSE_DENY", "A[]", "!badFalseDeny", true, "complete"],
  ["OPEN_AT_T", "E<>", "reachedAllowOpen", true, "witness", "open"],
  ["MOD-03", "A[]", "!(W && A)", false, "counterexample", "external"],
];

function checkControl({ kind, eligibleForActivation, reference, base }) {
  const { request, prepared, report } = base;
  assert.equal(kind, "P1-mock-only");
  assert.equal(eligibleForActivation, false);
  assert.equal(request.mode, "open");
  assert.equal(request.job, "mock-house-1");
  assert.equal(request.schema, "P1-mock-1");
  assert.equal(request.T_ref, 180000);
  assert.equal(prepared.file, "home.q");
  assert.equal(report.source, "mock");
  assert.equal(report.job, request.job);
  assert.equal(report.schema, request.schema);
  for (const list of [reference, prepared.mapping, prepared.queries, report.raw, report.rows])
    assert.equal(list.length, formulas.length);

  formulas.forEach(([id, kind, predicate, expected, proof, trace], i) => {
    const part = 1, file = "home.q", number = i + 1;
    assert.deepEqual(reference.find(r => r.id === id), { id, part, kind, predicate, expected, proof });
    const binding = { id, part, file, number };
    assert.deepEqual(prepared.mapping.find(m => m.id === id), binding);
    assert.equal(prepared.queries[number - 1], kind + " " + predicate);
    const row = report.rows.find(r => r.id === id);
    assert.deepEqual(row, { ...binding, rawLine: i + 1, verdict: "PASSED", ...(trace && { trace }) });
    assert.deepEqual(report.raw[row.rawLine - 1], { file, number, truth: expected, proof });
  });

  assert.deepEqual(report.traces, {
    open: [
      { op: "ac.off", at: 50, before: "010", after: "000" },
      { op: "ac.on", at: 50 + request.T_ref, before: "000", after: "010" },
    ],
    external: [{ op: "window.open", at: 1, before: "010", after: "110" }],
  });
}

test("MC04 binds each query, output line and proof independently of report row order", () => {
  checkControl(examples);
  const reordered = structuredClone(examples);
  reordered.base.report.rows.reverse();
  checkControl(reordered);
});

// Apply each dotted replacement to a fresh sample. Compare the entire result
// against the intended change so a second unrelated defect cannot mask it.
function patched(source, replace) {
  const sample = structuredClone(source);
  for (const [path, value] of Object.entries(replace)) {
    const keys = path.split(".");
    const key = keys.pop();
    let target = sample;
    for (const k of keys) {
      assert.ok(Object.hasOwn(target, k), path);
      target = target[k];
    }
    assert.ok(Object.hasOwn(target, key) || key === "error", path);
    assert.notDeepEqual(target[key], value, path);
    target[key] = structuredClone(value);
  }
  return sample;
}

function checkVariants(variants) {
  const remaining = new Map(variants.map(c => [c.id, c]));
  assert.equal(remaining.size, variants.length);
  const sources = { ...base, beforeVerify: base.prepared, returned: base, reuse: base.request };
  function check(id, stage, expected, change, flags = {}) {
    assert.ok(remaining.has(id), id);
    const { replace, ...outcome } = remaining.get(id);
    remaining.delete(id);
    const verifyCalls = Number(stage === "returned" || stage === "report");
    assert.deepEqual(outcome, { id, stage, expected, verifyCalls, ...flags }, id);
    const source = sources[stage];
    const intended = structuredClone(source);
    change(intended);
    const actual = patched(source, replace);
    assert.deepEqual(actual, intended, id);
    return actual;
  }

  assert.deepEqual(base.availability, { adapter: base.request.adapter, toolPresent: true, licenseReady: true });
  assert.deepEqual(base.capability, { unsupported: null });
  for (const [name, field, value] of [
    ["missing-tool", "toolPresent", false], ["unknown-id", "adapter", "unregistered"], ["license", "licenseReady", false],
  ]) check("MC02-" + name, "availability", "UNAVAILABLE", env => env[field] = value, { fallbackCalls: 0 });
  for (const [name, feature] of [["clock", "T_ref"], ["formula", "FALSE_DENY"]])
    check("MC03-" + name, "capability", "UNSUPPORTED", env => env.unsupported = feature);

  check("MC04-oracle-absent", "request", "reject-input", req => req.oracleFile = null);
  check("MC04-oracle-hash", "request", "reject-input", req => req.oracleHash = "0".repeat(64));
  check("MC04-oracle-threshold", "request", "reject-input", req => req.T_ref = 179000);

  function swapIds(rows) {
    const first = rows.find(r => r.id === "EARLY");
    const second = rows.find(r => r.id === "FALSE_DENY");
    [first.id, second.id] = [second.id, first.id];
  }
  check("MC04-prepare-swap", "prepared", "reject-pair", p => swapIds(p.mapping));
  check("MC04-file-changed", "beforeVerify", "reject-change", p => p.queries[0] = p.queries[1]);
  check("MC04-map-changed", "beforeVerify", "reject-change", p => swapIds(p.mapping));
  check("MC04-both-swapped", "returned", "reject-change", sample => {
    swapIds(sample.prepared.mapping);
    swapIds(sample.report.rows);
  }, { retainRaw: true });

  const report = (name, expected, change, flags) => check("MC04-" + name, "report", expected, change, flags);
  const reject = (name, change) => report(name, "reject-report", change);
  const row = (r, id) => r.rows.find(x => x.id === id);
  report("control", "accept-mock", () => {});
  reject("version", r => r.schema = "P1-mock-0");
  reject("job", r => r.job = "different");
  reject("missing", r => r.rows = r.rows.filter(x => x.id !== "MOD-03"));
  reject("duplicate", r => r.rows.push(row(r, "EARLY")));
  reject("extra", r => {
    r.rows.push({ ...row(r, "EARLY"), id: "UNKNOWN", number: 5, rawLine: 5 });
    r.raw.push({ ...r.raw[0], number: 5 });
  });
  reject("wrong-line", r => {
    row(r, "EARLY").rawLine = 2;
    row(r, "FALSE_DENY").rawLine = 1;
  });

  function loseTrace(r, id, noPath = false) {
    const result = row(r, id);
    const line = r.raw[result.rawLine - 1];
    r.traces[result.trace] = null;
    result.trace = null;
    result.verdict = noPath ? "FAILED" : "INCONCLUSIVE";
    line.proof = noPath ? "complete" : null;
    if (noPath) line.truth = false;
  }
  report("no-witness", "INCONCLUSIVE", r => loseTrace(r, "OPEN_AT_T"));
  report("no-counterexample", "INCONCLUSIVE", r => loseTrace(r, "MOD-03"));
  report("no-path", "FAILED", r => loseTrace(r, "OPEN_AT_T", true));

  function interrupted(r, error) {
    const result = row(r, "FALSE_DENY");
    Object.assign(r.raw[result.rawLine - 1], { truth: null, proof: null });
    Object.assign(result, { verdict: "INCONCLUSIVE", error });
  }
  for (const error of ["timeout", "unreadable"])
    report(error, "INCONCLUSIVE", r => interrupted(r, error));

  const failure = { retainFailure: "EARLY" };
  const failEarly = r => Object.assign(r.raw[0], { truth: false, proof: null });
  report("contradiction", "reject-report", failEarly, failure);
  report("keep-failure", "FAILED", r => {
    failEarly(r);
    row(r, "EARLY").verdict = "FAILED";
    interrupted(r, "timeout");
  }, failure);

  // MC06 varies only a verifier dependency or the runtime build. All
  // identifiers here (including hashes) stand for mock evidence.
  const { source, job, ...previous } = base.previousEvidence;
  assert.equal(source, "mock");
  assert.equal(job, "mock-house-0");
  assert.deepEqual(previous, {
    mode: "open", oracleHash: base.request.oracleHash, T_ref: 180000,
    modelId: "mock-home", revision: 1, semanticHash: "mock-semantics-A", xmlHash: "mock-xml-A",
    core: "core-A", simulator: "sim-A", adapter: "mock-1", converter: "mock-exporter-1",
    tool: "mock-tool", toolVersion: "1", options: ["complete"], suite: "subset-1", runtime: "build-A",
  });
  for (const [key, value] of Object.entries(previous)) assert.deepEqual(base.request[key], value, key);
  for (const [field, next] of [["adapter", "mock-2"], ["suite", "subset-2"], ["runtime", "build-B"]]) {
    const runtime = field === "runtime";
    check("MC06-" + field, "reuse", runtime ? "retest-runtime" : "reverify-model",
      target => target[field] = next, {
        reusable: [runtime ? "model" : "runtime"],
        recheck: [runtime ? "runtime" : "model"],
        eligibleForActivation: false,
      });
  }
  assert.equal(remaining.size, 0);
}

test("MC02–04 and MC06 isolate each fault, stop phase, expected count and retained evidence", () => {
  checkVariants(cases);
});

test("Control rejects corrupt bindings, raw lines, proof types, states and timing", () => {
  for (const mutate of [
    b => Object.assign(b.prepared.mapping[0], { file: "other.q", part: 2 }),
    b => b.prepared.mapping[0].file = "other.q",
    b => b.prepared.mapping[0].part = 2,
    b => b.prepared.queries[2] = b.prepared.queries[3],
    b => b.report.rows[0].verdict = "FAILED",
    b => { [b.report.raw[0], b.report.raw[1]] = [b.report.raw[1], b.report.raw[0]]; },
    b => { [b.report.rows[0].rawLine, b.report.rows[2].rawLine] = [3, 1]; },
    b => { [b.report.raw[0], b.report.raw[2]] = [b.report.raw[2], b.report.raw[0]]; },
    b => b.report.raw[2].proof = "counterexample",
    b => { [b.report.rows[2].trace, b.report.rows[3].trace] = ["external", "open"]; },
    b => b.report.traces.external[0].after = "010",
    b => b.report.traces.open[1].at--,
  ]) {
    const copy = structuredClone(examples);
    mutate(copy.base);
    assert.throws(() => checkControl(copy), assert.AssertionError);
  }
});

test("Changing the answer or removing the stated fault invalidates the example", () => {
  for (const [name, mutation] of [
    ["MC04-prepare-swap", c => c.expected = "INCONCLUSIVE"],
    ["MC04-no-counterexample", c => c.expected = "FAILED"],
    ["MC04-no-witness", c => c.expected = "accept-mock"],
    ["MC04-no-witness", c => delete c.replace["rows.2.trace"]],
    ["MC04-timeout", c => c.replace["rows.1.error"] = "unreadable"],
    ["MC04-keep-failure", c => delete c.replace["raw.0"]],
    ["MC04-both-swapped", c => c.verifyCalls = 0],
    ["MC06-runtime", c => c.replace.toolVersion = "2"],
    ["MC06-suite", c => c.reusable = ["model"]],
  ]) {
    const copy = structuredClone(cases);
    mutation(copy.find(c => c.id === name));
    assert.throws(() => checkVariants(copy), assert.AssertionError);
  }
});
