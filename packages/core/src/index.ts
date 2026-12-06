export type Facts = Readonly<Record<string, boolean>>;
export type Reference = Readonly<{ id: string; version: number }>;

type Transition<S extends Facts> = Readonly<{
  id: string;
  command: string;
  when: Partial<S>;
  assign: Partial<S>;
}>;

type Rule<S extends Facts> = Readonly<{
  reference: Reference;
  forbidden: Partial<S>;
  reason: string;
  recoveryReason: string;
}>;

export type Model<S extends Facts> = Readonly<{
  reference: Reference;
  initialState: S;
  transitions: readonly Transition<S>[];
  rules: readonly Rule<S>[];
}>;

export type DecisionRequest<S extends Facts> = Readonly<{
  model: Reference;
  rules: readonly Reference[];
  state: S;
  timeMs: number;
  command: string;
}>;

export type Decision<S extends Facts> =
  | { outcome: "allow"; reason: string; ruleId?: string; transitionId: string; nextState: S }
  | { outcome: "deny"; reason: string; ruleId?: string; transitionId?: string; violatedRuleIds: string[] }
  | { outcome: "invalid"; reason: string };

function sameReference(left: Reference, right: Reference) {
  return left.id === right.id && left.version === right.version;
}

function matches<S extends Facts>(state: S, terms: Partial<S>) {
  return Object.entries(terms).every(([key, expected]) => state[key] === expected);
}

export function decide<S extends Facts>(models: readonly Model<S>[], request: DecisionRequest<S>): Decision<S> {
  const model = models.find(({ reference }) => sameReference(reference, request.model));
  if (!model) return { outcome: "invalid", reason: "The requested model version is unavailable." };

  const rules: Rule<S>[] = [];
  for (const reference of request.rules) {
    const rule = model.rules.find((candidate) => sameReference(candidate.reference, reference));
    if (!rule) return { outcome: "invalid", reason: "The requested rule version is unavailable." };
    rules.push(rule);
  }

  if (!Number.isSafeInteger(request.timeMs) || request.timeMs < 0 ||
      Object.keys(model.initialState).some((key) => typeof request.state[key] !== "boolean")) {
    return { outcome: "invalid", reason: "The state or simulation time is invalid." };
  }

  const candidates = model.transitions.filter(({ command }) => command === request.command);
  if (candidates.length === 0) return { outcome: "invalid", reason: "The command is unknown to the model." };

  const enabled = candidates.filter(({ when }) => matches(request.state, when));
  if (enabled.length > 1) return { outcome: "invalid", reason: "More than one transition matches the command." };
  const violatedBefore = rules.filter(({ forbidden }) => matches(request.state, forbidden));
  const violatedRuleIds = violatedBefore.map(({ reference }) => reference.id);
  const [transition] = enabled;
  if (!transition) {
    return { outcome: "deny", reason: "No transition is enabled in the current state.", violatedRuleIds };
  }

  const nextState = { ...request.state, ...transition.assign };
  const violatedAfter = rules.find(({ forbidden }) => matches(nextState, forbidden));
  if (violatedAfter) {
    return {
      outcome: "deny",
      reason: violatedAfter.reason,
      ruleId: violatedAfter.reference.id,
      transitionId: transition.id,
      violatedRuleIds,
    };
  }

  const [recoveredRule] = violatedBefore;
  return {
    outcome: "allow",
    reason: recoveredRule?.recoveryReason ?? "The command leaves the state within the active rules.",
    ...(recoveredRule ? { ruleId: recoveredRule.reference.id } : {}),
    transitionId: transition.id,
    nextState,
  };
}
