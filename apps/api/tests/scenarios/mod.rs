mod cases;
mod transport;

use cases::{CASES, ORACLE, Step, devices, snapshot};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::HashSet, env, fs::OpenOptions, path::PathBuf, time::SystemTime};
use transport::Reply;
pub use transport::Target;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Measurement {
    expected: Step,
    request: Value,
    response: Reply,
    read_back: Reply,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    case_id: &'static str,
    reset: Reply,
    steps: Vec<Measurement>,
    history: Option<Reply>,
    errors: Vec<String>,
    status: &'static str,
}

fn check(errors: &mut Vec<String>, ok: bool, message: impl Into<String>) {
    if !ok {
        errors.push(message.into());
    }
}

fn not_configured(reply: &Reply) -> bool {
    reply.status == 500
        && reply.body["outcome"] == "invalid"
        && reply.body["reason"] == "Automata Core is not configured."
}

impl Measurement {
    // Pin identifiers independently of the evaluator. A correct state alone is not a correct explanation.
    fn verify_core(&self, errors: &mut Vec<String>, seq: usize) {
        let step = self.expected;
        if step.outcome == "event" || not_configured(&self.response) {
            return;
        }
        let body = &self.response.body;
        let (code, transition, violation) = match (step.before, step.action) {
            ("110" | "111", "ac.off") => ("RECOVERY_ALLOWED", Some("switch-ac-off"), true),
            ("110", "fan.on") => ("POST_STATE_VIOLATION", Some("switch-fan-on"), true),
            ("001", "fan.on") => ("NO_ENABLED_TRANSITION", None, false),
            ("010" | "100", "fan.on") => ("TRANSITION_ALLOWED", Some("switch-fan-on"), false),
            ("011", "ac.off") => ("TRANSITION_ALLOWED", Some("switch-ac-off"), false),
            pair => panic!("Missing scenario diagnostic for {pair:?}"),
        };
        let rule = violation.then_some("window-ac");
        let violations: Vec<_> = rule.into_iter().collect();
        check(
            errors,
            body["reasonCode"] == code,
            format!("step {seq}: reasonCode"),
        );
        check(
            errors,
            body["transitionId"] == json!(transition),
            format!("step {seq}: transitionId"),
        );
        check(
            errors,
            body["ruleId"] == json!(rule) && body["violatedRuleIds"] == json!(violations),
            format!("step {seq}: rule diagnostics"),
        );
        let expected_reset = match (step.outcome, step.action) {
            ("allow", "ac.off") => json!(["acRestMs"]),
            ("allow", _) => json!([]),
            _ => Value::Null,
        };
        check(
            errors,
            body["reset"] == expected_reset,
            format!("step {seq}: clock resets"),
        );
    }

