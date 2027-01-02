//! Validate the timed projection, without inferring or repairing simulator data.
use super::{canonical_bytes, sha256};
use crate::{
    Issue,
    home::{TimedHome, decode_history},
};
use serde_json::Value;

pub const TIMED_TRACE_SCHEMA: &str = "safeflow.home-trace/0.4-draft.1";
fn error(path: &str) -> Issue {
    Issue::new("INVALID_TIMED_HISTORY", path, "smart-home")
}

fn fields(v: &Value, path: &str, required: &str, optional: &str) -> Result<(), Issue> {
    let object = v.as_object().ok_or_else(|| error(path))?;
    for k in required.split_whitespace() {
        if !object.contains_key(k) {
            return Err(error(&format!("{path}/{k}")));
        }
    }
    for k in object.keys() {
        if !required
            .split_whitespace()
            .chain(optional.split_whitespace())
            .any(|s| s == k)
        {
            return Err(error(&format!("{path}/{k}")));
        }
    }
    Ok(())
}

fn time(v: &Value, live: bool) -> Option<u128> {
    if !live {
        return v.as_u64().map(u128::from);
    }
    let s = v.as_str()?;
    let t = s.parse::<u128>().ok()?;
    (s == t.to_string()).then_some(t)
}
fn bits(v: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| s.len() == 3 && s.bytes().all(|b| matches!(b, b'0' | b'1')))
}
fn text(v: &Value) -> bool {
    v.as_str().is_some_and(|s| !s.trim().is_empty())
}
fn ids(v: &Value) -> bool {
    v.as_array().is_some_and(|a| a.iter().all(text))
}
fn check_step(e: &Value, i: usize, live: bool) -> Result<(), Issue> {
    let path = format!("/entries/{i}");
    let invalid = || error(&path);
    let common = "sequence requestId source receivedAt evaluatedAt changedAt stateBefore clockBefore elapsedMs violatedBefore attemptCount attempts stateAfter violatedAfter clockAfter runStatus failureReason";
    let event = e["source"] == "external-event";
    let extra = if event {
        "event"
    } else {
        "command observedAt outcome reasonCode evaluatedTransitionId relatedTransitionIds failedGuardIds relatedRuleIds candidateViolations predictedState proposedReset execution appliedTransitionId readStatus observedState confirmedReset resetConsistency"
    };
    fields(
        e,
        &path,
        &format!("{common} {extra} {}", if live { "elapsedNs" } else { "" }),
        if event { "" } else { "diagnostic" },
    )?;
    let valid_time = |v: &Value| v.is_null() || time(v, live).is_some();
    let received = time(&e["receivedAt"], live).ok_or_else(invalid)?;
    let evaluated = time(&e["evaluatedAt"], live).ok_or_else(invalid)?;
    if e["sequence"] != i + 1
        || !text(&e["requestId"])
        || received > evaluated
        || !valid_time(&e["changedAt"])
        || !bits(&e["stateBefore"])
        || !(e["stateAfter"].is_null() || bits(&e["stateAfter"]))
        || !(e["elapsedMs"].is_null() || e["elapsedMs"].is_u64())
        || !(e["violatedAfter"].is_null() || ids(&e["violatedAfter"]))
        || !(e["violatedBefore"].is_null() || ids(&e["violatedBefore"]))
        || !matches!(
            e["runStatus"].as_str(),
            Some("running" | "halted" | "completed")
        )
        || !(e["failureReason"].is_null() || text(&e["failureReason"]))
    {
        return Err(invalid());
    }
    if live && !e["elapsedNs"].is_null() {
        let elapsed = time(&e["elapsedNs"], true).ok_or_else(invalid)?;
        if elapsed > evaluated
            || Some(elapsed / 1_000_000) != e["elapsedMs"].as_u64().map(u128::from)
        {
            return Err(invalid());
        }
    } else if live && !e["elapsedMs"].is_null() {
        return Err(invalid());
    }
    for key in ["clockBefore", "clockAfter"] {
        fields(
            &e[key],
            &format!("{path}/{key}"),
            "lastOffObservedAt modelResetAt",
            "",
        )?;
        if !valid_time(&e[key]["lastOffObservedAt"]) || !valid_time(&e[key]["modelResetAt"]) {
            return Err(invalid());
        }
    }
    let attempts = e["attempts"].as_array().ok_or_else(invalid)?;
    if e["attemptCount"] != attempts.len() {
        return Err(invalid());
    }
    for (j, a) in attempts.iter().enumerate() {
        fields(
            a,
            &format!("{path}/attempts/{j}"),
            "ordinal target command sentAt acknowledgment changed",
            "",
        )?;
        if a["ordinal"] != j + 1
            || time(&a["sentAt"], live).is_none()
            || !text(&a["target"])
            || !text(&a["command"])
            || !text(&a["acknowledgment"])
            || !(a["changed"].is_boolean() || a["changed"].is_null())
        {
            return Err(invalid());
        }
    }
    if event {
        if !attempts.is_empty()
            || !matches!(e["event"].as_str(), Some("window.open" | "window.close"))
        {
            return Err(invalid());
        }
        return Ok(());
    }
    if let Some(d) = e.get("diagnostic") {
        fields(d, &format!("{path}/diagnostic"), "path code", "")?;
        if !text(&d["path"]) || !text(&d["code"]) {
            return Err(invalid());
        }
    }
    for key in [
        "relatedTransitionIds",
        "relatedRuleIds",
        "proposedReset",
        "confirmedReset",
    ] {
        if !ids(&e[key]) {
            return Err(invalid());
        }
    }
    for key in ["failedGuardIds", "candidateViolations"] {
        if !e[key].is_null() && !ids(&e[key]) {
            return Err(invalid());
        }
    }
    for key in ["evaluatedTransitionId", "appliedTransitionId"] {
        if !e[key].is_null() && !text(&e[key]) {
            return Err(invalid());
        }
    }
    if e["source"]
        != if live {
            "live-command"
        } else {
            "controlled-command"
        }
        || !text(&e["command"])
        || !text(&e["reasonCode"])
        || !valid_time(&e["observedAt"])
        || !matches!(e["outcome"].as_str(), Some("allow" | "deny" | "invalid"))
        || !matches!(
            e["execution"].as_str(),
            Some("applied" | "skipped" | "mismatch" | "unknown" | "failed")
        )
        || !(e["resetConsistency"].is_null() || e["resetConsistency"].is_boolean())
        || !(e["predictedState"].is_null() || bits(&e["predictedState"]))
    {
        return Err(invalid());
    }
    let read_ok = match e["readStatus"].as_str() {
        Some("observed") => {
            bits(&e["observedState"])
                && e["observedState"] == e["stateAfter"]
                && !e["observedAt"].is_null()
                && ids(&e["violatedAfter"])
        }
        Some("notRead") => e["observedState"].is_null() && e["observedAt"].is_null(),
        Some("unknown") => {
            ["observedState", "observedAt", "stateAfter", "violatedAfter"]
                .iter()
                .all(|k| e[*k].is_null())
                && e["execution"] == "unknown"
                && e["runStatus"] == "halted"
                && e["confirmedReset"] == serde_json::json!([])
        }
        _ => false,
    };
    if !read_ok {
        return Err(invalid());
    }
    Ok(())
}

