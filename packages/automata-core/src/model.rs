use crate::ReasonCode;
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const MAX_MS: u64 = 9_007_199_254_740_991;

pub type State = BTreeMap<String, bool>;
/// Elapsed milliseconds, not shutdown timestamps.
pub type Clocks = BTreeMap<String, u64>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reference {
    pub id: String,
    pub version: u32,
}

impl Reference {
    pub fn new(id: &str, version: u32) -> Self {
        Self {
            id: id.into(),
            version,
        }
    }
}

#[derive(Debug, Clone)]
pub struct DecisionRequest {
    pub model: Reference,
    pub rules: Vec<Reference>,
    pub state: State,
    pub time_ms: u64,
    pub clocks: Clocks,
    pub command: String,
}

#[derive(Debug, Clone)]
pub struct PolicyProfile {
    pub model: Reference,
    pub required_rules: Vec<Reference>,
}

#[derive(Debug, Clone)]
pub struct Rule {
    pub reference: Reference,
    /// A conjunction of facts. All must match for this rule to be violated.
    pub forbidden: State,
    pub reason: String,
    pub recovery_reason: String,
}

#[derive(Debug, Clone)]
pub struct Location {
    pub id: String,
    pub field: String,
    pub value: bool,
}

impl Location {
    pub fn new(id: &str, field: &str, value: bool) -> Self {
        Self {
            id: id.into(),
            field: field.into(),
            value,
        }
    }