    fn verify(&self, entry: &Value, timed: bool, previous: &Value, last_ms: u64) -> Vec<String> {
        let mut errors = vec![];
        let step = self.expected;
        let body = &self.response.body;
        let before = &entry["stateBefore"];
        let ms = before["timeMs"].as_u64().unwrap_or_default();
        let expected_before = snapshot(step.before, ms);
        let expected_after = if step.outcome == "deny" || not_configured(&self.response) {
            previous.clone()
        } else {
            snapshot(step.after, ms)
        };

        check(
            &mut errors,
            ms >= last_ms && (!timed || ms == step.at_ms),
            "evaluation time",
        );
        check(&mut errors, before == &expected_before, "state before");
        check(
            &mut errors,
            entry["requestId"] == self.request["requestId"],
            "requestId",
        );
        check(
            &mut errors,
            entry["stateAfter"] == expected_after,
            "state after",
        );
        check(
            &mut errors,
            self.read_back.status == 200 && self.read_back.body == expected_after,
            "GET state",
        );
        if step.outcome == "event" {
            check(
                &mut errors,
                self.response.status == 200 && body == &expected_after,
                "event response",
            );
            check(
                &mut errors,
                entry["source"] == "external-event" && entry["event"] == step.action,
                "event history",
            );
            return errors;
        }

        check(&mut errors, body == entry, "response differs from history");
        check(
            &mut errors,
            body["runId"] == self.request["expectedRunId"],
            "command runId",
        );
        check(
            &mut errors,
            body["source"] == "controlled-command" && body["command"] == step.action,
            "command",
        );
        check(
            &mut errors,
            body["model"] == json!({"id":"smart-home","version":1})
                && body["rules"] == json!([{"id":"window-ac","version":1}]),
            "model or rule version",
        );
        check(
            &mut errors,
            body["reason"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty()),
            "missing reason",
        );

        let blocked = not_configured(&self.response);
        if !blocked {
            check(
                &mut errors,
                self.response.status == 200,
                "command HTTP status",
            );
            check(&mut errors, body["outcome"] == step.outcome, "decision");
        }
        let observed = if blocked {
            devices(step.before)
        } else {
            devices(step.after)
        };
        check(
            &mut errors,
            body["observedState"] == observed,
            "observed devices",
        );
        if !blocked && step.outcome == "allow" {
            check(
                &mut errors,
                body["execution"] == "applied",
                "command execution",
            );
            check(
                &mut errors,
                body["predictedState"] == observed && body["nextState"] == observed,
                "prediction",
            );
            check(
                &mut errors,
                body["transitionId"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty()),
                "transitionId",
            );
        } else {
            check(
                &mut errors,
                body["execution"] == "skipped"
                    && body.get("predictedState").is_none()
                    && body.get("nextState").is_none(),
                "unexpected execution or prediction",
            );
            if !blocked && step.before == "110" {
                check(
                    &mut errors,
                    body["violatedRuleIds"]
                        .as_array()
                        .is_some_and(|ids| ids.iter().any(|id| id == "window-ac")),
                    "window-ac reason",
                );
            }
            if !blocked && step.before == "001" {
                check(
                    &mut errors,
                    body["violatedRuleIds"] == json!([]),
                    "already-on fan is not a window-ac violation",
                );
            }
        }
        errors
    }
}

