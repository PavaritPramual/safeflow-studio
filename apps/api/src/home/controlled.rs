//! Controlled experiment time. A queue belongs to one run and has a single writer.
//! The caller supplies the evaluator. Scheduling never decides policy or writes devices.
use super::WindowEvent;
use serde::Deserialize;
use std::collections::{HashMap, HashSet, VecDeque};

pub const MAX_MS: u64 = (1 << 53) - 1;

// Keep the timed vocabulary separate from the v1 pilot's HomeCommand.
#[derive(Clone, Copy, Debug, Deserialize, serde::Serialize, Eq, PartialEq)]
pub enum Command {
    #[serde(rename = "ac.off")]
    AcOff,
    #[serde(rename = "ac.on")]
    AcOn,
    #[serde(rename = "fan.on")]
    FanOn,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
pub enum Request {
    Event {
        expected_run_id: String,
        request_id: String,
        #[serde(rename = "type", deserialize_with = "crate::operation")]
        event: WindowEvent,
    },
    Command {
        expected_run_id: String,
        request_id: String,
        #[serde(deserialize_with = "crate::operation")]
        command: Command,
    },
}

impl Request {
    pub(super) fn ids(&self) -> (&str, &str) {
        match self {
            Self::Event {
                expected_run_id,
                request_id,
                ..
            }
            | Self::Command {
                expected_run_id,
                request_id,
                ..
            } => (expected_run_id, request_id),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(from = "WireInput")]
pub struct Input {
    pub input_index: usize,
    pub request: Request,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(from = "WireBatch")]
pub struct Batch {
    pub group_id: String,
    pub at_ms: u64,
    pub closed: bool,
    pub inputs: Vec<Input>,
}

// Struct deserialization also accepts positional arrays. Untagged struct
// variants require a map and keep duplicate keys visible at every level.
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
enum WireInput {
    Object {
        input_index: usize,
        request: Request,
    },
}

impl From<WireInput> for Input {
    fn from(
        WireInput::Object {
            input_index,
            request,
        }: WireInput,
    ) -> Self {
        Self {
            input_index,
            request,
        }
    }
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
enum WireBatch {
    Object {
        group_id: String,
        at_ms: u64,
        closed: bool,
        inputs: Vec<Input>,
    },
}

impl From<WireBatch> for Batch {
    fn from(
        WireBatch::Object {
            group_id,
            at_ms,
            closed,
            inputs,
        }: WireBatch,
    ) -> Self {
        Self {
            group_id,
            at_ms,
            closed,
            inputs,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    Malformed,
    StaleRun,
    Conflict,
    Late,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Retry<'a, R> {
    Pending,
    Complete(&'a R),
}

struct Record<R> {
    group_id: String,
    at_ms: u64,
    input: Input,
    reply: Option<R>,
}

pub struct Queue<R> {
    run_id: String,
    last_ms: Option<u64>,
    groups: HashSet<String>,
    records: HashMap<String, Record<R>>,
    pending: VecDeque<String>,
    sequence: usize,
}

impl<R> Queue<R> {
    pub fn new(run_id: String) -> Self {
        Self {
            run_id,
            last_ms: None,
            groups: HashSet::new(),
            records: HashMap::new(),
            pending: VecDeque::new(),
            sequence: 0,
        }
    }

    // Look up an individual retry before applying the closed-time barrier.
    // A hit refers to the original work, including a denial or failure.
    pub fn lookup(
        &self,
        group: &str,
        at_ms: u64,
        input: &Input,
    ) -> Result<Option<Retry<'_, R>>, Error> {
        let (run, id) = input.request.ids();
        if run.trim().is_empty()
            || id.trim().is_empty()
            || group.trim().is_empty()
            || input.input_index == 0
            || at_ms > MAX_MS
        {
            return Err(Error::Malformed);
        }
        if run != self.run_id {
            return Err(Error::StaleRun);
        }
        if let Some(record) = self.records.get(id) {
            if record.group_id != group || record.at_ms != at_ms || record.input != *input {
                return Err(Error::Conflict);
            }
            return Ok(Some(match &record.reply {
                Some(reply) => Retry::Complete(reply),
                None => Retry::Pending,
            }));
        }
        if self.last_ms.is_some_and(|ms| at_ms <= ms) || self.groups.contains(group) {
            return Err(Error::Late);
        }
        Ok(None)
    }

    /// Admit a new group atomically. A retry of one or more already admitted
    /// inputs is a no-op. Use lookup to join pending work or recover each reply.
    pub fn enqueue(&mut self, mut batch: Batch) -> Result<(), Error> {
        if !batch.closed || batch.inputs.is_empty() {
            return Err(Error::Malformed);
        }
        let mut seen = HashSet::new();
        let mut retries = 0;
        for (offset, input) in batch.inputs.iter().enumerate() {
            let previous = self.lookup(&batch.group_id, batch.at_ms, input)?;
            if !seen.insert(input.request.ids().1) {
                return Err(Error::Conflict);
            }
            if previous.is_some() {
                retries += 1;
            } else if input.input_index != self.records.len() + offset + 1 {
                return Err(Error::Malformed);
            }
        }
        if retries != 0 {
            return if retries == batch.inputs.len() {
                Ok(())
            } else {
                Err(Error::Conflict)
            };
        }

        // Stable partition within this timestamp only. Never sort a recorded history.
        batch
            .inputs
            .sort_by_key(|i| matches!(i.request, Request::Command { .. }));
        for input in batch.inputs {
            let id = input.request.ids().1.to_owned();
            self.pending.push_back(id.clone());
            self.records.insert(
                id,
                Record {
                    group_id: batch.group_id.clone(),
                    at_ms: batch.at_ms,
                    input,
                    reply: None,
                },
            );
        }
        self.groups.insert(batch.group_id);
        self.last_ms = Some(batch.at_ms);
        Ok(())
    }

    pub fn process_next(&mut self, evaluate: impl FnOnce(usize, u64, &Input) -> R) -> Option<&R> {
        let id = self.pending.pop_front()?;
        let record = self.records.get_mut(&id).expect("admitted request");
        self.sequence += 1;
        Some(
            record
                .reply
                .insert(evaluate(self.sequence, record.at_ms, &record.input)),
        )
    }
}

/// Scheduling projection of a recorded step, separate from outcome/digest validation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecordedStep {
    pub sequence: usize,
    pub at_ms: u64,
    pub group_id: String,
    pub input: Input,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReplayError {
    MalformedHistory,
    UnsupportedSchema,
    WrongClock,
    InvalidRun,
    EmptyHistory,
    InvalidBatch(usize),
    InvalidEntry(usize),
}

// The J1 history stores the run once at the top. Original admission supplies
// group and input index. If a projection repeats either, it must still agree.
fn matches_entry(row: &serde_json::Value, sequence: usize, expected: &Record<()>) -> bool {
    let input = &expected.input;
    if row["sequence"] != sequence
        || row["requestId"] != input.request.ids().1
        || row["receivedAt"] != expected.at_ms
        || row["evaluatedAt"] != expected.at_ms
        || row.get("runId").is_some()
        || row.get("groupId").is_some_and(|g| g != &expected.group_id)
        || row
            .get("inputIndex")
            .is_some_and(|i| *i != input.input_index)
    {
        return false;
    }
    match &input.request {
        Request::Command { command, .. } => {
            row["source"] == "controlled-command"
                && row["command"] == serde_json::json!(command)
                && row.get("event").is_none()
        }
        Request::Event { event, .. } => {
            row["source"] == "external-event"
                && row["event"] == serde_json::json!(event)
                && row.get("command").is_none()
        }
    }
}

/// Preflight the raw J1 history object against the selected run and the
/// original closed batches before any read-only visit. This checks scheduling,
/// not outcomes or digests. Error indices are zero-based. A new run may be
/// empty, but it provides no steps to replay as evidence.
pub fn replay(
    expected_run_id: &str,
    batches: impl IntoIterator<Item = Batch>,
    history_json: &str,
    mut visit: impl FnMut(&RecordedStep),
) -> Result<(), ReplayError> {
    use ReplayError::*;
    let history: serde_json::Value =
        crate::strict_json::parse(history_json).map_err(|_| MalformedHistory)?;
    if history["schema"] != "safeflow.home-trace/0.4-draft.1" {
        return Err(UnsupportedSchema);
    }
    if history["mode"] != "controlled"
        || history["unit"] != "ms"
        || history["clockSource"] != "test"
    {
        return Err(WrongClock);
    }
    if expected_run_id.trim().is_empty() || history["runId"] != expected_run_id {
        return Err(InvalidRun);
    }
    let rows = history["entries"].as_array().ok_or(MalformedHistory)?;
    if rows.is_empty() {
        return Err(EmptyHistory);
    }

    let mut schedule = Queue::<()>::new(expected_run_id.to_owned());
    for (index, batch) in batches.into_iter().enumerate() {
        let start = schedule.pending.len();
        let count = batch.inputs.len();
        schedule.enqueue(batch).map_err(|_| InvalidBatch(index))?;
        // An idempotent retry is not a second admission in an evidence file.
        if schedule.pending.len() - start != count {
            return Err(InvalidBatch(index));
        }
    }
    if rows.len() != schedule.pending.len() {
        return Err(InvalidEntry(rows.len().min(schedule.pending.len())));
    }
    for (index, id) in schedule.pending.iter().enumerate() {
        if !matches_entry(&rows[index], index + 1, &schedule.records[id]) {
            return Err(InvalidEntry(index));
        }
    }
    // The recorded order is now proven identical. Never sort the history.
    for (index, id) in schedule.pending.into_iter().enumerate() {
        let record = schedule.records.remove(&id).expect("validated admission");
        visit(&RecordedStep {
            sequence: index + 1,
            at_ms: record.at_ms,
            group_id: record.group_id,
            input: record.input,
        });
    }
    Ok(())
}
