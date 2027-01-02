//! Evidence for the pilot and the separately pinned timed profile. No model selection or run authorization.
use crate::{
    Issue, Model, Outcome, PolicyProfile,
    engine::{HOME, POLICY},
    home,
    model::MAX_MS,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

// Restricted JCS: validated ASCII keys/strings and exact integers. Never sort
// arrays here. Only the definition reader knows which arrays represent sets.
pub(crate) fn canonical_bytes(value: &mut Value) -> Vec<u8> {
    value.sort_all_objects();
    serde_json::to_vec(value).expect("validated JSON value")
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

// Project the evaluator's in-memory model, not a checked-in test case. The
// fixed home profile supplies the adapter registry, unit and decision order.
fn pilot_definition(m: &Model, policy: &PolicyProfile) -> Result<home::Fixture, Issue> {
    home::validate_candidate(m, false)?;
    m.validate(policy)
        .map_err(|(reason, _)| Issue::new(reason.as_str(), "/definition", &m.reference.id))?;
    let mut transitions = Vec::new();
    for (i, t) in m.transitions.iter().enumerate() {
        // Guard IDs are retained in the source document but not in Model.
        // Never silently drop guards or mint IDs for a future guarded pilot.
        if !t.guard.is_empty() {
            return Err(Issue::new(
                "GUARD_IDS_UNAVAILABLE",
                format!("/definition/transitions/{i}/guard"),
                &t.id,
            ));
        }
        transitions.push(json!({
            "id":t.id, "event":t.event, "sourceId":t.source_id, "targetId":t.target_id,
            "guard":[], "update":t.update, "reset":t.reset
        }));
    }
    let locations: Vec<_> = m
        .locations
        .iter()
        .map(|l| {
            json!({
                "id":l.id, "field":l.field, "value":l.value
            })
        })
        .collect();
    let bindings: Vec<_> = home::bindings(false)
        .iter()
        .map(|&(id, device, field, value)| {
            json!({
                "id":id, "deviceId":device, "field":field, "value":value,
                "kind":home::binding_kind(device)
            })
        })
        .collect();
    let clocks: Vec<_> = m
        .clocks
        .iter()
        .map(|id| json!({"id":id,"initialHistory":false}))
        .collect();
    let rules: Vec<_> = m
        .rules
        .iter()
        .map(|r| {
            json!({
                "id":r.reference.id, "revision":r.reference.version, "forbidden":r.forbidden
            })
        })
        .collect();
    let active: Vec<_> = policy.required_rules.iter().map(|r| &r.id).collect();
    let doc = json!({"layout":{}, "definition":{
        "schemaVersion":home::SCHEMA, "profile":home::BASE_PROFILE,
        "model":{"id":m.reference.id,"revision":m.reference.version},
        "timeUnit":"ms","decisionOrder":home::DECISION_ORDER,
        "initial":m.initial_state, "locations":locations, "bindings":bindings, "clocks":clocks,
        "transitions":transitions, "rules":rules, "activeRuleIds":active
    }});
    home::inspect_fixture(&serde_json::to_vec(&doc).expect("pilot JSON"))
}

/// SHA-256 of the exact immutable model and policy used by [crate::decide].
/// Do not use for custom decide_with calls, imported runs or expected fixtures.
pub fn pilot_semantic_hash() -> Result<&'static str, Issue> {
    static HASH: LazyLock<Result<String, Issue>> =
        LazyLock::new(|| pilot_definition(&HOME, &POLICY).map(|fixture| fixture.semantic_hash));
    HASH.as_deref().map_err(Clone::clone)
}

pub const TRACE_SCHEMA: &str = "safeflow.home-trace/1";

/// Explicit projection of a recorded step. There are no arbitrary strings,
/// run identifiers, request credentials or free-form metadata in this format.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TraceStep {
    pub sequence: u64,
    pub evaluated_at: u64,
    pub state_before: Snapshot,
    pub state_after: Snapshot,
    pub action: Action,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Snapshot {
    pub window_open: bool,
    pub ac_on: bool,
    pub fan_on: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    Event {
        event: WindowEvent,
    },
    Command {
        command: Command,
        outcome: Outcome,
        execution: Execution,
        attempt_count: u64,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum WindowEvent {
    #[serde(rename = "window.open")]
    Open,
    #[serde(rename = "window.close")]
    Close,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum Command {
    #[serde(rename = "ac.off")]
    AcOff,
    #[serde(rename = "fan.on")]
    FanOn,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Execution {
    Skipped,
    Applied,
    PredictionMismatch,
}

/// Digest a pilot trace in the supplied order, including its semantic identity.
/// This primitive is not a history validator. Validate sequence, timing and
/// provenance separately before publishing a run. Never sort or renumber steps.
pub fn pilot_trace_digest(steps: &[TraceStep]) -> Result<String, Issue> {
    let semantic_hash = pilot_semantic_hash()?;
    for (i, step) in steps.iter().enumerate() {
        let range_error =
            |field| Issue::new("NUMBER_OUT_OF_RANGE", format!("/entries/{i}/{field}"), "");
        if !(1..=MAX_MS).contains(&step.sequence) {
            return Err(range_error("sequence"));
        }
        if step.evaluated_at > MAX_MS {
            return Err(range_error("evaluatedAt"));
        }
        if let Action::Command { attempt_count, .. } = step.action
            && attempt_count > MAX_MS
        {
            return Err(range_error("action/attemptCount"));
        }
    }
    let mut doc = json!({"schema":TRACE_SCHEMA,"semanticHash":semantic_hash,"entries":steps});
    Ok(sha256(&canonical_bytes(&mut doc)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Guard;

    #[test]
    fn canonical_pilot_bytes_match_the_independent_base() {
        let base = home::inspect_fixture(include_bytes!(
            "../../../docs/experiments/0.3.0/core/models/BASE.json"
        ))
        .unwrap();
        assert_eq!(
            pilot_definition(&HOME, &POLICY).unwrap().canonical,
            base.canonical
        );
    }

    #[test]
    fn same_reference_cannot_hide_changed_or_unrepresentable_semantics() {
        let mut model = home::model();
        model.transitions[0].id = "other-off".into();
        assert_ne!(
            pilot_definition(&model, &POLICY).unwrap().semantic_hash,
            pilot_semantic_hash().unwrap()
        );
        model.transitions[0].guard.push(Guard::Equals {
            field: "fanOn".into(),
            value: true,
        });
        assert_eq!(
            pilot_definition(&model, &POLICY).unwrap_err().code,
            "GUARD_IDS_UNAVAILABLE"
        );
        let mut policy = home::policy();
        policy.required_rules.clear();
        assert_eq!(
            pilot_definition(&HOME, &policy).unwrap_err().code,
            "RULE_SET_MISMATCH"
        );
    }
}

mod timed;
pub use timed::TIMED_TRACE_SCHEMA;
