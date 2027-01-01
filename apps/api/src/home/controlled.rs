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
        #[serde(rename = "type")]
        event: WindowEvent,
    },
    Command {
        expected_run_id: String,
        request_id: String,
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
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Input {
    pub input_index: usize,
    pub request: Request,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Batch {
    pub group_id: String,
    pub at_ms: u64,
    pub closed: bool,
    pub inputs: Vec<Input>,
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

/// Check the entire controlled timeline before the first read-only visit.
/// The error is the zero-based row index. Schema and digest checks are separate.
pub fn replay<T>(
    rows: &[T],
    fields: impl Fn(&T) -> (usize, u64, &str),
    visit: impl FnMut(&T),
) -> Result<(), usize> {
    let mut previous = 0;
    let mut command_seen = false;
    for (index, row) in rows.iter().enumerate() {
        let (seq, ms, input) = fields(row);
        if seq != index + 1 || ms > MAX_MS || ms < previous {
            return Err(index);
        }
        if ms != previous {
            command_seen = false;
        }
        match input {
            "window.open" | "window.close" if !command_seen => (),
            "ac.off" | "ac.on" | "fan.on" => command_seen = true,
            "idle" => (),
            _ => return Err(index),
        }
        previous = ms;
    }
    rows.iter().for_each(visit);
    Ok(())
}
