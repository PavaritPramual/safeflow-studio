use super::{Failure, Key, Mismatch, Prepared, Proof, Request, sha256};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum Scope {
    /// The two T1 illustrations. Never equivalent to running the open system.
    Sample,
    Open,
    Driver {
        case_id: String,
        input_sha256: String,
    },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Property {
    pub id: String,
    pub sub_id: String,
    pub mode: String,
    pub kind: String,
    pub operator: String,
    pub predicate: String,
    pub meaning: String,
    pub expected_raw: bool,
    pub proof: Proof,
    pub required_when: String,
}
impl Property {
    pub fn key(&self) -> Key {
        Key {
            id: self.id.clone(),
            sub_id: self.sub_id.clone(),
        }
    }
    pub fn query(&self) -> String {
        if self.operator == "-->" {
            self.predicate.clone()
        } else {
            format!("{} {}", self.operator, self.predicate)
        }
    }
}

#[derive(Deserialize)]
pub struct Registry {
    pub schema: String,
    pub aggregate: String,
    pub properties: Vec<Property>,
}

pub struct Inputs<'a> {
    /// Already canonical bytes from the independently pinned model and P*.
    pub model: &'a [u8],
    pub oracle: &'a [u8],
    /// Reviewed Git bytes of j1-properties.json and the selected reference.
    /// For open/driver the latter is the exact JSON list of selected properties.
    pub registry: &'a [u8],
    pub reference: &'a [u8],
    pub driver: Option<&'a [u8]>,
}

#[derive(Deserialize)]
struct Sample {
    aggregate: String,
    properties: Vec<SampleRow>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SampleRow {
    id: String,
    sub_id: String,
    kind: String,
    operator: String,
    predicate: String,
    observation: String,
    expected_raw: bool,
    required: bool,
}

impl Inputs<'_> {
    pub fn validate(&self, job: &Request) -> Result<Vec<Property>, Failure> {
        use Failure::InvalidInput as bad;
        for (bytes, pin, name) in [
            (self.model, &job.semantic_hash, "model"),
            (self.oracle, &job.oracle_hash, "P*"),
            (self.registry, &job.registry_sha256, "registry"),
            (self.reference, &job.reference_sha256, "reference"),
        ] {
            if bytes.is_empty() || sha256(bytes) != *pin {
                return Err(bad(name));
            }
        }
        let definition: serde_json::Value =
            serde_json::from_slice(self.model).map_err(|_| bad("model"))?;
        if serde_json::to_vec(&definition).map_err(|_| bad("model"))? != self.model
            || definition["schemaVersion"] != "safeflow.model/0.4-draft.1"
            || definition["profile"] != "home-timed"
            || definition["timeUnit"] != "ms"
            || definition["model"]["id"] != "smart-home"
        {
            return Err(bad("model"));
        }
        let policy: serde_json::Value =
            serde_json::from_slice(self.oracle).map_err(|_| bad("P*"))?;
        if serde_json::to_vec(&policy).map_err(|_| bad("P*"))? != self.oracle
            || policy["id"] != "home-P-star-p1"
            || policy["revision"] != 1
            || policy["units"] != "ms"
            || job.reference_rest_ms != 180000
            || policy["T_ref"] != job.reference_rest_ms
        {
            return Err(bad("P*"));
        }
        let registry: Registry =
            serde_json::from_slice(self.registry).map_err(|_| bad("registry"))?;
        if registry.schema != "j1-properties/draft-2"
            || registry.aggregate != "all-required"
            || registry.properties.len() != 27
        {
            return Err(bad("registry"));
        }
        let mut keys = BTreeSet::new();
        let mut counts = [0; 3];
        for p in &registry.properties {
            if !keys.insert(p.key())
                || [&p.id, &p.sub_id, &p.meaning, &p.predicate]
                    .iter()
                    .any(|x| x.trim().is_empty())
                || p.predicate.contains(['\n', '\r'])
            {
                return Err(bad("property"));
            }
            match (
                p.kind.as_str(),
                p.operator.as_str(),
                p.expected_raw,
                p.proof,
            ) {
                ("invariant", "A[]", true, Proof::Complete)
                | ("reachability", "E<>", true, Proof::Witness) => {}
                ("invariant", "A[]", false, Proof::Counterexample) if p.id == "NO_WA_ALWAYS" => {}
                ("leads-to", "-->", true, Proof::Complete) if p.predicate.contains(" --> ") => {}
                _ => return Err(bad("operator/proof")),
            }
            match (p.mode.as_str(), p.required_when.as_str(), p.id.as_str()) {
                ("open", "always", _) => counts[0] += 1,
                ("open", "normal-input-can-return-invalid", "NO_UNEXPECTED_INVALID") => {
                    counts[1] += 1
                }
                ("driver", "always", "DRIVER") => counts[2] += 1,
                _ => return Err(bad("mode")),
            }
        }
        if counts != [23, 1, 3] {
            return Err(bad("registry scope"));
        }
        let driver = match (&job.scope, self.driver) {
            (
                Scope::Driver {
                    case_id,
                    input_sha256,
                },
                Some(bytes),
            ) if !case_id.trim().is_empty()
                && !bytes.is_empty()
                && sha256(bytes) == *input_sha256 =>
            {
                true
            }
            (Scope::Open | Scope::Sample, None) => false,
            _ => return Err(bad("driver")),
        };
        // Include the conditional invalid check in every open J1 job.
        let selected: Vec<_> = registry
            .properties
            .into_iter()
            .filter(|p| match job.scope {
                Scope::Sample => {
                    matches!(p.id.as_str(), "NO_EARLY" | "NO_FALSE_DENY")
                        && p.sub_id == "main"
                        && p.mode == "open"
                }
                _ => (p.mode == "driver") == driver,
            })
            .collect();
        if job.scope == Scope::Sample {
            let sample: Sample =
                serde_json::from_slice(self.reference).map_err(|_| bad("sample"))?;
            if sample.aggregate != "all-required"
                || sample.properties.len() != 2
                || selected.len() != 2
            {
                return Err(bad("sample"));
            }
            for p in &selected {
                if !sample.properties.iter().any(|s| {
                    s.id == p.id
                        && s.sub_id == p.sub_id
                        && s.kind == p.kind
                        && s.operator == p.operator
                        && s.predicate == p.predicate
                        && s.expected_raw == p.expected_raw
                        && s.required
                        && s.predicate.strip_prefix('!') == Some(s.observation.as_str())
                }) {
                    return Err(bad("sample property"));
                }
            }
        } else if serde_json::to_vec(&selected).map_err(|_| bad("reference"))? != self.reference {
            return Err(bad("reference"));
        }
        Ok(selected)
    }
}

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct Mapping {
    pub id: String,
    pub sub_id: String,
    pub file: String,
    pub formula_number: usize,
    pub line: usize,
}
impl Mapping {
    pub fn key(&self) -> Key {
        Key {
            id: self.id.clone(),
            sub_id: self.sub_id.clone(),
        }
    }
}

