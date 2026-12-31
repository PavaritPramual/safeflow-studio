use crate::{Outcome, ReasonCode, State};

impl ReasonCode {
    /// The outcome is derived, so Allow + PostStateViolation cannot be constructed.
    pub fn outcome(self) -> Outcome {
        use ReasonCode::*;
        match self {
            TransitionAllowed | RecoveryAllowed => Outcome::Allow,
            NoEnabledTransition | GuardNotSatisfied | PostStateViolation => Outcome::Deny,
            ModelNotFound | RuleNotFound | RequiredRuleMissing | InvalidState | InvalidClock
            | UnknownCommand | AmbiguousTransition => Outcome::Invalid,
        }
    }

    pub fn as_str(self) -> &'static str {
        use ReasonCode::*;
        match self {
            TransitionAllowed => "TRANSITION_ALLOWED",
            RecoveryAllowed => "RECOVERY_ALLOWED",
            NoEnabledTransition => "NO_ENABLED_TRANSITION",
            GuardNotSatisfied => "GUARD_NOT_SATISFIED",
            PostStateViolation => "POST_STATE_VIOLATION",
            ModelNotFound => "MODEL_NOT_FOUND",
            RuleNotFound => "RULE_NOT_FOUND",
            RequiredRuleMissing => "REQUIRED_RULE_MISSING",
            InvalidState => "INVALID_STATE",
            InvalidClock => "INVALID_CLOCK",
            UnknownCommand => "UNKNOWN_COMMAND",
            AmbiguousTransition => "AMBIGUOUS_TRANSITION",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decision {
    pub reason_code: ReasonCode,
    pub reason: String,
    pub rule_id: Option<String>,
    pub transition_id: Option<String>,
    /// Violations in the input snapshot, before any proposed update.
    pub violated_rule_ids: Vec<String>,
    /// Only present on allow. The simulator still has to execute the command.
    pub next_state: Option<State>,
    /// Predictions only. Actual resets are based on observed transitions.
    pub reset: Vec<String>,
}

impl Decision {
    pub fn outcome(&self) -> Outcome {
        self.reason_code.outcome()
    }

    pub(crate) fn new(reason_code: ReasonCode, reason: impl Into<String>) -> Self {
        Self {
            reason_code,
            reason: reason.into(),
            rule_id: None,
            transition_id: None,
            violated_rule_ids: Vec::new(),
            next_state: None,
            reset: Vec::new(),
        }
    }
}
