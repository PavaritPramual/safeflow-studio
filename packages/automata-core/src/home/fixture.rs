//! Validate and canonicalize the restricted home definition. No activation, request deserialization or selection of a live policy.
use super::{
    BASE_PROFILE, DECISION_ORDER, SCHEMA, binding_kind, bindings, check_id, validate_candidate,
};
use crate::evidence::{canonical_bytes, sha256};
use crate::{Guard, Issue, Location, Model, Reference, State, Transition, model::MAX_MS};
use serde::{
    Deserialize, Deserializer,
    de::{self, DeserializeSeed, MapAccess, SeqAccess, Visitor},
};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
};

fn token(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}

// serde_json::Value alone would discard duplicate keys. Check decoded names
// before inserting each member, including nested maps and layout.
struct Read<'a> {
    history: bool,
    path: String,
    issue: &'a mut Option<Issue>,
}
impl Read<'_> {
    fn error<E: de::Error>(&mut self, code: &'static str) -> E {
        *self.issue = Some(Issue::new(code, &self.path, ""));
        E::custom(code)
    }
}
impl<'de> DeserializeSeed<'de> for Read<'_> {
    type Value = Value;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Value, D::Error> {
        d.deserialize_any(self)
    }
}
impl<'de> Visitor<'de> for Read<'_> {
    type Value = Value;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("home fixture JSON")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Value, A::Error> {
        let mut obj = serde_json::Map::new();
        while let Some(key) = map.next_key::<String>()? {
            let mut child = Read {
                path: format!("{}/{}", self.path, token(&key)),
                issue: self.issue,
                history: self.history,
            };
            if obj.contains_key(&key) {
                return Err(child.error("DUPLICATE_KEY"));
            }
            obj.insert(key, map.next_value_seed(child)?);
        }
        Ok(Value::Object(obj))
    }
    fn visit_seq<A: SeqAccess<'de>>(mut self, mut seq: A) -> Result<Value, A::Error> {
        let mut a = vec![];
        while let Some(item) = seq.next_element_seed(Read {
            path: format!("{}/{}", self.path, a.len()),
            issue: self.issue,
            history: self.history,
        })? {
            a.push(item);
        }
        // Serde can deserialize a struct from a positional array. The JSON
        // schema requires named members, including nested nodes and edges.
        let list = matches!(
            self.path.as_str(),
            "/definition/decisionOrder"
                | "/definition/locations"
                | "/definition/bindings"
                | "/definition/clocks"
                | "/definition/transitions"
                | "/definition/rules"
                | "/definition/activeRuleIds"
        ) || self
            .path
            .strip_prefix("/definition/transitions/")
            .and_then(|p| p.split_once('/'))
            .is_some_and(|(i, key)| i.parse::<usize>().is_ok() && matches!(key, "guard" | "reset"));
        if !self.history && !list {
            return Err(self.error("INVALID_SHAPE"));
        }
        Ok(Value::Array(a))
    }
    fn visit_unit<E: de::Error>(self) -> Result<Value, E> {
        if self.history {
            Ok(Value::Null)
        } else {
            Err(E::custom("null definition member"))
        }
    }
    fn visit_bool<E>(self, b: bool) -> Result<Value, E> {
        Ok(b.into())
    }
    fn visit_str<E>(self, s: &str) -> Result<Value, E> {
        Ok(s.into())
    }
    fn visit_u64<E: de::Error>(mut self, n: u64) -> Result<Value, E> {
        if n > MAX_MS {
            return Err(self.error("NUMBER_OUT_OF_RANGE"));
        }
        Ok(n.into())
    }
    fn visit_i64<E: de::Error>(mut self, n: i64) -> Result<Value, E> {
        if self.path.starts_with("/layout/") && n.unsigned_abs() <= MAX_MS {
            return Ok(n.into());
        }
        Err(self.error("NUMBER_OUT_OF_RANGE"))
    }
    fn visit_f64<E: de::Error>(mut self, _: f64) -> Result<Value, E> {
        Err(self.error("NUMBER_OUT_OF_RANGE"))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    definition: Definition,
    layout: BTreeMap<String, Position>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Position {
    #[serde(rename = "x")]
    _x: i64,
    #[serde(rename = "y")]
    _y: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Definition {
    schema_version: String,
    profile: String,
    model: Version,
    time_unit: String,
    decision_order: Vec<String>,
    initial: State,
    locations: Vec<Node>,
    bindings: Vec<Binding>,
    clocks: Vec<Clock>,
    transitions: Vec<Edge>,
    rules: Vec<Predicate>,
    active_rule_ids: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Version {
    id: String,
    revision: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Node {
    id: String,
    field: String,
    value: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Binding {
    id: String,
    kind: String,
    device_id: String,
    field: String,
    value: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Clock {
    id: String,
    initial_history: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Edge {
    id: String,
    event: String,
    source_id: String,
    target_id: String,
    guard: Vec<Term>,
    update: State,
    reset: Vec<String>,
}
#[derive(Deserialize)]
#[serde(
    deny_unknown_fields,
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Term {
    Equals {
        id: String,
        field: String,
        value: bool,
    },
    ClockAtLeast {
        id: String,
        clock_id: String,
        min_ms: u64,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Predicate {
    id: String,
    revision: u64,
    forbidden: State,
}

#[derive(Debug)]
pub struct Fixture {
    pub model: Model,
    pub canonical: Vec<u8>,
    pub semantic_hash: String,
}

// On failure, look up only the named path from the original bytes. Do not
// infer an ID from positional arrays or choose between duplicate members.
struct IdPath(&'static [&'static str]);

impl<'de> DeserializeSeed<'de> for IdPath {
    type Value = String;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<String, D::Error> {
        if self.0.is_empty() {
            String::deserialize(d)
        } else {
            d.deserialize_map(self)
        }
    }
}

impl<'de> Visitor<'de> for IdPath {
    type Value = String;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("an object on the model ID path")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<String, A::Error> {
        let field = self.0[0];
        let mut id = None;
        while let Some(key) = map.next_key::<String>()? {
            if key != field {
                map.next_value::<de::IgnoredAny>()?;
            } else if id.is_some() {
                return Err(de::Error::duplicate_field(field));
            } else {
                id = Some(map.next_value_seed(IdPath(&self.0[1..]))?);
            }
        }
        id.ok_or_else(|| de::Error::missing_field(field))
    }
}

pub(crate) fn decode_history(bytes: &[u8]) -> Result<Value, Issue> {
    decode(bytes, true)
}
fn decode(bytes: &[u8], history: bool) -> Result<Value, Issue> {
    let mut decoder = serde_json::Deserializer::from_slice(bytes);
    let mut issue = None;
    Read {
        history,
        path: String::new(),
        issue: &mut issue,
    }
    .deserialize(&mut decoder)
    .and_then(|v| decoder.end().map(|_| v))
    .map_err(|_| {
        let mut error = issue.unwrap_or_else(|| Issue::new("INVALID_JSON", "", ""));
        if history {
            return error;
        }
        let mut identity = serde_json::Deserializer::from_slice(bytes);
        error.element_id = IdPath(&["definition", "model", "id"])
            .deserialize(&mut identity)
            .and_then(|id| identity.end().map(|_| id))
            .unwrap_or_default();
        error
    })
}

fn revision(n: u64, path: &str, id: &str) -> Result<u32, Issue> {
    u32::try_from(n)
        .ok()
        .filter(|&r| r > 0)
        .ok_or_else(|| Issue::new("NUMBER_OUT_OF_RANGE", path, id))
}

impl Definition {
    fn compile(self, timed_home: bool) -> Result<(Model, GuardNames), Issue> {
        let id = &self.model.id;
        let fail = |code, path| Issue::new(code, path, id);
        let schema = if timed_home {
            "safeflow.model/0.4-draft.1"
        } else {
            SCHEMA
        };
        if self.schema_version != schema {
            return Err(fail("UNKNOWN_SCHEMA", "/definition/schemaVersion"));
        }
        let timed = match (timed_home, self.profile.as_str()) {
            (false, BASE_PROFILE) => false,
            (false, "home-timed-fixture") | (true, "home-timed") => true,
            _ => return Err(fail("UNKNOWN_PROFILE", "/definition/profile")),
        };
        if timed_home && (id != "smart-home" || self.model.revision != 3) {
            return Err(fail("MODEL_VERSION_MISMATCH", "/definition/model"));
        }
        if self.time_unit != "ms" {
            return Err(fail("INVALID_UNIT", "/definition/timeUnit"));
        }
        if self.decision_order != DECISION_ORDER {
            return Err(fail("INVALID_ORDER", "/definition/decisionOrder"));
        }
        let reference = Reference::new(
            id,
            revision(self.model.revision, "/definition/model/revision", id)?,
        );
        let registry = bindings(timed);
        let mut seen = BTreeSet::new();
        for (i, b) in self.bindings.iter().enumerate() {
            let path = format!("/definition/bindings/{i}");
            check_id(&b.id, &mut seen, format!("{path}/id"))?;
            if !registry.iter().any(|&(event, device, field, value)| {
                b.id == event
                    && b.field == field
                    && b.device_id == device
                    && b.value == value
                    && b.kind == binding_kind(device)
            }) {
                return Err(Issue::new("BINDING_MISMATCH", path, &b.id));
            }
        }
        if seen.len() != registry.len() {
            return Err(fail("MISSING_BINDING", "/definition/bindings"));
        }
        if self.active_rule_ids != ["window-ac"] {
            return Err(fail("RULE_SET_MISMATCH", "/definition/activeRuleIds"));
        }
        if self.rules.len() != 1 {
            return Err(fail("RULE_SET_MISMATCH", "/definition/rules"));
        }
        let r = &self.rules[0];
        let mut rules = super::model().rules;
        rules[0].reference = Reference::new(
            &r.id,
            revision(r.revision, "/definition/rules/0/revision", &r.id)?,
        );
        rules[0].forbidden = r.forbidden.clone();
        if let Some(i) = self.clocks.iter().position(|c| c.initial_history) {
            return Err(Issue::new(
                "INITIAL_HISTORY",
                format!("/definition/clocks/{i}/initialHistory"),
                &self.clocks[i].id,
            ));
        }
        let mut names = GuardNames::new();
        let mut guards = BTreeSet::new();
        let mut transitions = vec![];
        for (i, t) in self.transitions.iter().enumerate() {
            let mut guard = vec![];
            for (j, g) in t.guard.iter().enumerate() {
                let (key, term) = match g {
                    Term::Equals { id, field, value } => (
                        id,
                        Guard::Equals {
                            field: field.clone(),
                            value: *value,
                        },
                    ),
                    Term::ClockAtLeast {
                        id,
                        clock_id,
                        min_ms,
                    } => (
                        id,
                        Guard::ClockAtLeast {
                            clock: clock_id.clone(),
                            min_ms: *min_ms,
                        },
                    ),
                };
                check_id(
                    key,
                    &mut guards,
                    format!("/definition/transitions/{i}/guard/{j}/id"),
                )?;
                guard.push((key, term));
            }
            guard.sort_by_key(|(id, _)| *id);
            if timed_home {
                names.insert(
                    t.id.clone(),
                    guard
                        .iter()
                        .map(|(id, g)| ((*id).clone(), g.clone()))
                        .collect(),
                );
            }
            transitions.push(Transition {
                id: t.id.clone(),
                event: t.event.clone(),
                source_id: t.source_id.clone(),
                target_id: t.target_id.clone(),
                guard: guard.into_iter().map(|(_, term)| term).collect(),
                reset: t.reset.clone(),
                update: t.update.clone(),
            });
        }
        let model = Model {
            reference,
            initial_state: self.initial,
            locations: self
                .locations
                .into_iter()
                .map(|n| Location::new(&n.id, &n.field, n.value))
                .collect(),
            clocks: self.clocks.into_iter().map(|c| c.id).collect(),
            rules,
            transitions,
        };
        validate_candidate(&model, timed).map_err(|mut issue| {
            if issue.code == "COMMAND_WITHOUT_TRANSITION"
                && let Some(i) = self.bindings.iter().position(|b| b.id == issue.element_id)
            {
                issue.path = format!("/definition/bindings/{i}/id");
            }
            issue
        })?;
        Ok((model, names))
    }
}

fn sort_set(v: &mut Value) {
    fn key(x: &Value) -> &str {
        x.get("id").unwrap_or(x).as_str().expect("typed ID")
    }
    v.as_array_mut()
        .expect("typed array")
        .sort_by(|a, b| key(a).cmp(key(b)));
}

/// Restricted JCS domain: accepted definition keys and strings are ASCII,
/// numbers are exact safe integers. Layout is outside the semantic identity.
pub fn inspect_fixture(bytes: &[u8]) -> Result<Fixture, Issue> {
    inspect(bytes, false).map(|(fixture, _)| fixture)
}

pub(super) type GuardNames = BTreeMap<String, Vec<(String, Guard)>>;

pub(super) fn inspect(bytes: &[u8], timed_home: bool) -> Result<(Fixture, GuardNames), Issue> {
    let mut raw = decode(bytes, false)?;
    let doc: Document = serde_path_to_error::deserialize(&raw).map_err(|e| {
        use serde_path_to_error::Segment;
        let mut path = String::new();
        for segment in e.path() {
            match segment {
                Segment::Map { key } => path.push_str(&format!("/{}", token(key))),
                Segment::Seq { index } => path.push_str(&format!("/{index}")),
                _ => {}
            }
        }
        let code = if e.inner().to_string().starts_with("unknown field") {
            "UNKNOWN_FIELD"
        } else {
            "INVALID_SHAPE"
        };
        Issue::new(
            code,
            path,
            raw["definition"]["model"]["id"]
                .as_str()
                .unwrap_or("smart-home"),
        )
    })?;
    let (mut model, names) = doc.definition.compile(timed_home)?;
    for key in doc.layout.keys() {
        if model.location(key).is_none() {
            return Err(Issue::new(
                "UNKNOWN_LOCATION",
                format!("/layout/{}", token(key)),
                key,
            ));
        }
    }
    let def = &mut raw["definition"];
    for key in [
        "locations",
        "bindings",
        "clocks",
        "transitions",
        "rules",
        "activeRuleIds",
    ] {
        sort_set(&mut def[key]);
    }
    for t in def["transitions"].as_array_mut().unwrap() {
        sort_set(&mut t["guard"]);
        sort_set(&mut t["reset"]);
    }

    // Execute in the same order as the canonical definition. Indices in
    // errors above still refer to the original document.
    model.transitions.sort_by(|a, b| a.id.cmp(&b.id));
    let canonical = canonical_bytes(def);
    let semantic_hash = sha256(&canonical);
    Ok((
        Fixture {
            model,
            canonical,
            semantic_hash,
        },
        names,
    ))
}
