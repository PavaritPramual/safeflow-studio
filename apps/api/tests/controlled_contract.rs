#[path = "../src/strict_json.rs"]
mod strict_json;
use safeflow_api::controlled::{Batch, ReplayError, replay};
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

fn history(entries: Value) -> Value {
    json!({"schema":"safeflow.home-trace/0.4-draft.1","mode":"controlled","unit":"ms",
           "clockSource":"test","runId":"r","entries":entries})
}

fn schedule() -> Value {
    // Independent expectation, not derived by running the implementation.
    history(json!([
        {"sequence":1,"receivedAt":50,"evaluatedAt":50,"requestId":"B","source":"external-event","event":"window.open"},
        {"sequence":2,"receivedAt":50,"evaluatedAt":50,"requestId":"C","source":"external-event","event":"window.close"},
        {"sequence":3,"receivedAt":50,"evaluatedAt":50,"requestId":"A","source":"controlled-command","command":"ac.off"},
        {"sequence":4,"receivedAt":50,"evaluatedAt":50,"requestId":"D","source":"controlled-command","command":"fan.on","inputIndex":4,"groupId":"g"}
    ]))
}

fn reject(run: &str, batches: Vec<Batch>, raw: &str) -> ReplayError {
    replay(run, batches, raw, |_| panic!("partial replay")).unwrap_err()
}

#[test]
fn replay_requires_stable_order_and_the_exact_complete_admission() {
    let original: Batch = serde_json::from_value(batch()).unwrap();
    let history = schedule();
    let raw = history.to_string();
    let mut seen = vec![];
    replay("r", [original.clone()], &raw, |row| {
        assert_eq!(row.sequence, seen.len() + 1);
        assert_eq!(row.group_id, "g");
        assert_eq!(row.at_ms, 50);
        seen.push(row.input.input_index)
    })
    .unwrap();
    assert_eq!(seen, [2, 3, 1, 4]);

    for (i, j) in [(0, 1), (2, 3), (1, 2)] {
        let mut wrong = history.clone();
        let rows = wrong["entries"].as_array_mut().unwrap();
        rows.swap(i, j);
        rows[i]["sequence"] = json!(i + 1);
        rows[j]["sequence"] = json!(j + 1);
        assert_eq!(
            reject("r", vec![original.clone()], &wrong.to_string()),
            ReplayError::InvalidEntry(i)
        );
    }
    for (field, value) in [
        ("sequence", json!(5)),
        ("inputIndex", json!(1)),
        ("groupId", json!("other")),
        ("receivedAt", json!(51)),
        ("evaluatedAt", json!(50.5)),
        ("requestId", json!("B")),
        ("runId", json!("other")),
        ("command", json!("ac.on")),
        ("event", json!("window.open")),
        ("source", json!("live-command")),
        ("command", json!({"fan.on":null})),
    ] {
        let mut wrong = history.clone();
        wrong["entries"][3][field] = value;
        assert_eq!(
            reject("r", vec![original.clone()], &wrong.to_string()),
            ReplayError::InvalidEntry(3),
            "{field}"
        );
    }
    for length in [3, 5] {
        let mut wrong = history.clone();
        wrong["entries"]
            .as_array_mut()
            .unwrap()
            .resize(length, history["entries"][3].clone());
        reject("r", vec![original.clone()], &wrong.to_string());
    }
    reject("r", vec![original.clone(), original.clone()], &raw);
    let mut invalid = original.clone();
    invalid.closed = false;
    reject("r", vec![invalid], &raw);
    reject("r", vec![], &raw);
    reject("other", vec![original], &raw);
}

