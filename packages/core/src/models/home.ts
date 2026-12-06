import type { Model } from '../index.ts';

export type HomeFacts = Readonly<{ windowOpen: boolean; acOn: boolean; fanOn: boolean }>;

export const homeModel: Model<HomeFacts> = {
  reference: { id: "smart-home", version: 1 },
  initialState: { windowOpen: false, acOn: true, fanOn: false },
  transitions: [
    { id: "switch-ac-off", command: "ac.off", when: { acOn: true }, assign: { acOn: false } },
    { id: "switch-fan-on", command: "fan.on", when: { fanOn: false }, assign: { fanOn: true } },
  ],
  rules: [{
    reference: { id: "window-ac", version: 1 },
    forbidden: { windowOpen: true, acOn: true },
    reason: "The air conditioner would remain on while the window is open.",
    recoveryReason: "Switching off the air conditioner restores the rule.",
  }],
};

export const homeRuleReferences = homeModel.rules.map(({ reference }) => reference);
