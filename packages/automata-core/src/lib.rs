//! Pure, synchronous command evaluation. No simulator calls or wall clock reads.
mod decision;
mod engine;
pub mod evidence;
pub mod home;
mod model;

pub use decision::Decision;
pub use engine::{decide, decide_with};
pub use model::{
    Clocks, DecisionRequest, Guard, Issue, Location, Model, PolicyProfile, Reference, Rule, State,
    Transition,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Allow,
    Deny,
    Invalid,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReasonCode {
    TransitionAllowed,
    RecoveryAllowed,
    NoEnabledTransition,
    GuardNotSatisfied,
    PostStateViolation,
    ModelNotFound,
    RuleNotFound,
    RequiredRuleMissing,
    InvalidState,
    InvalidClock,
    UnknownCommand,
    AmbiguousTransition,
}
pub mod verification;
