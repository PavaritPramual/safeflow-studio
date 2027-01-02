//! Offline P2 driver. Feed the queue's clock into the same Core, simulator,
//! readback and history path as Live. No HTTP input can select this clock.
use super::*;
use crate::controlled::{Batch, Error, Queue, Retry};
use crate::strict_json;

// Expected outcomes are supplied by the independent compact fixtures, never
// computed by the scheduler. Idle is an observation, not an API operation.
#[test]
fn ce01_to_ce08_controlled_outcomes_match_reference_after_real_steps() {
    type Row = (usize, u64, String, String, String, Option<u64>);
    let cases: std::collections::BTreeMap<String, Vec<Row>> =
        strict_json::parse(include_str!("../../../tests/fixtures/controlled-time.json")).unwrap();
    assert_eq!(cases.len(), 10);
    for (case, rows) in cases {
        let mut groups: Vec<Batch> = Vec::new();
        for (seq, ms, op, ..) in &rows {
            if op == "idle" {
                continue;
            }
            if groups.last().is_none_or(|g| g.at_ms != *ms) {
                groups.push(Batch {
                    group_id: ms.to_string(),
                    at_ms: *ms,
                    closed: true,
                    inputs: Vec::new(),
                });
            }
            let key = if op.starts_with("window.") {
                "type"
            } else {
                "command"
            };
            let request = serde_json::from_value(json!({
                "expectedRunId": case, "requestId": seq.to_string(), (key): op
            }))
            .unwrap();
            groups
                .last_mut()
                .unwrap()
                .inputs
                .push(crate::controlled::Input {
                    input_index: *seq,
                    request,
                });
        }
        let (run, _) = run_batches(groups);
        let mut entries = run.entries.iter();
        for (seq, _, op, outcome, after, elapsed) in rows {
            if op == "idle" {
                assert_eq!(bits(run.state), after);
                continue;
            }
            let actual = &entries.next().unwrap().reply.1.0;
            assert_eq!(actual["sequence"], seq, "{case}");
            assert_eq!(actual["elapsedMs"], json!(elapsed), "{case} #{seq}");
            assert_eq!(actual["outcome"], outcome, "{case} #{seq}");
            assert_eq!(actual["stateAfter"], after, "{case} #{seq}");
            assert_eq!(
                actual["attemptCount"],
                u8::from(outcome == "allow"),
                "{case} #{seq}"
            );
        }
        assert!(entries.next().is_none());
    }
}

fn examples() -> Value {
    strict_json::parse(include_str!(
        "../../../../../docs/experiments/0.4.0/j1-examples.json"
    ))
    .unwrap()
}

fn run_batches(batches: Vec<Batch>) -> (Run, Queue<Value>) {
    let mut app = new_app(Clock::Controlled(0)).unwrap();
    let mut run = Run::new(0);
    run.id = batches[0].inputs[0].request.ids().0.to_owned();
    let mut queue = Queue::new(run.id.clone());
    for batch in &batches {
        queue.enqueue(batch.clone()).unwrap();
        queue.enqueue(batch.clone()).unwrap();
        for input in &batch.inputs {
            assert_eq!(
                queue.lookup(&batch.group_id, batch.at_ms, input),
                Ok(Some(Retry::Pending))
            );
        }
    }
    while queue
        .process_next(|sequence, ms, input| {
            app.clock = Clock::Controlled(ms);
            let (status, Json(entry)) = run
                .step(&app, input.request.clone(), app.clock.now())
                .unwrap();
            assert_eq!(status, StatusCode::OK);
            assert_eq!(entry["sequence"], sequence);
            assert_eq!(
                entry["evaluatedAt"],
                (u128::from(ms) * NS_PER_MS).to_string()
            );
            assert_eq!(entry["clockSource"], "controlled");
            entry
        })
        .is_some()
    {}
    for batch in batches {
        for input in &batch.inputs {
            let original = &run.entries[run.index[input.request.ids().1]].reply.1.0;
            assert_eq!(
                queue.lookup(&batch.group_id, batch.at_ms, input),
                Ok(Some(Retry::Complete(original)))
            );
        }
        queue.enqueue(batch).unwrap();
    }
    assert!(
        queue
            .process_next(|_, _, _| panic!("retry dispatched"))
            .is_none()
    );
    (run, queue)
}

