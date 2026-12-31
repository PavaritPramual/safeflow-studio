import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createApp } from "../src/home.ts";
import type { DecisionRequest, DecisionResult } from "../../../packages/contracts/home.ts";

test("reports initial state and applies external window events", async (t) => {
  let now = 100;
  const app = createApp(() => now);
  t.after(() => app.close());
  const initial = (await app.inject("/api/v1/home/state")).json();
  assert.deepEqual(initial, { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 });

  now = 125;
  const opened = await app.inject({ method: "POST", url: "/api/v1/home/events", payload: { type: "window.open" } });
  assert.equal(opened.statusCode, 200);
  assert.deepEqual(opened.json(), { ...initial, windowOpen: true, timeMs: 25 });
  assert.deepEqual((await app.inject("/api/v1/home/state")).json(), opened.json());

  for (const payload of [{}, { type: "ac.off" }, { type: ["window.close"] }, { type: "window.close", acOn: false }]) {
    const rejected = await app.inject({ method: "POST", url: "/api/v1/home/events", payload });
    assert.equal(rejected.statusCode, 400);
    assert.deepEqual((await app.inject("/api/v1/home/state")).json(), opened.json());
  }

  now = 150;
  const closed = await app.inject({ method: "POST", url: "/api/v1/home/events", payload: { type: "window.close" } });
  assert.equal(closed.statusCode, 200);
  assert.deepEqual(closed.json(), { ...initial, timeMs: 50 });
  assert.deepEqual((await app.inject("/api/v1/home/state")).json(), closed.json());
});

test("handoff examples share a snapshot produced by the simulator", async (t) => {
  let now = 0;
  const app = createApp(() => now);
  t.after(() => app.close());
  now = 25;
  const opened = await app.inject({ method: "POST", url: "/api/v1/home/events", payload: { type: "window.open" } });
  const examples: { request: DecisionRequest; expected: DecisionResult }[] =
    JSON.parse(readFileSync(new URL("../../../packages/contracts/window-open.json", import.meta.url), "utf8"));
  assert.deepEqual(examples.map(({ request, expected }) => [request.command, expected.outcome]), [
    ["ac.off", "allow"], ["fan.on", "deny"],
  ]);
  for (const { request } of examples) assert.deepEqual(request.state, opened.json());
});

test("unversioned home endpoints return 404", async (t) => {
  const app = createApp();
  t.after(() => app.close());
  assert.equal((await app.inject("/home/state")).statusCode, 404);
  const response = await app.inject({ method: "POST", url: "/home/events", payload: { type: "window.open" } });
  assert.equal(response.statusCode, 404);
});
