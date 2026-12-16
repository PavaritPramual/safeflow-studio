use crate::{
    Decision, DecisionRequest, Guard, Model, PolicyProfile, ReasonCode, Rule, State, Transition,
    home,
};
use std::sync::LazyLock;

static HOME: LazyLock<Model> = LazyLock::new(home::model);
static POLICY: LazyLock<PolicyProfile> = LazyLock::new(home::policy);

/// API entry point for the pilot. The API owns conversion to/from its DTOs.
pub fn decide(request: DecisionRequest) -> Decision {
    decide_with(&HOME, &POLICY, &request)
}

/// Evaluate a supplied model against an independently selected policy.
pub fn decide_with(model: &Model, policy: &PolicyProfile, req: &DecisionRequest) -> Decision {
    use ReasonCode::*;
    if req.model != model.reference {
        return Decision::new(ModelNotFound, "Requested model version is unavailable.");
    }
    if let Err((code, reason)) = model.validate(policy) {
        return Decision::new(code, reason);
    }
    for reference in &req.rules {
        if !model.rules.iter().any(|r| r.reference == *reference) {
            let mut result = Decision::new(
                RuleNotFound,
                format!("Unknown rule version for {}.", reference.id),
            );
            result.rule_id = Some(reference.id.clone());
            return result;
        }
    }
    for required in &policy.required_rules {
        if !req.rules.contains(required) {
            let mut result = Decision::new(
                RequiredRuleMissing,
                format!("Missing required rule {}.", required.id),
            );
            result.rule_id = Some(required.id.clone());
            return result;
        }
    }
    if !req.state.keys().eq(model.initial_state.keys()) {
        return Decision::new(
            InvalidState,
            "Snapshot must contain exactly the declared state fields.",
        );
    }
    if req
        .clocks
        .iter()
        .any(|(id, elapsed)| !model.clocks.contains(id) || *elapsed > req.time_ms)
    {
        return Decision::new(
            InvalidClock,
            "Unknown clock or elapsed time exceeds run time.",
        );
    }

    let rules: Vec<_> = model
        .rules
        .iter()
        .filter(|r| req.rules.contains(&r.reference))
        .collect();
    let before: Vec<_> = rules
        .iter()
        .copied()
        .filter(|r| violates(r, &req.state))
        .collect();
    let mut result = match select_transition(model, req) {
        Ok(t) => predict(t, &req.state, &rules, &before),
        Err((code, reason, transition)) => {
            let mut stop = Decision::new(code, reason);
            stop.transition_id = transition.map(|t| t.id.clone());
            stop
        }
    };
    if result.outcome() != crate::Outcome::Invalid {
        result.violated_rule_ids = before.iter().map(|r| r.reference.id.clone()).collect();
    }
    result
}

type SelectionFailure<'a> = (ReasonCode, String, Option<&'a Transition>);

fn select_transition<'a>(
    model: &'a Model,
    req: &DecisionRequest,
) -> Result<&'a Transition, SelectionFailure<'a>> {
    use ReasonCode::*;
    let mut selected = None;
    let mut failed_guard = None;
    let mut target = None;
    for t in model.transitions.iter().filter(|t| t.event == req.command) {
        target = Some(&t.target_id);
        let Some(source) = model.location(&t.source_id) else {
            return Err((InvalidState, "Unknown source location.".into(), None));
        };
        if !source.is_active(&req.state) {
            continue;
        }
        // Resolve Boolean guards first. An unrelated clock must not be required.
        if t.guard.iter().any(
            |g| matches!(g, Guard::Equals {field, value} if req.state.get(field) != Some(value)),
        ) {
            failed_guard.get_or_insert((t, "Device guard not satisfied."));
            continue;
        }
        let mut ready = true;
        for term in &t.guard {
            if let Guard::ClockAtLeast { clock, min_ms } = term {
                let Some(elapsed) = req.clocks.get(clock) else {
                    return Err((
                        InvalidClock,
                        format!("Missing elapsed time for {clock}."),
                        Some(t),
                    ));
                };
                ready &= elapsed >= min_ms;
            }
        }
        if !ready {
            failed_guard = Some((t, "Required rest time has not elapsed."));
        } else if selected.replace(t).is_some() {
            return Err((
                AmbiguousTransition,
                "Multiple enabled transitions.".into(),
                None,
            ));
        }
    }
    if let Some(t) = selected {
        return Ok(t);
    }
    if let Some((t, reason)) = failed_guard {
        return Err((GuardNotSatisfied, reason.into(), Some(t)));
    }
    match target {
        Some(id) => Err((
            NoEnabledTransition,
            format!("Target state {id} is already active."),
            None,
        )),
        None => Err((
            UnknownCommand,
            format!("Unknown command {}.", req.command),
            None,
        )),
    }
}

fn predict(t: &Transition, state: &State, rules: &[&Rule], before: &[&Rule]) -> Decision {
    use ReasonCode::*;
    let mut next = state.clone();
    next.extend(t.update.clone());
    let mut result = if let Some(rule) = rules.iter().find(|r| violates(r, &next)) {
        let mut denied = Decision::new(PostStateViolation, rule.reason.clone());
        denied.rule_id = Some(rule.reference.id.clone());
        denied
    } else {
        let mut allowed = if let Some(rule) = before.first() {
            let mut recovery = Decision::new(RecoveryAllowed, rule.recovery_reason.clone());
            recovery.rule_id = Some(rule.reference.id.clone());
            recovery
        } else {
            Decision::new(
                TransitionAllowed,
                "Command leaves the state within all active rules.",
            )
        };
        allowed.next_state = Some(next);
        allowed.reset = t.reset.clone();
        allowed
    };
    result.transition_id = Some(t.id.clone());
    result
}

fn violates(rule: &Rule, state: &State) -> bool {
    rule.forbidden
        .iter()
        .all(|(field, value)| state.get(field) == Some(value))
}
