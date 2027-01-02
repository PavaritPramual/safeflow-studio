use super::{Failure, Key, Property, Request, Source, registry::Mapping};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Proof {
    Complete,
    Witness,
    Counterexample,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Verdict {
    Passed,
    Failed,
    Inconclusive,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Row {
    pub id: String,
    pub sub_id: String,
    pub formula_number: usize,
    pub raw: Option<bool>,
    pub raw_file: String,
    pub line: usize,
    pub proof: Option<Proof>,
    pub trace: Option<String>,
    pub error: Option<String>,
    pub verdict: Verdict,
}

#[derive(Debug, Serialize)]
pub struct ResultRow {
    pub key: Key,
    pub formula_number: usize,
    pub raw_line: usize,
    pub raw: Option<bool>,
    pub verdict: Verdict,
}

#[derive(Debug)]
pub struct Output {
    pub schema: String,
    pub request: Request,
    pub source: Source,
    pub files: BTreeMap<String, String>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub exit_code: Option<i32>,
    pub rows: Vec<Row>,
    pub traces: BTreeMap<String, Vec<u8>>,
    pub verdict: Verdict,
}

impl Output {
    pub fn hashes(&self) -> BTreeMap<String, String> {
        let mut hashes = BTreeMap::from([
            ("mock-results.txt".to_owned(), super::sha256(&self.stdout)),
            ("stderr.txt".to_owned(), super::sha256(&self.stderr)),
        ]);
        for (name, bytes) in &self.traces {
            hashes.insert(format!("traces/{name}"), super::sha256(bytes));
        }
        hashes
    }
}

// The T3a evidence format records one numbered verdict per line. Reject
// non-matching providers until their native raw reader is supplied in T3b.
struct RawLine<'a> {
    line: usize,
    value: Option<bool>,
    error: Option<&'a str>,
}
fn read_lines(output: &Output) -> Result<BTreeMap<usize, RawLine<'_>>, Failure> {
    let mut raw = BTreeMap::new();
    let text =
        std::str::from_utf8(&output.stdout).map_err(|_| Failure::Inconclusive("unreadable"))?;
    for (i, line) in text.lines().enumerate() {
        let Some((number, word)) = line.split_once(' ') else {
            return Err(Failure::Inconclusive("unreadable"));
        };
        let n = number
            .parse::<usize>()
            .map_err(|_| Failure::InvalidReport("formula number"))?;
        let value = match word {
            "true" => Some(true),
            "false" => Some(false),
            "timeout" | "unreadable" => None,
            _ => return Err(Failure::Inconclusive("unreadable")),
        };
        if n == 0
            || raw
                .insert(
                    n,
                    RawLine {
                        line: i + 1,
                        value,
                        error: value.is_none().then_some(word),
                    },
                )
                .is_some()
        {
            return Err(Failure::InvalidReport("duplicate or zero raw number"));
        }
    }
    Ok(raw)
}

pub(super) fn check(
    job: &Request,
    source: Source,
    properties: &[Property],
    map: &[Mapping],
    output: &Output,
    results: &mut Vec<ResultRow>,
) -> Result<Verdict, Failure> {
    use Failure::InvalidReport as bad;
    use Verdict::*;
    if output.request != *job
        || output.source != source
        || output.schema != "verification-report/draft-2"
    {
        return Err(bad("job, version or source"));
    }
    if source != Source::Mock {
        return Err(Failure::Inconclusive("native reader unavailable"));
    }
    let raw = read_lines(output)?;
    let mut aggregate = Passed;
    let mut invalid = output.rows.len() != map.len() || raw.len() != map.len();
    let mut traces = BTreeSet::new();
    // Pair only by the frozen mapping. Report order and truth values cannot choose a key.
    for property in properties {
        let key = property.key();
        let m = map
            .iter()
            .find(|m| m.key() == key)
            .ok_or(bad("missing mapping"))?;
        let Some(&RawLine { line, value, error }) = raw.get(&m.formula_number) else {
            invalid = true;
            continue;
        };
        let mut rows = output
            .rows
            .iter()
            .filter(|r| r.id == key.id && r.sub_id == key.sub_id);
        let row = rows.next();
        let correct_location = row.is_some_and(|r| {
            r.formula_number == m.formula_number
                && r.raw_file == "mock-results.txt"
                && r.line == line
                && r.raw == value
        });
        if !correct_location || rows.next().is_some() {
            invalid = true;
        }
        let evidence = row.is_some_and(|r| {
            let recorded = r.trace.as_ref().is_some_and(|name| {
                !name.is_empty()
                    && name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                    && name != "."
                    && name != ".."
                    && traces.insert(name.clone())
                    && output
                        .traces
                        .get(name)
                        .is_some_and(|bytes| !bytes.is_empty())
            });
            r.proof == Some(property.proof)
                && r.error.is_none()
                && if property.proof == Proof::Complete {
                    r.trace.is_none()
                } else {
                    recorded
                }
        });
        let verdict = match value {
            Some(v) if v != property.expected_raw => Failed,
            Some(_) if evidence && correct_location => Passed,
            _ => Inconclusive,
        };
        if row.is_some_and(|r| {
            r.verdict != verdict
                || (value.is_none()
                    && (r.error.as_deref() != error || r.proof.is_some() || r.trace.is_some()))
        }) {
            invalid = true;
        }
        if verdict == Failed || aggregate == Passed {
            aggregate = verdict;
        }
        results.push(ResultRow {
            key,
            formula_number: m.formula_number,
            raw_line: line,
            raw: value,
            verdict,
        });
    }
    if invalid || traces.len() != output.traces.len() || output.verdict != aggregate {
        return Err(bad("row, location, proof or verdict"));
    }
    if output.exit_code != Some(0) && aggregate != Failed {
        return Ok(Inconclusive);
    }
    Ok(aggregate)
}