pub(super) fn check_mapping(
    properties: &[Property],
    files: &Prepared,
) -> Result<Vec<Mapping>, Failure> {
    use Failure::InvalidInput as bad;
    let map: Vec<Mapping> = serde_json::from_slice(&files.mapping).map_err(|_| bad("mapping"))?;
    let queries: Vec<_> = std::str::from_utf8(&files.queries)
        .map_err(|_| bad("queries"))?
        .lines()
        .collect();
    if files.xml.is_empty() || map.len() != properties.len() || queries.len() != properties.len() {
        return Err(bad("prepared file count"));
    }
    let mut ids = BTreeSet::new();
    let mut positions = BTreeSet::new();
    let mut problems = Vec::new();
    for row in &map {
        let key = row.key();
        let expected = properties.iter().find(|p| p.key() == key);
        let reason = if !ids.insert(key.clone()) || expected.is_none() {
            "unknown or duplicate property"
        } else if row.file != "sample.q"
            || row.line == 0
            || row.line != row.formula_number
            || row.line > queries.len()
            || !positions.insert(row.line)
        {
            "invalid location"
        } else if expected.is_none_or(|p| p.query() != queries[row.line - 1]) {
            "query differs from registry"
        } else {
            continue;
        };
        problems.push(Mismatch {
            key,
            file: row.file.clone(),
            formula: row.formula_number,
            line: row.line,
            reason,
        });
    }
    if problems.is_empty() {
        Ok(map)
    } else {
        Err(Failure::InvalidMapping(problems))
    }
}
