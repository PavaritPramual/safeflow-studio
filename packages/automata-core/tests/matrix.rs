//! Separate 0.3.0 regression exercise. Oracle frozen in 18c0d80 before implementation.
mod common;
use automata_core::{Guard, Model, Outcome, ReasonCode, decide_with, home};
use common::{request, state};

// Keep these expectations independent of the rule evaluator.
const CASES: [(&str, &str, ReasonCode, &str); 16] = {
    use ReasonCode::*;
    [
        ("000", "ac.off", NoEnabledTransition, "000"),
        ("000", "fan.on", TransitionAllowed, "001"),
        ("001", "ac.off", NoEnabledTransition, "001"),
        ("001", "fan.on", NoEnabledTransition, "001"),
        ("010", "ac.off", TransitionAllowed, "000"),
        ("010", "fan.on", TransitionAllowed, "011"),
        ("011", "ac.off", TransitionAllowed, "001"),
        ("011", "fan.on", NoEnabledTransition, "011"),
        ("100", "ac.off", NoEnabledTransition, "100"),
        ("100", "fan.on", TransitionAllowed, "101"),
        ("101", "ac.off", NoEnabledTransition, "101"),
        ("101", "fan.on", NoEnabledTransition, "101"),
        ("110", "ac.off", RecoveryAllowed, "100"),
        ("110", "fan.on", PostStateViolation, "110"),
        ("111", "ac.off", RecoveryAllowed, "101"),
        ("111", "fan.on", NoEnabledTransition, "111"),
    ]
};

fn differences(model: &Model) -> Vec<(&'static str, &'static str)> {
    let mut differences = vec![];
    for (bits, command, code, after) in CASES {
        let req = request(bits, command, 0);
        let d = decide_with(model, &home::policy(), &req);
        let expected = if bits == after {
            Outcome::Deny
        } else {
            Outcome::Allow
        };
        if d.reason_code != code
            || d.outcome() != expected
            || d.next_state.is_some() != (expected == Outcome::Allow)
            || d.next_state.as_ref().unwrap_or(&req.state) != &state(after)
        {
            differences.push((bits, command));
        }
    }
    differences
}

#[test]
fn every_state_command_pair_matches_the_reviewed_table() {
    let unique: std::collections::BTreeSet<_> = CASES.iter().map(|r| (r.0, r.1)).collect();
    assert_eq!(unique.len(), 16);
    let model = home::model();
    assert_eq!(differences(&model), []);
    let mut counts = [0, 0];
    for (bits, command, code, after) in CASES {
        let d = decide_with(&model, &home::policy(), &request(bits, command, 0));
        counts[match d.outcome() {
            Outcome::Allow => 0,
            Outcome::Deny => 1,
            Outcome::Invalid => panic!("{bits}/{command}"),
        }] += 1;
        let edge = match (code, command) {
            (ReasonCode::NoEnabledTransition, _) => None,
            (_, "ac.off") => Some("switch-ac-off"),
            _ => Some("switch-fan-on"),
        };
        assert_eq!(d.transition_id.as_deref(), edge);
        assert!(!d.reason.trim().is_empty());
        let violated = bits.starts_with("11");
        assert_eq!(
            d.violated_rule_ids,
            if violated { vec!["window-ac"] } else { vec![] }
        );
        assert_eq!(
            d.rule_id.as_deref(),
            matches!(
                code,
                ReasonCode::RecoveryAllowed | ReasonCode::PostStateViolation
            )
            .then_some("window-ac")
        );
        assert_eq!(
            d.reset,
            if command == "ac.off" && bits != after {
                vec!["acRestMs"]
            } else {
                vec![]
            }
        );
        println!(
            "{bits} {command} {:?} {} {after}",
            d.outcome(),
            d.reason_code.as_str()
        );
    }
    assert_eq!(counts, [7, 9]);
}

#[test]
fn detects_the_disclosed_false_denial() {
    let mut mutant = home::model();
    let mut window_open = mutant.transitions[1].clone();
    window_open.id = "fan-when-window-open".into();
    window_open.guard.push(Guard::Equals {
        field: "windowOpen".into(),
        value: true,
    });
    mutant.transitions.push(window_open);
    // Deliberately require AC on when the window is closed.
    mutant.transitions[1].guard = vec![
        Guard::Equals {
            field: "windowOpen".into(),
            value: false,
        },
        Guard::Equals {
            field: "acOn".into(),
            value: true,
        },
    ];
    for _ in 0..2 {
        home::validate_candidate(&mutant, false).unwrap();
        assert_eq!(differences(&mutant), [("000", "fan.on")]);
        let d = decide_with(&mutant, &home::policy(), &request("000", "fan.on", 0));
        assert_eq!(
            (d.outcome(), d.reason_code),
            (Outcome::Deny, ReasonCode::GuardNotSatisfied)
        );
        assert_eq!(d.transition_id, None);
        assert!(d.reset.is_empty() && d.next_state.is_none());
        mutant.transitions.reverse();
    }
}