#[test]
fn j1_replay_checks_history_version_and_clock_before_admission() {
    let example: Value = strict_json::parse(include_str!(
        "../../../docs/experiments/0.4.0/j1-examples.json"
    ))
    .unwrap();
    let case = &example["controlled"];
    let batches: Vec<Batch> = serde_json::from_value(case["batches"].clone()).unwrap();
    let trace = &case["history"];
    let mut seen = vec![];
    replay("J1-CE03", batches.clone(), &trace.to_string(), |step| {
        seen.push((step.sequence, step.at_ms))
    })
    .unwrap();
    assert_eq!(seen, [(1, 50), (2, 180050)]);

    for key in ["schema", "mode", "unit", "clockSource", "runId", "entries"] {
        let mut wrong = trace.clone();
        wrong.as_object_mut().unwrap().remove(key);
        reject("J1-CE03", batches.clone(), &wrong.to_string());
    }
    for schema in [
        json!(""),
        json!(2),
        json!("safeflow.home-trace/1"),
        json!("safeflow.model/0.4-draft.1"),
        json!("safeflow.home-trace/0.4-draft.2"),
    ] {
        let mut wrong = trace.clone();
        wrong["schema"] = schema;
        // Even the first admission must not be read with an unsupported header.
        let untouched =
            std::iter::from_fn(|| -> Option<Batch> { panic!("read batch before schema") });
        assert_eq!(
            replay("J1-CE03", untouched, &wrong.to_string(), |_| panic!(
                "visit"
            )),
            Err(ReplayError::UnsupportedSchema)
        );
    }
    for (key, bad) in [
        ("mode", "live"),
        ("unit", "ns"),
        ("clockSource", "monotonic"),
    ] {
        let mut wrong = trace.clone();
        wrong[key] = json!(bad);
        assert_eq!(
            reject("J1-CE03", batches.clone(), &wrong.to_string()),
            ReplayError::WrongClock
        );
    }
    let mut stale = trace.clone();
    stale["runId"] = json!("other");
    assert_eq!(
        reject("J1-CE03", batches.clone(), &stale.to_string()),
        ReplayError::InvalidRun
    );
    assert_eq!(
        reject("other", batches, &stale.to_string()),
        ReplayError::InvalidBatch(0)
    );
}

#[test]
fn replay_rejects_blank_identity_empty_evidence_and_raw_duplicate_keys() {
    let valid: Batch = serde_json::from_value(batch()).unwrap();
    for run in ["", " \t\n", "\u{2002}"] {
        for mut trace in [history(json!([])), schedule()] {
            trace["runId"] = json!(run);
            assert_eq!(
                reject(run, vec![], &trace.to_string()),
                ReplayError::InvalidRun
            );
            assert_eq!(
                reject("r", vec![valid.clone()], &trace.to_string()),
                ReplayError::InvalidRun
            );
        }
    }
    let empty = history(json!([])).to_string();
    assert_eq!(reject("r", vec![], &empty), ReplayError::EmptyHistory);
    assert_eq!(
        reject("r", vec![valid.clone()], &empty),
        ReplayError::EmptyHistory
    );
    let raw = schedule().to_string();
    for (key, replacement) in [
        (r#""schema":"#, r#""schema":"old","schema":"#),
        (r#""runId":"#, r#""run\u0049d":"other","runId":"#),
        (r#""fan.on""#, r#""ac.on","command":"fan.on""#),
    ] {
        let malformed = raw.replacen(key, replacement, 1);
        assert_ne!(malformed, raw);
        assert_eq!(
            reject("r", vec![valid.clone()], &malformed),
            ReplayError::MalformedHistory
        );
    }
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
    let mut trace = history(json!([
        {"sequence":1,"receivedAt":65,"evaluatedAt":65,"requestId":"B","source":"external-event","event":"window.open"},
        {"sequence":2,"receivedAt":165,"evaluatedAt":165,"requestId":"D","source":"controlled-command","command":"fan.on"},
        {"sequence":3,"receivedAt":200,"evaluatedAt":200,"requestId":"A","source":"controlled-command","command":"ac.off"}
    ]));
    replay("r", groups.clone(), &trace.to_string(), |_| {}).unwrap();
    trace["entries"][2]["receivedAt"] = json!(120);
    trace["entries"][2]["evaluatedAt"] = json!(120);
    assert_eq!(
        reject("r", groups.clone(), &trace.to_string()),
        ReplayError::InvalidEntry(2)
    );
    groups[2].at_ms = 120;
    assert_eq!(
        reject("r", groups, &trace.to_string()),
        ReplayError::InvalidBatch(2)
    );
}