impl TimedHome {
    /// Hash only the J1 history object (not the response, retry or export envelope).
    /// Structural checks do not attest that the supplied observations actually happened.
    pub fn trace_digest(&self, history: &[u8]) -> Result<String, Issue> {
        let mut h = decode_history(history)?;
        fields(
            &h,
            "",
            "schema runId caseId mode clockSource unit initialState binding builds entries",
            "",
        )?;
        let live = match h["mode"].as_str() {
            Some("live") if h["unit"] == "ns" => true,
            Some("controlled") if h["unit"] == "ms" => false,
            _ => return Err(error("/mode")),
        };
        if h["schema"] != TIMED_TRACE_SCHEMA
            || h["initialState"] != "010"
            || !["runId", "caseId", "clockSource"]
                .iter()
                .all(|k| text(&h[*k]))
        {
            return Err(error("/schema"));
        }
        let b = &h["binding"];
        fields(
            b,
            "/binding",
            "modelId revision ruleId ruleRevision semanticHash oracleHash T_ref",
            "",
        )?;
        if b["semanticHash"] != self.semantic_hash()
            || b["modelId"] != self.model().reference.id
            || b["revision"] != self.model().reference.version
            || b["ruleId"] != "window-ac"
            || b["ruleRevision"] != 1
            || b["T_ref"] != 180000
            || !b["oracleHash"].as_str().is_some_and(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
            })
        {
            return Err(error("/binding"));
        }
        fields(&h["builds"], "/builds", "core adapter simulator suite", "")?;
        if !["core", "adapter", "simulator", "suite"]
            .iter()
            .all(|k| text(&h["builds"][*k]))
        {
            return Err(error("/builds"));
        }
        let mut prior = 0;
        let mut seen = std::collections::BTreeSet::new();
        let mut state = &h["initialState"];
        for (i, e) in h["entries"]
            .as_array()
            .ok_or_else(|| error("/entries"))?
            .iter()
            .enumerate()
        {
            check_step(e, i, live)?;
            let t = time(&e["evaluatedAt"], live).ok_or_else(|| error("/entries"))?;
            if t < prior
                || !seen.insert(e["requestId"].as_str())
                || *state != e["stateBefore"]
                || (i > 0 && h["entries"][i - 1]["runStatus"] != "running")
            {
                return Err(error(&format!("/entries/{i}")));
            }
            state = &e["stateAfter"];
            prior = t;
        }
        Ok(sha256(&canonical_bytes(&mut h)))
    }
}
