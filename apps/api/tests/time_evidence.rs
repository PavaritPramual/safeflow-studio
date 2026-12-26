//! Hand-authored expectations for P3. No requests to Core, the API or devices.
//! CE11 (late A after reset to B) lives with the HTTP tests.
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[test]
fn failed_exchanges_preserve_decision_readback_and_each_device_attempt() {
    let rows: Value = serde_json::from_str(include_str!("fixtures/device-failures.json")).unwrap();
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
const SAFE_MS: u64 = (1 << 53) - 1;

// The compact fixture format is [sequence, ms, input, outcome, WAF after, elapsed before].
// Within a run each sequence represents a distinct request. Idle is an observation only.
#[derive(Clone, Deserialize)]
struct Row(usize, u64, String, String, String, Option<u64>);

fn cases() -> BTreeMap<String, Vec<Row>> {
    serde_json::from_str(include_str!("fixtures/controlled-time.json")).unwrap()
}

fn replay_controlled(rows: &[Row], mut visit: impl FnMut(&Row)) -> Result<(), usize> {
    let mut previous = 0;
    let mut command_seen = false;
    for (index, Row(seq, ms, input, ..)) in rows.iter().enumerate() {
        if *seq != index + 1 || *ms > SAFE_MS || *ms < previous {
            return Err(index);
        }
        if *ms != previous {
            command_seen = false;
        }
        match input.as_str() {
            "window.open" | "window.close" if !command_seen => (),
            "ac.off" | "ac.on" | "fan.on" => command_seen = true,
            "idle" => (),
            _ => return Err(index),
        }
        previous = *ms;
    }
    // Deliberately no sorting. No callback is allowed until the entire input passes.
    rows.iter().for_each(&mut visit);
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
        assert!(serde_json::from_str::<Vec<Row>>(&file).is_err());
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
