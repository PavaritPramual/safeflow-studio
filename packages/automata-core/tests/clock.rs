//! Test-only model: the production home command set excludes ac.on.
mod common;
use automata_core::{Guard, Model, ReasonCode::*, State, Transition, decide, decide_with, home};
use common::{request, state};

fn timed_model() -> Model {
    let mut model = home::model();
    model.transitions.push(Transition {
        id: "switch-ac-on".into(),
        event: "ac.on".into(),
        source_id: "ac-off".into(),
        target_id: "ac-on".into(),
        guard: vec![
            Guard::Equals {
                field: "windowOpen".into(),
                value: false,
            },
            Guard::ClockAtLeast {
                clock: "acRestMs".into(),
                min_ms: 180_000,
            },
        ],
        update: State::from([("acOn".into(), true)]),
        reset: vec![],
    });
    model
}

#[test]
fn equal_time_and_devices_different_histories() {
    let model = timed_model();
    for (off_time, expected) in [
        (20_001, GuardNotSatisfied),
        (20_000, TransitionAllowed),
        (19_999, TransitionAllowed),
    ] {
        let mut req = request("000", "ac.on", 200_000);
        req.clocks.insert("acRestMs".into(), req.time_ms - off_time);
        let d = decide_with(&model, &home::policy(), &req);
        assert_eq!(d.reason_code, expected);
        assert_eq!(
            d.next_state,
            (expected == TransitionAllowed).then(|| state("010"))
        );
        assert!(d.reset.is_empty());
    }
}

#[test]
fn missing_or_impossible_history_is_invalid() {
    let model = timed_model();
    for elapsed in [None, Some(200_001)] {
        let mut req = request("000", "ac.on", 200_000);
        if let Some(ms) = elapsed {
            req.clocks.insert("acRestMs".into(), ms);
        }
        let d = decide_with(&model, &home::policy(), &req);
        assert_eq!(d.reason_code, InvalidClock);
        assert!(d.next_state.is_none() && d.reset.is_empty());
    }
}

#[test]
fn repeated_off_and_external_snapshots_do_not_restart_the_clock() {
    let model = timed_model();
    let policy = home::policy();
    let first = decide_with(&model, &policy, &request("010", "ac.off", 20_000));
    assert_eq!(first.reset, ["acRestMs"]);
    // Test fixture supplies the observed shutdown instant and subsequent sensor readings.
    let observed_off = 20_000;
    for (time, bits, cmd, expected) in [
        (100_000, "000", "ac.off", NoEnabledTransition),
        (200_000, "100", "ac.on", GuardNotSatisfied),
        (200_001, "000", "ac.on", TransitionAllowed),
    ] {
        let mut req = request(bits, cmd, time);
        req.clocks.insert("acRestMs".into(), time - observed_off);
        let d = decide_with(&model, &policy, &req);
        assert_eq!(d.reason_code, expected);
        assert!(d.reset.is_empty());
    }
}

#[test]
fn clock_experiment_does_not_expand_pilot_command_set() {
    assert_eq!(
        decide(request("000", "ac.on", 200_000)).reason_code,
        UnknownCommand
    );
}
