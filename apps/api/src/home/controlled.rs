//! Controlled experiment time. A queue belongs to one run and has a single writer.
//! The caller supplies the evaluator. Scheduling never decides policy or writes devices.
use super::WindowEvent;
use serde::Deserialize;
use std::collections::{HashMap, HashSet, VecDeque};

pub const MAX_MS: u64 = (1 << 53) - 1;

// Keep the timed vocabulary separate from the v1 pilot's HomeCommand.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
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

/// Reconstruct the expected schedule only from the original closed batches.
/// Never reorder the supplied history. Reject a partial or extended file before
/// the first visit. Errors identify the zero-based row or start of a bad batch.
pub fn replay(
    run_id: &str,
    batches: impl IntoIterator<Item = Batch>,
    rows: &[RecordedStep],
    visit: impl FnMut(&RecordedStep),
) -> Result<(), usize> {
    let mut schedule = Queue::<()>::new(run_id.to_owned());
    for batch in batches {
        let start = schedule.pending.len();
        let count = batch.inputs.len();
        schedule.enqueue(batch).map_err(|_| start)?;
        // An idempotent retry is not a second admission in an evidence file.
        if schedule.pending.len() - start != count {
            return Err(start);
        }
    }
    for (index, id) in schedule.pending.iter().enumerate() {
        let expected = &schedule.records[id];
        let row = rows.get(index).ok_or(index)?;
        if row.sequence != index + 1
            || row.at_ms != expected.at_ms
            || row.group_id != expected.group_id
            || row.input != expected.input
        {
            return Err(index);
        }
    }
    if rows.len() != schedule.pending.len() {
        return Err(schedule.pending.len());
    }
    rows.iter().for_each(visit);
    Ok(())
}
