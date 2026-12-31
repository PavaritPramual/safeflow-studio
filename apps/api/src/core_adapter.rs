//! Translate the HTTP domain types at the Core boundary. Device effects live in home.rs.
use crate::decision::{Decision, DecisionRequest, DeviceState, HomeCommand, Reference};
use automata_core::{self as core, Outcome};

impl From<Reference> for core::Reference {
    fn from(value: Reference) -> Self {
        Self::new(value.id, value.version)
    }
}

impl From<DecisionRequest> for core::DecisionRequest {
    fn from(req: DecisionRequest) -> Self {
        let mut clocks = core::Clocks::new();
        if let Some(ms) = req.clocks.ac_rest_ms {
            clocks.insert("acRestMs".into(), ms);
        }
        let state = req.state;
        Self {
            model: req.model.into(),
            rules: req.rules.iter().copied().map(Into::into).collect(),
            state: core::home::state(state.window_open, state.ac_on, state.fan_on),
            time_ms: req.time_ms,
            clocks,
            command: match req.command {
                HomeCommand::AcOff => "ac.off",
                HomeCommand::FanOn => "fan.on",
            }
            .into(),
        }
    }
}

fn devices(state: &core::State) -> Option<DeviceState> {
    if state.len() != 3 {
        return None;
    }
    Some(DeviceState {
        window_open: *state.get("windowOpen")?,
        ac_on: *state.get("acOn")?,
        fan_on: *state.get("fanOn")?,
    })
}

pub(crate) fn evaluate(req: DecisionRequest) -> Decision {
    translate(core::decide(req.into()))
}

fn translate(result: core::Decision) -> Decision {
    let outcome = result.outcome();
    let reason_code = result.reason_code.as_str();
    let core::Decision {
        reason,
        rule_id,
        transition_id,
        violated_rule_ids,
        next_state,
        reset,
        ..
    } = result;
    match outcome {
        Outcome::Allow => {
            // Never execute a partial prediction or substitute the current state for missing fields.
            let (Some(transition_id), Some(next_state)) = (
                transition_id.filter(|id| !id.trim().is_empty()),
                next_state.as_ref().and_then(devices),
            ) else {
                return Decision::Invalid {
                    reason_code: "INVALID_CORE_RESPONSE",
                    reason: "Core approval requires a transition and a complete home prediction."
                        .into(),
                    rule_id,
                    transition_id: None,
                };
            };
            Decision::Allow {
                reason_code,
                reason,
                rule_id,
                transition_id,
                next_state,
                violated_rule_ids,
                reset,
            }
        }
        Outcome::Deny => Decision::Deny {
            reason_code,
            reason,
            rule_id,
            transition_id,
            violated_rule_ids,
        },
        Outcome::Invalid => Decision::Invalid {
            reason_code,
            reason,
            rule_id,
            transition_id,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::decision::{Clocks, HOME_MODEL, HOME_RULES};

    fn example() -> DecisionRequest {
        DecisionRequest {
            model: HOME_MODEL,
            rules: HOME_RULES,
            state: DeviceState {
                window_open: true,
                ac_on: true,
                fan_on: false,
            },
            command: HomeCommand::AcOff,
            time_ms: 50,
            clocks: Clocks { ac_rest_ms: None },
        }
    }

    #[test]
    fn unknown_rule_version_fails_closed() {
        let mut req = example();
        req.rules = &[Reference {
            id: "window-ac",
            version: 99,
        }];
        assert!(matches!(evaluate(req), Decision::Invalid {
            reason_code: "RULE_NOT_FOUND", rule_id: Some(id), ..
        } if id == "window-ac"));
    }

    #[test]
    fn elapsed_rest_time_is_forwarded_without_changing_units() {
        let mut req = example();
        req.clocks.ac_rest_ms = Some(51);
        assert!(matches!(
            evaluate(req),
            Decision::Invalid {
                reason_code: "INVALID_CLOCK",
                ..
            }
        ));
        let mut req = example();
        req.clocks.ac_rest_ms = Some(0);
        assert_eq!(
            core::DecisionRequest::from(req).clocks.get("acRestMs"),
            Some(&0)
        );
    }

    #[test]
    fn incomplete_approval_is_invalid_before_device_execution() {
        let valid = core::decide(example().into());
        assert_eq!(valid.outcome(), Outcome::Allow);
        let mut missing_id = valid.clone();
        missing_id.transition_id = None;
        let mut missing_fan = valid.clone();
        missing_fan.next_state.as_mut().unwrap().remove("fanOn");
        let mut extra_field = valid;
        extra_field
            .next_state
            .as_mut()
            .unwrap()
            .insert("ghost".into(), true);
        for invalid in [missing_id, missing_fan, extra_field] {
            assert!(matches!(
                translate(invalid),
                Decision::Invalid {
                    reason_code: "INVALID_CORE_RESPONSE",
                    ..
                }
            ));
        }
    }
}