    pub fn is_active(&self, state: &State) -> bool {
        state.get(&self.field) == Some(&self.value)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Guard {
    Equals { field: String, value: bool },
    ClockAtLeast { clock: String, min_ms: u64 },
}

#[derive(Debug, Clone)]
pub struct Transition {
    pub id: String,
    pub source_id: String,
    pub target_id: String,
    pub event: String,
    /// All terms must hold. An empty list means true.
    pub guard: Vec<Guard>,
    pub update: State,
    pub reset: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct Model {
    pub reference: Reference,
    pub initial_state: State,
    pub locations: Vec<Location>,
    pub clocks: Vec<String>,
    pub transitions: Vec<Transition>,
    pub rules: Vec<Rule>,
}

fn unique_names<'a>(names: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = BTreeSet::new();
    names
        .into_iter()
        .all(|id| !id.trim().is_empty() && seen.insert(id))
}

type Problem = (ReasonCode, &'static str);

impl Model {
    pub fn location(&self, id: &str) -> Option<&Location> {
        self.locations.iter().find(|loc| loc.id == id)
    }

    pub fn validate(&self, policy: &PolicyProfile) -> Result<(), Problem> {
        self.validate_structure(policy)?;
        self.validate_edges()
            .map_err(|issue| (issue.reason, issue.message()))
    }

    pub(crate) fn validate_structure(&self, policy: &PolicyProfile) -> Result<(), Problem> {
        use ReasonCode::*;
        if self.reference != policy.model || self.reference.id.trim().is_empty() {
            return Err((ModelNotFound, "Model does not match the policy profile."));
        }
        if !unique_names(self.rules.iter().map(|r| r.reference.id.as_str()))
            || !unique_names(policy.required_rules.iter().map(|r| r.id.as_str()))
        {
            return Err((RuleNotFound, "Rule IDs must be nonempty and unique."));
        }
        for required in &policy.required_rules {
            if !self.rules.iter().any(|r| r.reference == *required) {
                return Err((RequiredRuleMissing, "Model lacks a required rule version."));
            }
        }
        for rule in &self.rules {
            if rule.forbidden.is_empty()
                || rule
                    .forbidden
                    .keys()
                    .any(|k| !self.initial_state.contains_key(k))
            {
                return Err((InvalidState, "Rule must reference declared state fields."));
            }
            if rule.reason.trim().is_empty() {
                return Err((InvalidState, "Rule reason must not be blank."));
            }
            if rule.recovery_reason.trim().is_empty() {
                return Err((InvalidState, "Rule recovery reason must not be blank."));
            }
        }
        if self.initial_state.is_empty()
            || !unique_names(self.initial_state.keys().map(String::as_str))
            || !unique_names(self.locations.iter().map(|l| l.id.as_str()))
            || self
                .locations
                .iter()
                .any(|l| !self.initial_state.contains_key(&l.field))
        {
            return Err((InvalidState, "Invalid field or location ID."));
        }
        for field in self.initial_state.keys() {
            for value in [false, true] {
                if self
                    .locations
                    .iter()
                    .filter(|l| l.field == *field && l.value == value)
                    .count()
                    != 1
                {
                    return Err((
                        InvalidState,
                        "Each Boolean value needs exactly one location.",
                    ));
                }
            }
        }
        if !unique_names(self.clocks.iter().map(String::as_str)) {
            return Err((InvalidClock, "Clock IDs must be nonempty and unique."));
        }
        if !unique_names(self.transitions.iter().map(|t| t.id.as_str())) {
            return Err((
                AmbiguousTransition,
                "Transition IDs must be nonempty and unique.",
            ));
        }

        Ok(())
    }

    // Boolean facts include the source. All lower clock bounds can hold together.
    pub(crate) fn validate_edges(&self) -> Result<(), Issue> {
        let mut conditions: Vec<(&str, State)> = Vec::new();
        for (i, t) in self.transitions.iter().enumerate() {
            let fail = |field: &str, code, reason| Issue {
                reason,
                ..Issue::new(code, format!("/definition/transitions/{i}/{field}"), &t.id)
            };
            use ReasonCode::*;
            if t.event.trim().is_empty() {
                return Err(fail("event", "UNKNOWN_COMMAND", UnknownCommand));
            }
            let source = self
                .location(&t.source_id)
                .ok_or_else(|| fail("sourceId", "UNKNOWN_SOURCE", InvalidState))?;
            let target = self
                .location(&t.target_id)
                .ok_or_else(|| fail("targetId", "UNKNOWN_TARGET", InvalidState))?;
            if source.field != target.field || source.value == target.value {
                return Err(fail("targetId", "SOURCE_TARGET_MISMATCH", InvalidState));
            }
            if t.update.len() > 1 {
                return Err(fail("update", "MULTI_FIELD_UPDATE", InvalidState));
            }
            if !target.is_active(&t.update) {
                return Err(fail("update", "INVALID_UPDATE", InvalidState));
            }
            if !unique_names(t.reset.iter().map(String::as_str)) {
                return Err(fail("reset", "DUPLICATE_RESET", InvalidClock));
            }
            if t.reset.iter().any(|c| !self.clocks.contains(c)) {
                return Err(fail("reset", "INVALID_CLOCK", InvalidClock));
            }
            let mut facts = State::from([(source.field.clone(), source.value)]);
            for term in &t.guard {
                match term {
                    Guard::Equals { field, value } => {
                        if !self.initial_state.contains_key(field)
                            || facts
                                .insert(field.clone(), *value)
                                .is_some_and(|v| v != *value)
                        {
                            return Err(fail("guard", "CONTRADICTORY_GUARD", InvalidState));
                        }
                    }
                    Guard::ClockAtLeast { clock, min_ms } => {
                        if !self.clocks.contains(clock) {
                            return Err(fail("guard", "INVALID_CLOCK", InvalidClock));
                        }
                        if *min_ms > MAX_MS {
                            return Err(fail("guard", "NUMBER_OUT_OF_RANGE", InvalidClock));
                        }
                    }
                }
            }
            for (j, (event, earlier)) in conditions.iter().enumerate() {
                if *event == t.event
                    && earlier
                        .iter()
                        .all(|(k, v)| facts.get(k).is_none_or(|x| x == v))
                {
                    let mut issue = fail("guard", "AMBIGUOUS_TRANSITION", AmbiguousTransition);
                    issue
                        .related_paths
                        .push(format!("/definition/transitions/{j}/guard"));
                    return Err(issue);
                }
            }
            conditions.push((&t.event, facts));
        }
        Ok(())
    }
}

/// Registration failure at the original input position, before canonical ordering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
    pub path: String,
    pub element_id: String,
    pub code: &'static str,
    pub related_paths: Vec<String>,
    reason: ReasonCode,
}

impl Issue {
    // Preserve v1 decision text while the registration API exposes structured issues.
    fn message(&self) -> &'static str {
        match self.code {
            "UNKNOWN_COMMAND" => "A transition must name its command.",
            "UNKNOWN_SOURCE" => "Unknown source location.",
            "UNKNOWN_TARGET" => "Unknown target location.",
            "SOURCE_TARGET_MISMATCH" | "INVALID_UPDATE" | "MULTI_FIELD_UPDATE" => {
                "Update must switch only the target device to its declared value."
            }
            "DUPLICATE_RESET" | "INVALID_CLOCK" if self.path.ends_with("/reset") => {
                "Unknown or repeated reset clock."
            }
            "INVALID_CLOCK" => "Unknown guard clock.",
            "NUMBER_OUT_OF_RANGE" => "Clock threshold exceeds the exact millisecond range.",
            "CONTRADICTORY_GUARD" => "Unknown or contradictory guard condition.",
            "AMBIGUOUS_TRANSITION" => "Two transitions can accept the same command.",
            _ => self.code,
        }
    }

    pub(crate) fn new(code: &'static str, path: impl Into<String>, id: &str) -> Self {
        Self {
            code,
            path: path.into(),
            element_id: id.into(),
            related_paths: vec![],
            reason: ReasonCode::InvalidState,
        }
    }
}
