import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseJson, readJson } from "./strict-json.mjs";

const policy = readJson("policy.json");
// Independent P1 pin, provisional until J1. Only ASCII keys and safe integers
// occur in this policy. This is not a general canonicalization library.
const pinned = "a1d213e8f5566708c3254a55c34626ad6ebc4cb1240e19f1f9d2c36e8b828ce4";

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value === "number") assert.ok(Number.isSafeInteger(value));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])]));
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(sorted(value))).digest("hex");
}

test("P* remains fixed independently of candidate and mock request", () => {
  const { request } = readJson("verification-examples.json").base;
  assert.equal(policy.T_ref, 180000);
  assert.equal(digest(policy), pinned);
  assert.equal(request.oracleFile, "policy.json");
  assert.equal(request.oracleHash, pinned);
  assert.equal(request.T_ref, policy.T_ref);
});

test("Whitespace and object key order preserve the pin. Policy edits change it", () => {
  const rekeyed = Object.fromEntries(Object.entries(policy).reverse());
  assert.equal(digest(parseJson(JSON.stringify(rekeyed, null, 4))), pinned);
  assert.notEqual(digest({ ...policy, T_ref: 179000 }), pinned);
  assert.notEqual(digest({ ...policy, bits: ["A", "W", "F"] }), pinned);
  const missingGuard = structuredClone(policy);
  delete missingGuard.commands["ac.on"].requires.W;
  assert.notEqual(digest(missingGuard), pinned);
});

test("Reject duplicate keys before materialization, including escaped names", () => {
  for (const text of [
    '{"T_ref":179000,"T_ref":180000}',
    '{"T_ref":179000,"T\\u005fref":180000}',
    '{"steps":[{"after":"110", "after" : "100"}]}',
    '{"a":{"x":1},"a":{"x":2}}',
  ]) assert.throws(() => parseJson(text), /Duplicate JSON key/);
  const distinct = [{ a: '}"a":{' }, { a: { a: true } }];
  assert.deepEqual(parseJson(JSON.stringify(distinct)), distinct);
  assert.throws(() => parseJson('{"a":1,}'), SyntaxError);
});
