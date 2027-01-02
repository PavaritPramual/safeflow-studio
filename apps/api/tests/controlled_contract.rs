use safeflow_api::controlled::{Batch, RecordedStep, Request, replay};
use serde_json::{Value, json};

fn batch() -> Value {
    json!({"groupId":"g","atMs":50,"closed":true,"inputs":[
        {"inputIndex":1,"request":{"expectedRunId":"r","requestId":"A","command":"ac.off"}},
        {"inputIndex":2,"request":{"expectedRunId":"r","requestId":"B","type":"window.open"}},
        {"inputIndex":3,"request":{"expectedRunId":"r","requestId":"C","type":"window.close"}},
        {"inputIndex":4,"request":{"expectedRunId":"r","requestId":"D","command":"fan.on"}}
    ]})
}

#[test]
fn only_named_objects_and_string_operations_enter_controlled() {
    let valid = batch();
    let first = &valid["inputs"][0];
    for malformed in [
        json!(["g", 50, true, valid["inputs"]]),
        json!({"groupId":"g","atMs":50,"closed":true,"inputs":[[1,first["request"]]]}),
        json!({"groupId":"g","atMs":50,"closed":true,"inputs":[{"inputIndex":1,"request":["r","A","ac.off"]}]}),
    ] {
        assert!(serde_json::from_value::<Batch>(malformed).is_err());
    }
    for (index, field) in [(0, "command"), (1, "type")] {
        let name = valid["inputs"][index]["request"][field].as_str().unwrap();
        for wrong in [json!({(name):null}), json!([name]), json!(0), Value::Null] {
            let mut value = valid.clone();
            value["inputs"][index]["request"][field] = wrong;
            assert!(serde_json::from_value::<Batch>(value).is_err());
        }
    }
    let raw = valid.to_string();
    for key in [
        "groupId",
        "atMs",
        "closed",
        "inputs",
        "inputIndex",
        "request",
        "requestId",
        "expectedRunId",
        "command",
        "type",
    ] {
        let duplicate = raw.replacen(
            &format!(r#""{key}":"#),
            &format!(r#""{key}":null,"{key}":"#),
            1,
        );
        assert!(serde_json::from_str::<Batch>(&duplicate).is_err(), "{key}");
    }
    assert!(serde_json::from_str::<Batch>(&raw).is_ok());
}

fn schedule(batch: &Batch) -> Vec<RecordedStep> {
    // Independent expectation, not derived by running the implementation.
    [1, 2, 0, 3]
        .into_iter()
        .enumerate()
        .map(|(n, index)| RecordedStep {
            sequence: n + 1,
            at_ms: batch.at_ms,
            group_id: batch.group_id.clone(),
            input: batch.inputs[index].clone(),
        })
        .collect()
}

fn reject(batches: Vec<Batch>, rows: &[RecordedStep]) {
    assert!(replay("r", batches, rows, |_| panic!("partial replay")).is_err());
}

#[test]
fn replay_requires_stable_order_and_the_exact_complete_admission() {
    let original: Batch = serde_json::from_value(batch()).unwrap();
    let rows = schedule(&original);
    let mut seen = vec![];
    replay("r", [original.clone()], &rows, |row| {
        seen.push(row.input.input_index)
    })
    .unwrap();
    assert_eq!(seen, [2, 3, 1, 4]);

    for (i, j) in [(0, 1), (2, 3), (1, 2)] {
        let mut wrong = rows.clone();
        wrong.swap(i, j);
        wrong[i].sequence = i + 1;
        wrong[j].sequence = j + 1;
        reject(vec![original.clone()], &wrong);
    }
    for i in 0..9 {
        let mut wrong = rows.clone();
        let last = &mut wrong[3];
        match i {
            0 => last.sequence = 5,
            1 => last.input.input_index = 1,
            2 => last.at_ms += 1,
            3 => last.group_id = "other".into(),
            4..=6 => {
                let Request::Command {
                    expected_run_id,
                    request_id,
                    command,
                } = &mut last.input.request
                else {
                    unreachable!()
                };
                match i {
                    4 => *request_id = "B".into(),
                    5 => *expected_run_id = "different".into(),
                    _ => *command = safeflow_api::controlled::Command::AcOn,
                }
            }
            7 => wrong.truncate(3),
            _ => wrong.push(rows[3].clone()),
        }
        reject(vec![original.clone()], &wrong);
    }
    reject(vec![original.clone(), original.clone()], &rows);
    let mut invalid = original.clone();
    invalid.closed = false;
    reject(vec![invalid], &rows);
    assert!(replay("other", [original], &rows, |_| panic!("stale")).is_err());
}

#[test]
fn ce13_b_rejects_time_rollback_in_either_source_before_visiting_any_row() {
    let original: Batch = serde_json::from_value(batch()).unwrap();
    let mut groups: Vec<_> = [65, 165, 200]
        .into_iter()
        .enumerate()
        .map(|(n, ms)| {
            let mut input = original.inputs[[1, 3, 0][n]].clone();
            input.input_index = n + 1;
            Batch {
                group_id: n.to_string(),
                at_ms: ms,
                closed: true,
                inputs: vec![input],
            }
        })
        .collect();
    let mut rows: Vec<_> = groups
        .iter()
        .enumerate()
        .map(|(n, g)| RecordedStep {
            sequence: n + 1,
            at_ms: g.at_ms,
            group_id: g.group_id.clone(),
            input: g.inputs[0].clone(),
        })
        .collect();
    replay("r", groups.clone(), &rows, |_| {}).unwrap();
    rows[2].at_ms = 120;
    reject(groups.clone(), &rows);
    groups[2].at_ms = 120;
    reject(groups, &rows);
}
