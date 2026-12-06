import assert from "node:assert/strict";
import test from "node:test";
import { decide, type DecisionRequest, type Model } from "../src/index.ts";
import { homeModel, homeRuleReferences, type HomeFacts } from "../src/models/home.ts";

const violated: HomeFacts = { windowOpen: true, acOn: true, fanOn: false };
const recovered: HomeFacts = { ...violated, acOn: false };
const baseRequest: DecisionRequest<HomeFacts> = {
  model: homeModel.reference, rules: homeRuleReferences, state: violated, timeMs: 25, command: "ac.off",
};

test("H1: closing the AC restores the rule without changing the input state", () => {
  const result = decide([homeModel], baseRequest);
  assert.equal(result.outcome, "allow");
  assert.equal(result.ruleId, "window-ac");
  assert.equal(result.transitionId, "switch-ac-off");
  assert.deepEqual(result.nextState, recovered);
  assert.equal(violated.acOn, true);
});

test("H2/H4: repeated fan proposals leave the original rule violated", () => {
  for (const timeMs of [25, 26]) {
    const result = decide([homeModel], { ...baseRequest, timeMs, command: "fan.on" });
    assert.equal(result.outcome, "deny");
    assert.match(result.reason, /remain on while the window is open/);
    assert.equal(result.ruleId, "window-ac");
    assert.equal(result.transitionId, "switch-fan-on");
    assert.deepEqual(result.violatedRuleIds, ["window-ac"]);
    assert.equal(violated.fanOn, false);
  }
});

test("H3: the same fan proposal is valid when the AC is off", () => {
  const result = decide([homeModel], { ...baseRequest, state: recovered, command: "fan.on" });
  assert.equal(result.outcome, "allow");
  assert.deepEqual(result.nextState, { ...recovered, fanOn: true });
});

test("rejects unavailable versions, invalid time and ambiguous transitions", () => {
  const unknownRule = decide([homeModel], { ...baseRequest, rules: [{ id: "window-ac", version: 2 }] });
  assert.deepEqual(unknownRule, { outcome: "invalid", reason: "The requested rule version is unavailable." });
  assert.equal(decide([homeModel], { ...baseRequest, model: { id: "smart-home", version: 2 } }).outcome, "invalid");
  assert.equal(decide([homeModel], { ...baseRequest, timeMs: -1 }).outcome, "invalid");
  const transitions = [...homeModel.transitions, {
    id: "duplicate-ac-off", command: "ac.off", when: { acOn: true }, assign: { acOn: false },
  }];
  assert.equal(decide([{ ...homeModel, transitions }], baseRequest).outcome, "invalid");
  assert.equal(decide([homeModel], { ...baseRequest, state: recovered }).outcome, "deny");
});

test("accepts a booking model through the same entry point", () => {
  const room: Model<{ booked: boolean }> = {
    reference: { id: "room-booking", version: 1 },
    initialState: { booked: false },
    transitions: [{ id: "reserve-room", command: "room.reserve", when: { booked: false }, assign: { booked: true } }],
    rules: [],
  };
  const result = decide([room], {
    model: room.reference, rules: [], state: room.initialState, timeMs: 0, command: "room.reserve",
  });
  assert.equal(result.outcome, "allow");
  assert.deepEqual(result.nextState, { booked: true });
});