#[test]
fn controlled_closed_window_checks_both_sides_of_j1_boundary() {
    let example = &examples()["controlled"];
    for (ms, expected, after) in [
        (180049, "deny", "000"),
        (180050, "allow", "010"),
        (180051, "allow", "010"),
    ] {
        let mut batches: Vec<Batch> = serde_json::from_value(example["batches"].clone()).unwrap();
        batches[1].at_ms = ms;
        let (run, _) = run_batches(batches);
        assert_eq!(run.entries.len(), 2);
        let off = &run.entries[0].reply.1.0;
        assert_eq!(off["observedState"], "000");
        assert_eq!(off["confirmedReset"], json!(["acRestMs"]));
        assert_eq!(
            off["clockAfter"],
            json!({"lastOffObservedAt":"50000000","modelResetAt":"50000000"})
        );
        let on = &run.entries[1].reply.1.0;
        assert_eq!(on["clockBefore"], off["clockAfter"]);
        assert_eq!(on["clockAfter"], off["clockAfter"]);
        assert_eq!(on["elapsedMs"], ms - 50);
        assert_eq!(on["outcome"], expected);
        assert_eq!(on["attemptCount"], u8::from(expected == "allow"));
        assert_eq!(bits(run.state), after);
        if ms == 180050 {
            let reference = &example["response"]["entry"];
            for field in [
                "runId",
                "sequence",
                "requestId",
                "source",
                "command",
                "stateBefore",
                "elapsedMs",
                "outcome",
                "reasonCode",
                "evaluatedTransitionId",
                "proposedReset",
                "attemptCount",
                "execution",
                "readStatus",
                "observedState",
                "stateAfter",
                "confirmedReset",
            ] {
                assert_eq!(on[field], reference[field], "{field}");
            }
            for field in ["receivedAt", "evaluatedAt", "changedAt", "observedAt"] {
                assert_eq!(
                    on[field],
                    (u128::from(reference[field].as_u64().unwrap()) * NS_PER_MS).to_string()
                );
            }
        }
    }
}

#[test]
fn ce07_event_changes_core_input_before_command_at_the_same_tick() {
    let example = &examples()["sameTime"];
    let (run, _) = run_batches(serde_json::from_value(example["batches"].clone()).unwrap());
    let order: Vec<_> = run.entries.iter().map(|e| e.input.ids().1).collect();
    assert_eq!(json!(order), example["historyOrder"]);
    let event = &run.entries[1].reply.1.0;
    let on = &run.entries[2].reply.1.0;
    assert_eq!(event["stateAfter"], "100");
    assert_eq!(on["evaluatedAt"], event["evaluatedAt"]);
    assert_eq!(on["stateBefore"], "100");
    assert_eq!(on["elapsedMs"], 180000);
    assert_eq!(on["outcome"], "deny");
    assert_eq!(on["reasonCode"], "GUARD_NOT_SATISFIED");
    assert_eq!(on["attemptCount"], 0);
    assert_eq!(on["confirmedReset"], json!([]));
    assert_eq!(bits(run.state), "100");
}

#[test]
fn ce13_a_late_off_cannot_reach_core_or_change_history() {
    let batches: Vec<Batch> = serde_json::from_value(json!([
        {"groupId":"A","closed":true,"atMs":65,"inputs":[{"inputIndex":1,"request":{"expectedRunId":"r","requestId":"E","type":"window.open"}}]},
        {"groupId":"B","closed":true,"atMs":165,"inputs":[{"inputIndex":2,"request":{"expectedRunId":"r","requestId":"F","command":"fan.on"}}]},
        {"groupId":"C","closed":true,"atMs":120,"inputs":[{"inputIndex":3,"request":{"expectedRunId":"r","requestId":"C","command":"ac.off"}}]}
    ])).unwrap();
    let (run, mut queue) = run_batches(batches[..2].to_vec());
    assert_eq!(queue.enqueue(batches[2].clone()), Err(Error::Late));
    assert!(
        queue
            .process_next(|_, _, _| panic!("late input reached evaluator"))
            .is_none()
    );
    assert_eq!(run.entries.len(), 2);
    let fan = &run.entries[1].reply.1.0;
    assert_eq!(fan["outcome"], "deny");
    assert_eq!(fan["attemptCount"], 0);
    assert_eq!(run.snapshot()["lastProcessedAt"], "165000000");
    assert_eq!(bits(run.state), "110");
}
