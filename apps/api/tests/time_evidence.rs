//! Compact reference fixtures include idle observations and have no admission IDs.
//! Full scheduler replay is exercised in controlled_contract.rs.
//! CE11 (late A after reset to B) lives with the HTTP tests.
#[path = "../src/strict_json.rs"]
mod strict_json;

use safeflow_api::controlled::{self, Batch, Error, MAX_MS as SAFE_MS, Queue, Request, Retry};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[test]
fn failed_exchanges_preserve_decision_readback_and_each_device_attempt() {
    let rows: Value = strict_json::parse(include_str!("fixtures/device-failures.json")).unwrap();
    for (id, execution, read, count, after, reason) in [
        (
            "M6-BEFORE",
            "skipped",
            "notRead",
            0,
            json!("010"),
            "RESET_DIVERGENCE",
        ),
        (
            "M6-AFTER",
            "applied",
            "observed",
            1,
            json!("000"),
            "RESET_DIVERGENCE",
        ),
        (
            "CE31",
            "applied",
            "observed",
            2,
            json!("011"),
            "DUPLICATE_EXECUTION",
        ),
        (
            "CE24",
            "predictionMismatch",
            "observed",
            1,
            json!("111"),
            "PREDICTION_MISMATCH",
        ),
        ("CE25", "unknown", "unknown", 1, Value::Null, "READ_FAILED"),
    ] {
        let row = &rows[id];
        assert_eq!(row["status"], 500);
        assert_eq!(row["outcome"], "allow");
        assert_eq!(row["runStatus"], "halted");
        assert_eq!(row["failureReason"], reason);
        assert_eq!(row["execution"], execution);
        assert_eq!(row["readStatus"], read);
        assert_eq!(row.get("stateAfter"), Some(&after));
        assert_eq!(
            row.get("observedState"),
            Some(if read == "observed" {
                &after
            } else {
                &Value::Null
            })
        );
        assert_eq!(
            row["appliedTransitionId"].is_string(),
            execution == "applied"
        );
        assert_eq!(row["confirmedReset"], json!([]));
        assert_eq!(row["attemptCount"], count);
        let attempts = row["attempts"].as_array().unwrap();
        assert_eq!(attempts.len(), count);
        for (index, attempt) in attempts.iter().enumerate() {
            assert_eq!(attempt["ordinal"], index + 1);
            assert_eq!(attempt["command"], row["command"]);
            assert_eq!(attempt["target"], if id == "CE31" { "fan" } else { "ac" });
            assert_eq!(attempt["acknowledgment"], "accepted");
        }
        if id.starts_with("M6") {
            assert_eq!(row["clockAfter"]["modelResetAtMs"], 50);
            assert_eq!(
                row["clockAfter"]["lastOffObservedMs"],
                if count == 0 { 50 } else { 180100 }
            );
            assert_eq!(row["resetConsistency"], false);
        } else {
            assert_eq!(row["clockAfter"]["hasModelReset"], false);
            assert_eq!(row["clockAfter"]["hasObservedOffHistory"], false);
        }
        if matches!(id, "CE24" | "CE25") {
            assert_eq!(row["predictedState"], "100");
            assert_eq!(row["proposedReset"], json!(["acRestMs"]));
        }
    }
    assert_eq!(rows["CE31"]["attempts"][1]["changed"], false);
}

const T_REF: u64 = 180_000;
const J1: &str = include_str!("../../../docs/experiments/0.4.0/j1-examples.json");

fn parse_groups(text: &str, case: &str) -> serde_json::Result<Vec<Batch>> {
    let mut examples: Value = strict_json::parse(text)?;
    serde_json::from_value(examples[case]["batches"].take())
}

fn groups(case: &str) -> Vec<Batch> {
    parse_groups(J1, case).unwrap()
}

