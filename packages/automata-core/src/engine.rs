use crate::{
    Decision, DecisionRequest, Guard, Model, PolicyProfile, ReasonCode, Rule, State, Transition,
    home,
};
use std::sync::LazyLock;

pub(crate) static HOME: LazyLock<Model> = LazyLock::new(home::model);
pub(crate) static POLICY: LazyLock<PolicyProfile> = LazyLock::new(home::policy);

/// API entry point for the pilot. The API owns conversion to/from its DTOs.
pub fn decide(request: DecisionRequest) -> Decision {
    decide_with(&HOME, &POLICY, &request)
}

/// Evaluate a supplied model against an independently selected policy.
pub fn decide_with(model: &Model, policy: &PolicyProfile, req: &DecisionRequest) -> Decision {
    evaluate(model, policy, req, &mut Audit::default())
}

#[derive(Default)]
pub(crate) struct Audit<'a> {
    pub before: Option<Vec<String>>,
    pub candidates: Option<Vec<String>>,
    pub active: Vec<&'a Transition>,
    pub failed: Vec<(&'a Transition, &'a Guard)>,
}

pub(crate) fn evaluate<'a>(
    model: &'a Model,
    policy: &PolicyProfile,
    req: &DecisionRequest,
    audit: &mut Audit<'a>,
) -> Decision {
    use ReasonCode::*;
    if req.model != model.reference {
        return Decision::new(ModelNotFound, "Requested model version is unavailable.");
    }
    if let Err((code, reason)) = model.validate(policy) {
        return Decision::new(code, reason);
    }
    // Model validation guarantees every policy reference exists. An additional
    // rule in the model does not grant the caller permission to activate it.
    let mut requested = std::collections::BTreeMap::new();
    for reference in &req.rules {
        if requested.insert(&reference.id, reference).is_some() {
            return Decision::new(RuleNotFound, "Duplicate rule ID in request.");
        }
    }
    for reference in requested.values() {
        if !policy.required_rules.contains(reference) {
            let mut result = Decision::new(
                RuleNotFound,
                format!(
                    "Rule version for {} is not approved by the policy.",
                    reference.id
                ),
            );
            result.rule_id = Some(reference.id.clone());
            return result;
        }
    }
    for required in &policy.required_rules {
        if !requested.contains_key(&required.id) {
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
    if req.time_ms > crate::model::MAX_MS {
        return Decision::new(
            InvalidClock,
            "Run time exceeds the exact millisecond range.",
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

    let mut rules: Vec<_> = model
        .rules
        .iter()
        .filter(|r| requested.contains_key(&r.reference.id))
        .collect();
    rules.sort_by_key(|r| &r.reference.id);
    let before: Vec<_> = rules
        .iter()
        .copied()
        .filter(|r| violates(r, &req.state))
        .collect();
    audit.before = Some(before.iter().map(|r| r.reference.id.clone()).collect());
    let mut result = match select_transition(model, req, audit) {
        Ok(t) => predict(t, &req.state, &rules, &before, audit),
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
    audit: &mut Audit<'a>,
) -> Result<&'a Transition, SelectionFailure<'a>> {
    use ReasonCode::*;
    let mut selected = None;
    let matching = model.transitions.iter().filter(|t| t.event == req.command);
    let mut active_count = 0;
    let mut device_failure = None;
    let mut clock_failure = None;
    for t in matching.clone() {
        let Some(source) = model.location(&t.source_id) else {
            return Err((InvalidState, "Unknown source location.".into(), None));
        };
        if !source.is_active(&req.state) {
            continue;
        }
        active_count += 1;
        // Resolve Boolean guards first. An unrelated clock must not be required.
        audit.active.push(t);
        let start = audit.failed.len();
        for g in &t.guard {
            if matches!(g, Guard::Equals {field, value} if req.state.get(field) != Some(value)) {
                audit.failed.push((t, g));
            }
        }
        if audit.failed.len() != start {
            device_failure = Some(t);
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
                if elapsed < min_ms {
                    audit.failed.push((t, term));
                    ready = false;
                }
            }
        }
        if !ready {
            clock_failure = Some(t);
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
    // With no winner, every transition from an active source failed a guard.
    // Attribute a failure to a particular edge only when there is just one.
    if active_count > 1 {
        let reason = if clock_failure.is_some() {
            "No transition passed all guards. The required rest time has not elapsed."
        } else {
            "No transition from an active source passed its device guards."
        };
        return Err((GuardNotSatisfied, reason.into(), None));
    }
    if let Some(t) = clock_failure {
        return Err((
            GuardNotSatisfied,
            "Required rest time has not elapsed.".into(),
            Some(t),
        ));
    }
    if let Some(t) = device_failure {
        return Err((
            GuardNotSatisfied,
            "Device guard not satisfied.".into(),
            Some(t),
        ));
    }

    let mut targets = matching.map(|t| &t.target_id);
    let Some(id) = targets.next() else {
        return Err((
            UnknownCommand,
            format!("Unknown command {}.", req.command),
            None,
        ));
    };
    let reason = if targets.all(|other| other == id) {
        format!("Target state {id} is already active.")
    } else {
        "No source location for this command is active.".into()
    };
    Err((NoEnabledTransition, reason, None))
}

fn predict(
    t: &Transition,
    state: &State,
    rules: &[&Rule],
    before: &[&Rule],
    audit: &mut Audit,
) -> Decision {
    use ReasonCode::*;
    let mut next = state.clone();
    next.extend(t.update.clone());
    let mut violations = rules.iter().filter(|r| violates(r, &next));
    audit.candidates = Some(violations.clone().map(|r| r.reference.id.clone()).collect());
    let mut result = if let Some(rule) = violations.next() {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Reference;

    #[test]
    fn ce17_post_state_collects_both_violations_without_using_a_denied_prediction() {
        let mut model = home::model();
        let mut policy = home::policy();
        let mut waf = model.rules[0].clone();
        waf.reference = Reference::new("waf", 1);
        waf.forbidden.insert("fanOn".into(), true);
        policy.required_rules.push(waf.reference.clone());
        model.rules.push(waf);
        let req = DecisionRequest {
            model: model.reference.clone(),
            rules: policy.required_rules.clone(),
            state: home::state(true, true, false),
            time_ms: 0,
            clocks: Default::default(),
            command: "fan.on".into(),
        };
        for _ in 0..2 {
            model.rules.reverse();
            let mut audit = Audit::default();
            let rejected = evaluate(&model, &policy, &req, &mut audit);
            assert_eq!(rejected.reason_code, ReasonCode::PostStateViolation);
            assert_eq!(audit.before.unwrap(), ["window-ac"]);
            assert_eq!(audit.candidates.unwrap(), ["waf", "window-ac"]);
            assert!(rejected.next_state.is_none() && rejected.reset.is_empty());
        }
    }
}