impl Case {
    async fn run(
        target: &Target,
        id: &'static str,
        plan: &[Step],
        seen: &mut HashSet<String>,
        verify_core: bool,
    ) -> Self {
        target.set_ms(0);
        let reset = target
            .call("reset", Some(&json!({"requireRequestIds":true})))
            .await;
        let mut case = Self {
            case_id: id,
            reset,
            steps: vec![],
            history: None,
            errors: vec![],
            status: "failed",
        };
        let run = case.reset.body["runId"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let initial = snapshot("010", 0);
        if case.reset.status != 200
            || case.reset.body["state"] != initial
            || run.trim().is_empty()
            || !seen.insert(run.clone())
        {
            case.errors.push("invalid reset or reused run ID".into());
            return case;
        }

        let mut blocked = false;
        for (i, &step) in plan.iter().enumerate() {
            let (path, key) = if step.outcome == "event" {
                ("events", "type")
            } else {
                ("commands", "command")
            };
            let request =
                json!({"expectedRunId":run, "requestId":format!("{id}-{}",i+1), (key):step.action});
            target.set_ms(step.at_ms);
            let response = target.call(path, Some(&request)).await;
            let read_back = target.call("state", None).await;
            let unavailable = not_configured(&response);
            blocked |= unavailable;
            let expected = if unavailable { step.before } else { step.after };
            let correct_devices = read_back.status == 200
                && read_back.body
                    == snapshot(
                        expected,
                        read_back.body["timeMs"].as_u64().unwrap_or_default(),
                    );
            let stop = !correct_devices
                || if unavailable {
                    !step.measured
                } else {
                    response.status != 200
                        || (step.outcome != "event" && response.body["outcome"] != step.outcome)
                };
            if stop && !unavailable {
                case.errors.push(format!(
                    "{} failed at step {}",
                    if step.measured {
                        "measurement"
                    } else {
                        "setup"
                    },
                    i + 1
                ));
            }
            case.steps.push(Measurement {
                expected: step,
                request,
                response,
                read_back,
            });
            // Never evaluate a main command from a failed setup. H4 uses two distinct IDs.
            if stop {
                break;
            }
        }

        let history = target.call(&format!("runs/{run}"), None).await;
        let h = &history.body;
        check(
            &mut case.errors,
            history.status == 200
                && h["runId"] == run
                && h["initialState"] == initial
                && h["halted"] == false,
            "run header or halted run",
        );
        let entries = &h["entries"];
        check(
            &mut case.errors,
            entries
                .as_array()
                .is_some_and(|e| e.len() == case.steps.len()),
            "history length",
        );
        let mut previous = &initial;
        let mut last_ms = 0;
        for (index, result) in case.steps.iter().enumerate() {
            let entry = &entries[index];
            let seq = index + 1;
            check(
                &mut case.errors,
                entry["sequence"] == seq,
                format!("step {seq}: sequence"),
            );
            if verify_core {
                result.verify_core(&mut case.errors, seq);
            }
            let errors = result.verify(
                entry,
                matches!(target, Target::Timed(..)),
                previous,
                last_ms,
            );
            case.errors
                .extend(errors.into_iter().map(|e| format!("step {seq}: {e}")));
            previous = &result.read_back.body;
            last_ms = entry["stateBefore"]["timeMs"].as_u64().unwrap_or_default();
        }
        case.history = Some(history);
        if case.errors.is_empty() {
            case.status = if blocked { "blocked" } else { "passed" };
        }
        case
    }
}

pub async fn evaluate(target: Target, mode: &str) -> Value {
    let mut seen = HashSet::new();
    let mut cases = vec![];
    let mut passed = 0;
    let mut blocked = 0;
    let mut failed = 0;
    let mut missing = vec![];
    let mut expected_allow = 0;
    let mut expected_deny = 0;
    let mut false_allow = 0;
    let mut false_deny = 0;
    let mut invalid = 0;
    let mut unscored = 0;
    for &(id, plan) in CASES {
        let case = Case::run(
            &target,
            id,
            plan,
            &mut seen,
            matches!(mode, "controlled-core" | "live-http"),
        )
        .await;
        match case.status {
            "passed" => passed += 1,
            "blocked" => blocked += 1,
            _ => failed += 1,
        }
        for step in case.steps.iter().filter(|s| s.expected.measured) {
            match (
                step.expected.outcome,
                step.response.body["outcome"].as_str(),
            ) {
                ("allow", Some(observed @ ("allow" | "deny"))) => {
                    expected_allow += 1;
                    if observed == "deny" {
                        false_deny += 1;
                    }
                }
                ("deny", Some(observed @ ("allow" | "deny"))) => {
                    expected_deny += 1;
                    if observed == "allow" {
                        false_allow += 1;
                    }
                }
                (_, Some("invalid")) => invalid += 1,
                _ => unscored += 1,
            }
        }
        for step in plan[case.steps.len()..].iter().filter(|s| s.measured) {
            missing.push(json!({"caseId":id, "expected":step, "reason":"prerequisite failed"}));
        }
        if !case.errors.is_empty() {
            eprintln!("{id} {} {:?}", case.status, case.errors);
        }
        cases.push(case);
    }
    let status = if failed > 0 {
        "failed"
    } else if blocked > 0 {
        "blocked"
    } else {
        "passed"
    };
    json!({
        "formatVersion":1,"mode":mode,"status":status,
        "clock":if matches!(target,Target::Timed(..)) { "controlled-ms" } else { "server-elapsed-ms" },
        "recordedAtUnixMs":SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_millis(),
        "codeCommit":env::var("SAFEFLOW_COMMIT").ok(), "oracleCommit":ORACLE,
        "bitOrder":["windowOpen","acOn","fanOn"],
        "summary":{"passedCases":passed,"blockedCases":blocked,"failedCases":failed,
            "decisionRows":expected_allow+expected_deny,
            "falseAllow":{"count":false_allow,"outOf":expected_deny},
            "falseDeny":{"count":false_deny,"outOf":expected_allow},
            "invalidRows":invalid,"unscoredRows":unscored,"unattemptedRows":missing.len()},
        "unattempted":missing, "cases":cases
    })
}

pub fn save(report: &Value) {
    if let Some(directory) = env::var_os("SAFEFLOW_EVIDENCE_DIR") {
        let path =
            PathBuf::from(directory).join(format!("{}.json", report["mode"].as_str().unwrap()));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .unwrap();
        use std::io::Write;
        let mut writer = std::io::BufWriter::new(file);
        serde_json::to_writer_pretty(&mut writer, report).unwrap();
        writer.flush().unwrap();
    }
}