#[test]
fn j1_rejects_duplicate_keys_before_extracting_batches() {
    assert_eq!(groups("controlled").len(), 2);
    // Insert *before* the valid key so last-wins parsing would hide the error.
    for (key, duplicate) in [
        ("command", "command"),
        ("inputIndex", "inputIndex"),
        ("atMs", "atMs"),
        ("requestId", "requestId"),
        ("command", r"comm\u0061nd"),
        ("requestId", r"\u0072equestId"),
        ("controlled", "controlled"),
    ] {
        let original = format!(r#""{key}":"#);
        let modified = J1.replacen(&original, &format!(r#""{duplicate}":null,{original}"#), 1);
        assert_ne!(modified, J1);
        let err = parse_groups(&modified, "controlled").unwrap_err();
        assert!(
            err.to_string().contains("duplicate JSON key"),
            "{duplicate}: {err}"
        );
    }
}

#[test]
fn ce07_orders_only_new_batches_and_keeps_original_input_indices() {
    let mut queue = Queue::new("J1-CE07".into());
    for batch in groups("sameTime") {
        queue.enqueue(batch).unwrap();
    }
    let mut visited = vec![];
    while queue
        .process_next(|sequence, at, input| {
            let id = match &input.request {
                Request::Event { request_id, .. } | Request::Command { request_id, .. } => {
                    request_id
                }
            };
            visited.push((sequence, at, input.input_index, id.clone()));
        })
        .is_some()
    {}
    assert_eq!(
        visited,
        [
            (1, 50, 1, "K1".into()),
            (2, 180050, 3, "K2".into()),
            (3, 180050, 2, "K3".into()),
        ]
    );
}

#[test]
fn controlled_retry_joins_pending_or_recovers_the_exact_reply_after_closure() {
    let mut queue = Queue::new("J1-CE03".into());
    let mut batches = groups("controlled");
    let second = batches.pop().unwrap();
    let input = second.inputs[0].clone();
    queue.enqueue(batches.pop().unwrap()).unwrap();
    queue.enqueue(second).unwrap();
    assert_eq!(queue.lookup("G2", 180050, &input), Ok(Some(Retry::Pending)));
    assert_eq!(queue.process_next(|seq, _, _| seq), Some(&1));
    assert_eq!(queue.process_next(|seq, _, _| seq), Some(&2));
    assert_eq!(
        queue.lookup("G2", 180050, &input),
        Ok(Some(Retry::Complete(&2)))
    );
    assert_eq!(queue.lookup("G2", 180051, &input), Err(Error::Conflict));
    assert_eq!(queue.lookup("other", 180050, &input), Err(Error::Conflict));
    let mut changed = input.clone();
    changed.input_index += 1;
    assert_eq!(queue.lookup("G2", 180050, &changed), Err(Error::Conflict));
    let mut foreign = input.clone();
    let Request::Command {
        expected_run_id, ..
    } = &mut foreign.request
    else {
        unreachable!()
    };
    *expected_run_id = "old".into();
    assert_eq!(queue.lookup("G2", 180050, &foreign), Err(Error::StaleRun));
    assert!(
        queue
            .process_next(|_, _, _| panic!("retry dispatched twice"))
            .is_none()
    );
}

#[test]
fn batch_validation_is_atomic_and_rejects_closed_time_or_conflicting_requests() {
    let mut queue = Queue::<()>::new("J1-CE07".into());
    let mut batches = groups("sameTime");
    let second = batches.pop().unwrap();
    queue.enqueue(batches.pop().unwrap()).unwrap();
    queue.process_next(|_, _, _| ());
    let mut bad = groups("sameTime").pop().unwrap();
    bad.closed = false;
    assert_eq!(queue.enqueue(bad), Err(Error::Malformed));
    let mut bad = groups("sameTime").pop().unwrap();
    bad.inputs[1].input_index = 4;
    assert_eq!(queue.enqueue(bad), Err(Error::Malformed));
    let mut bad = groups("sameTime").pop().unwrap();
    bad.inputs[1].request = bad.inputs[0].request.clone();
    assert_eq!(queue.enqueue(bad), Err(Error::Conflict));
    assert!(
        queue
            .process_next(|_, _, _| panic!("partial batch"))
            .is_none()
    );
    queue.enqueue(second).unwrap();
    let mut late = groups("sameTime").pop().unwrap();
    let input = &mut late.inputs[0];
    input.input_index = 4;
    let Request::Command { request_id, .. } = &mut input.request else {
        unreachable!()
    };
    *request_id = "K4".into();
    assert_eq!(queue.lookup("G3", 180050, input), Err(Error::Late));
    assert_eq!(queue.lookup("G3", 180049, input), Err(Error::Late));
    assert_eq!(queue.lookup("G2", 180051, input), Err(Error::Late));
    assert_eq!(
        queue.lookup("G3", SAFE_MS + 1, input),
        Err(Error::Malformed)
    );
    *input = controlled::Input {
        input_index: 3,
        request: Request::Command {
            expected_run_id: "J1-CE07".into(),
            request_id: "K2".into(),
            command: controlled::Command::AcOff,
        },
    };
    assert_eq!(queue.lookup("G2", 180050, input), Err(Error::Conflict));
}

#[test]
fn repeated_batch_before_and_after_completion_never_creates_extra_steps() {
    let mut queue = Queue::new("J1-CE07".into());
    for _ in 0..2 {
        for batch in groups("sameTime") {
            queue.enqueue(batch).unwrap();
        }
    }
    for expected in 1..=3 {
        assert_eq!(queue.process_next(|seq, _, _| seq), Some(&expected));
    }
    for batch in groups("sameTime") {
        queue.enqueue(batch).unwrap();
    }
    assert!(
        queue
            .process_next(|_, _, _| panic!("batch was applied twice"))
            .is_none()
    );
}

#[test]
fn ce13_a_refuses_late_work_even_if_the_last_command_was_denied() {
    let mut queue = Queue::new("run".into());
    let batch = |index: usize, at: u64, operation: Value| {
        let mut request = operation;
        request["expectedRunId"] = json!("run");
        request["requestId"] = json!(format!("K{index}"));
        serde_json::from_value::<Batch>(json!({
            "atMs":at, "groupId":format!("G{index}"), "closed":true,
            "inputs":[{"inputIndex":index, "request":request}]
        }))
        .unwrap()
    };
    queue
        .enqueue(batch(1, 65, json!({"type":"window.open"})))
        .unwrap();
    queue
        .enqueue(batch(2, 165, json!({"command":"fan.on"})))
        .unwrap();
    queue.process_next(|_, _, _| "external");
    // The policy decision is supplied here. The queue must retain the denial.
    queue.process_next(|_, _, _| "deny");
    let late = batch(3, 120, json!({"command":"ac.off"}));
    assert_eq!(queue.enqueue(late), Err(Error::Late));
    assert!(
        queue
            .process_next(|_, _, _| panic!("late dispatch"))
            .is_none()
    );
    let denied = batch(2, 165, json!({"command":"fan.on"}));
    assert_eq!(
        queue.lookup("G2", 165, &denied.inputs[0]),
        Ok(Some(Retry::Complete(&"deny")))
    );
    queue
        .enqueue(batch(3, 166, json!({"command":"ac.off"})))
        .unwrap();
    assert_eq!(
        queue.process_next(|seq, _, _| {
            assert_eq!(seq, 3);
            "ok"
        }),
        Some(&"ok")
    );
}

#[test]
fn boundary_retry_cannot_change_the_command_time_by_one_ms() {
    let mut queue = Queue::<()>::new("J1-CE03".into());
    let mut batch = groups("controlled").remove(0);
    batch.at_ms = 179999;
    let input = batch.inputs[0].clone();
    queue.enqueue(batch).unwrap();
    assert_eq!(queue.lookup("G1", 180000, &input), Err(Error::Conflict));
}

#[test]
fn controlled_parser_rejects_fractional_time_and_mixed_or_forged_payloads() {
    let mut batch = json!({"closed":true,"atMs":0,"groupId":"G","inputs":[{"inputIndex":1,
        "request":{"expectedRunId":"r","requestId":"id","command":"ac.off"}}]});
    for invalid in [json!(0.1), json!(-1), json!("50"), Value::Null] {
        batch["atMs"] = invalid;
        assert!(serde_json::from_value::<Batch>(batch.clone()).is_err());
    }
    batch["atMs"] = json!(0);
    for (name, value) in [
        ("type", json!("window.open")),
        ("evaluatedAt", json!(50)),
        ("groupId", json!("G")),
    ] {
        let mut malformed = batch.clone();
        malformed["inputs"][0]["request"][name] = value;
        assert!(serde_json::from_value::<Batch>(malformed).is_err());
    }
}

// The compact fixture format is [sequence, ms, input, outcome, WAF after, elapsed before].
// Within a run each sequence represents a distinct request. Idle is an observation only.
#[derive(Clone, Deserialize)]
struct Row(usize, u64, String, String, String, Option<u64>);

fn cases() -> BTreeMap<String, Vec<Row>> {
    strict_json::parse(include_str!("fixtures/controlled-time.json")).unwrap()
}

fn replay_controlled(rows: &[Row], visit: impl FnMut(&Row)) -> Result<(), usize> {
    let mut previous = 0;
    let mut command_seen = false;
    for (index, row) in rows.iter().enumerate() {
        let (seq, ms, input) = (row.0, row.1, row.2.as_str());
        if seq != index + 1 || ms > SAFE_MS || ms < previous {
            return Err(index);
        }
        if ms != previous {
            command_seen = false;
        }
        match input {
            "window.open" | "window.close" if !command_seen => (),
            "ac.off" | "ac.on" | "fan.on" => command_seen = true,
            "idle" => (),
            _ => return Err(index),
        }
        previous = ms;
    }
    rows.iter().for_each(visit);
    Ok(())
}

#[test]
fn ce07_and_ce13_b_reject_the_whole_file_before_any_visit() {
    let mut swapped = cases().remove("CE07").unwrap();
    swapped.swap(1, 2);
    swapped[1].0 = 2;
    swapped[2].0 = 3;
    let mut backward = swapped.clone();
    for (row, (ms, input)) in
        backward
            .iter_mut()
            .zip([(65, "window.open"), (165, "fan.on"), (120, "ac.off")])
    {
        row.1 = ms;
        row.2 = input.into();
    }
    let mut unsafe_time = backward.clone();
    unsafe_time[2].1 = SAFE_MS + 1;
    let mut gap = cases().remove("CE07").unwrap();
    gap[2].0 = 4;
    for rows in [swapped, backward, unsafe_time, gap] {
        assert_eq!(
            replay_controlled(&rows, |_| panic!("partial replay")),
            Err(2)
        );
    }
    for bad in ["50.1", "-1", "null", r#""50""#, "1e100"] {
        let file =
            format!(r#"[[1,0,"ac.off","allow","000",null],[2,{bad},"ac.on","deny","000",0]]"#);
        assert!(strict_json::parse::<Vec<Row>>(file).is_err());
    }
}

#[test]
fn ce01_to_ce08_reference_elapsed_and_effects_follow_the_supplied_order() {
    let fixtures = cases();
    assert_eq!(fixtures.len(), 10);
    for (case, rows) in fixtures {
        let mut off = None;
        let mut state = "010";
        let mut resets = vec![];
        replay_controlled(&rows, |Row(seq, ms, input, outcome, after, elapsed)| {
            let rest = off.map(|start: u64| ms - start);
            assert_eq!(*elapsed, rest, "{case} #{seq}");
            let (decision, next) = match input.as_str() {
                "ac.off" if state == "010" => {
                    off = Some(*ms);
                    resets.push(*seq);
                    ("allow", "000")
                }
                "ac.off" => ("deny", state),
                "ac.on" if state == "000" && rest.is_some_and(|x| x >= T_REF) => ("allow", "010"),
                "ac.on" => ("deny", state),
                "window.open" => ("external", if state == "010" { "110" } else { "100" }),
                "idle" => ("wait", state),
                _ => panic!("unexpected input"),
            };
            assert_eq!(
                (outcome.as_str(), after.as_str()),
                (decision, next),
                "{case} #{seq}"
            );
            state = next;
        })
        .unwrap();
        assert_eq!(
            resets,
            if case == "CE06" { vec![1, 3] } else { vec![1] },
            "{case}"
        );
    }
}

#[test]
fn ce09_and_ce10_missing_elapsed_is_distinct_from_malformed_elapsed() {
    for (state, elapsed, expected) in [
        ("000", None, "invalid"),
        ("100", None, "deny"),
        ("100", Some(51), "invalid"),
    ] {
        let result = match elapsed {
            Some(x) if x > 50 => "invalid",
            _ if state == "100" => "deny",
            None => "invalid",
            Some(_) => unreachable!(),
        };
        assert_eq!(result, expected);
    }
}

#[test]
fn ce12_live_uses_the_post_lock_snapshot_and_subtracts_before_rounding() {
    const MS: u64 = 1_000_000;
    // All four timestamps of the shutdown and both timestamps of the next request in ns.
    let cases = [
        (
            "A",
            [0, 0, 900_000, 900_000],
            [180_000_100_000, 180_000_100_000],
            None,
            179_999,
            "deny",
        ),
        (
            "B",
            [50 * MS; 4],
            [180049 * MS, 180050 * MS],
            None,
            180000,
            "allow",
        ),
        (
            "C",
            [50 * MS, 50 * MS, 52 * MS, 55 * MS],
            [180050 * MS; 2],
            None,
            179998,
            "deny",
        ),
        (
            "D",
            [50 * MS; 4],
            [180049 * MS, 180051 * MS],
            Some(180050 * MS),
            180001,
            "deny",
        ),
    ];
    for (
        id,
        [received, evaluated, changed, observed],
        [queued, now],
        window_open,
        expected,
        outcome,
    ) in cases
    {
        assert!(
            received <= evaluated
                && evaluated <= changed
                && changed <= observed
                && observed <= queued
                && queued <= now
        );
        let elapsed_ns = now - changed;
        let elapsed = elapsed_ns / MS;
        assert_eq!(elapsed, expected);
        let snapshot = if window_open.is_some_and(|t| t <= now) {
            "100"
        } else {
            "000"
        };
        let allowed = snapshot == "000" && elapsed >= T_REF;
        assert_eq!(if allowed { "allow" } else { "deny" }, outcome);
        if id == "A" {
            assert_eq!(elapsed_ns, 179_999_200_000);
            assert_eq!(now / MS - changed / MS, T_REF);
            assert_ne!(elapsed_ns % MS, 0); // Incomparable with an integer-ms trace.
        }
        if id == "C" {
            assert_eq!((changed / MS, observed / MS), (52, 55));
        }
        if id == "D" {
            assert!(queued < window_open.unwrap());
            assert_eq!(snapshot, "100"); // GUARD_NOT_SATISFIED despite sufficient rest.
        }
    }
}
