export type HomeState = Readonly<{
  windowOpen: boolean;
  acOn: boolean;
  fanOn: boolean;
  timeMs: number;
}>;

export type WindowEvent = { type: "window.open" | "window.close" };

export type RuleReference = { id: string; version: number };

export type DecisionRequest = {
  model: RuleReference;
  rules: readonly RuleReference[];
  state: HomeState;
  command: "ac.off" | "fan.on";
};

export type DecisionResult =
  | { outcome: "allow" | "deny"; reason: string; ruleId: string; transitionId?: string }
  | { outcome: "invalid"; reason: string };
