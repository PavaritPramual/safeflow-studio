//! J1 timed profile. An immutable, independently pinned definition owns all IDs.
use super::fixture::{self, Fixture, GuardNames};
use crate::{
    Clocks, DecisionRequest, Issue, Model, Outcome, PolicyProfile, ReasonCode, Reference, State,
    engine,
};
use serde::{Deserialize, Serialize};

#[derive(Debug)]
pub struct TimedHome {
    fixture: Fixture,
    names: GuardNames,
    policy: PolicyProfile,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimedInput {
    pub state: State,
    pub now_ms: u64,
    pub clocks: Clocks,
    pub command: String,
    pub active_rule_ids: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Diagnostic {
    pub path: String,
    pub code: &'static str,
}

/// Prediction only. Runtime supplies appliedTransitionId and confirmedReset.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimedDecision {
    pub outcome: Outcome,
    pub reason_code: &'static str,
    pub reason: String,
    pub evaluated_transition_id: Option<String>,
    pub related_transition_ids: Vec<String>,
    pub failed_guard_ids: Option<Vec<String>>,
    pub violated_before: Option<Vec<String>>,
    pub related_rule_ids: Vec<String>,
    pub candidate_violations: Option<Vec<String>>,
    pub predicted_state: Option<State>,
    pub proposed_reset: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagnostic: Option<Diagnostic>,
}

impl TimedHome {
    /// Supply the pinned semantic hash from trusted run configuration, never a request.
    pub fn load(bytes: &[u8], expected_hash: &str) -> Result<Self, Issue> {
        let (fixture, names) = fixture::inspect(bytes, true)?;
        if fixture.semantic_hash != expected_hash {
            return Err(Issue::new(
                "SEMANTIC_HASH_MISMATCH",
                "/definition",
                "smart-home",
            ));
        }
        let policy = PolicyProfile {
            model: Reference::new("smart-home", 3),
            ..super::policy()
        };
        Ok(Self {
            fixture,
            names,
            policy,
        })
    }
    pub fn canonical(&self) -> &[u8] {
        &self.fixture.canonical
    }
    pub fn semantic_hash(&self) -> &str {
        &self.fixture.semantic_hash
    }
    pub fn model(&self) -> &Model {
        &self.fixture.model
    }
    /// Pairs for the XML mapping, keyed by edge and guard ID, never array offsets.
    pub fn guards(&self, transition: &str) -> Option<&[(String, crate::Guard)]> {
        self.names.get(transition).map(Vec::as_slice)
    }

    pub fn decide(&self, input: TimedInput) -> TimedDecision {
        let request = DecisionRequest {
            state: input.state,
            time_ms: input.now_ms,
            command: input.command,
            clocks: input.clocks,
            model: self.policy.model.clone(),
            rules: input
                .active_rule_ids
                .iter()
                .map(|id| Reference::new(id, 1))
                .collect(),
        };
        let mut audit = engine::Audit::default();
        let result = engine::evaluate(self.model(), &self.policy, &request, &mut audit);
        let reason_code = result.reason_code.as_str();
        let outcome = result.outcome();
        let diagnostic = (outcome == Outcome::Invalid).then(|| {
            let path = match result.reason_code {
                ReasonCode::InvalidClock if request.time_ms > crate::model::MAX_MS => {
                    "/input/nowMs".into()
                }
                ReasonCode::InvalidClock => {
                    let id = request
                        .clocks
                        .keys()
                        .find(|k| k.as_str() != "acRestMs")
                        .map_or("acRestMs", String::as_str);
                    format!("/input/clocks/{}", id.replace('~', "~0").replace('/', "~1"))
                }
                ReasonCode::InvalidState => "/input/state".into(),
                ReasonCode::UnknownCommand => "/input/command".into(),
                _ => "/input/activeRuleIds".into(),
            };
            Diagnostic {
                path,
                code: reason_code,
            }
        });
        let failed_guard_ids = (!audit.active.is_empty()).then(|| {
            let mut ids = Vec::new();
            for edge in &audit.active {
                for (id, term) in &self.names[&edge.id] {
                    if audit
                        .failed
                        .iter()
                        .any(|(t, g)| t.id == edge.id && *g == term)
                    {
                        ids.push(id.clone());
                    }
                }
            }
            ids.sort();
            ids
        });
        let mut related_rule_ids: Vec<_> = audit
            .before
            .iter()
            .flatten()
            .chain(audit.candidates.iter().flatten())
            .cloned()
            .collect();
        related_rule_ids.sort();
        related_rule_ids.dedup();
        TimedDecision {
            outcome,
            reason_code,
            reason: result.reason,
            evaluated_transition_id: result.transition_id,
            related_transition_ids: audit.active.iter().map(|t| t.id.clone()).collect(),
            failed_guard_ids,
            violated_before: audit.before,
            related_rule_ids,
            candidate_violations: audit.candidates,
            predicted_state: result.next_state,
            proposed_reset: result.reset,
            diagnostic,
        }
    }
}
