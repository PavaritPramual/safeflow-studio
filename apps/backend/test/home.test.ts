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

test("H1–H4 run through the real core and preserve ordered histories across resets", async (t) => {
  let now = 100;
  const app = createApp(() => now);
  t.after(() => app.close());

  async function resetAndOpen() {
    const reset = await app.inject({ method: "POST", url: "/api/v1/home/reset" });
    assert.equal(reset.statusCode, 200);
    const { runId, state } = reset.json();
    assert.deepEqual(state, { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 });
    now += 25;
    const opened = await app.inject({ method: "POST", url: "/api/v1/home/events", payload: { type: "window.open" } });
    assert.equal(opened.statusCode, 200);
    assert.deepEqual(opened.json(), { ...state, windowOpen: true, timeMs: 25 });
    return runId;
  }

  async function propose(command: string) {
    const reply = await app.inject({ method: "POST", url: "/api/v1/home/commands", payload: { command } });
    assert.equal(reply.statusCode, 200);
    const record = reply.json();
    assert.deepEqual((await app.inject("/api/v1/home/state")).json(), record.stateAfter);
    return record;
  }

  const firstRun = await resetAndOpen();
  const off = await propose("ac.off");
  assert.equal(off.runId, firstRun);
  assert.equal(off.outcome, "allow");
  assert.equal(off.ruleId, "window-ac");
  assert.deepEqual(off.stateAfter, { windowOpen: true, acOn: false, fanOn: false, timeMs: 25 });

  const secondRun = await resetAndOpen();
  assert.notEqual(firstRun, secondRun);
  for (const sequence of [2, 3]) {
    const denied = await propose("fan.on");
    assert.equal(denied.sequence, sequence);
    assert.equal(denied.outcome, "deny");
    assert.match(denied.reason, /remain on while the window is open/);
    assert.deepEqual(denied.stateBefore, off.stateBefore);
    assert.deepEqual(denied.stateAfter, denied.stateBefore);
    assert.deepEqual(denied.violatedRuleIds, ["window-ac"]);
  }

  const thirdRun = await resetAndOpen();
  await propose("ac.off");
  const fan = await propose("fan.on");
  assert.equal(fan.runId, thirdRun);
  assert.equal(fan.outcome, "allow");
  assert.deepEqual(fan.stateAfter, { windowOpen: true, acOn: false, fanOn: true, timeMs: 25 });

  const oldHistory = (await app.inject("/api/v1/home/runs/" + secondRun)).json();
  assert.deepEqual(oldHistory.entries.map((entry: { sequence: number; source: string; outcome?: string }) => [
    entry.sequence, entry.source, entry.outcome,
  ]), [[1, "external-event", undefined], [2, "controlled-command", "deny"], [3, "controlled-command", "deny"]]);
  assert.deepEqual(oldHistory.entries.at(-1).violatedRuleIds, ["window-ac"]);
  assert.equal((await app.inject("/api/v1/home/runs/missing")).statusCode, 404);
});

test("bad payloads and unavailable rule versions never change simulator state", async (t) => {
  const app = createApp(() => 0, [{ id: "window-ac", version: 2 }]);
  t.after(() => app.close());
  const { runId, state } = (await app.inject({ method: "POST", url: "/api/v1/home/reset" })).json();

  for (const payload of [{}, { command: "ac.on" }, { command: ["ac.off"] }, { command: "ac.off", rules: [] }]) {
    const reply = await app.inject({ method: "POST", url: "/api/v1/home/commands", payload });
    assert.equal(reply.statusCode, 400);
  }

  const reply = await app.inject({ method: "POST", url: "/api/v1/home/commands", payload: { command: "ac.off" } });
  assert.equal(reply.statusCode, 500);
  assert.equal(reply.json().outcome, "invalid");
  assert.match(reply.json().reason, /rule version is unavailable/);
  assert.deepEqual((await app.inject("/api/v1/home/state")).json(), state);
  const history = (await app.inject("/api/v1/home/runs/" + runId)).json();
  assert.equal(history.entries.length, 1);
  assert.equal(history.entries[0].outcome, "invalid");
});
