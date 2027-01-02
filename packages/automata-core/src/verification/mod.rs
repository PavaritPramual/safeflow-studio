//! Offline model-checker boundary. No provider is installed by default.
//! The coordinator owns the approved inputs, pairing and final classification.
//! No execution path here activates a model or dispatches a device.
use crate::evidence::sha256;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

mod registry;
pub use registry::{Inputs, Property, Registry, Scope};
mod report;
pub use report::{Output, Proof, ResultRow, Row, Verdict};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Key {
    pub id: String,
    pub sub_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Versions {
    pub provider: String,
    pub version: String,
    pub exporter: String,
    pub tool: String,
    pub options: Vec<String>,
    pub runtime_build: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub job_id: String,
    pub source: Source,
    pub semantic_hash: String,
    pub oracle_hash: String,
    pub reference_rest_ms: u64,
    pub registry_sha256: String,
    pub reference_sha256: String,
    pub scope: Scope,
    pub versions: Versions,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Recheck {
    SameInputs,
    Runtime,
    Model,
    ModelAndRuntime,
}
/// Scope of *new work* only. A matching version is never an activation decision.
pub fn recheck(previous: &Request, next: &Request) -> Recheck {
    let mut old = previous.clone();
    old.job_id.clone_from(&next.job_id);
    let runtime = old.versions.runtime_build != next.versions.runtime_build
        || old.semantic_hash != next.semantic_hash
        || old.oracle_hash != next.oracle_hash
        || old.reference_rest_ms != next.reference_rest_ms;
    old.versions
        .runtime_build
        .clone_from(&next.versions.runtime_build);
    match (old != *next, runtime) {
        (true, true) => Recheck::ModelAndRuntime,
        (true, false) => Recheck::Model,
        (false, true) => Recheck::Runtime,
        _ => Recheck::SameInputs,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum Unavailable {
    UnknownProvider,
    MissingExecutable,
    License,
    WrongVersion,
    NativeAdapterNotInstalled,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum Failure {
    InvalidInput(&'static str),
    Unavailable(Unavailable),
    Unsupported(Vec<Key>),
    InvalidMapping(Vec<Mismatch>),
    Changed {
        stage: &'static str,
        files: Vec<String>,
    },
    InvalidReport(&'static str),
    Inconclusive(&'static str),
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Mismatch {
    pub key: Key,
    pub file: String,
    pub formula: usize,
    pub line: usize,
    pub reason: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prepared {
    pub xml: Vec<u8>,
    pub queries: Vec<u8>,
    pub mapping: Vec<u8>,
}
impl Prepared {
    pub fn hashes(&self) -> BTreeMap<String, String> {
        [
            ("model.xml", &self.xml),
            ("sample.q", &self.queries),
            ("prepared.json", &self.mapping),
        ]
        .into_iter()
        .map(|(k, v)| (k.into(), sha256(v)))
        .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Mock,
    Uppaal,
}
pub struct Capabilities {
    pub dense_ms: bool,
    pub ordered_dispatch: bool,
    pub traces: bool,
    pub unsupported: BTreeSet<Key>,
}

/// Implementations must read back the actual job files at each checkpoint.
/// The verifier receives only the immutable inputs that passed the first check.
pub trait VerificationProvider {
    fn id(&self) -> &str;
    fn source(&self) -> Source;
    fn capabilities(&self, versions: &Versions) -> Result<Capabilities, Unavailable>;
    fn prepare(
        &mut self,
        job: &Request,
        inputs: &Inputs<'_>,
        properties: &[Property],
    ) -> Result<Prepared, Failure>;
    fn read_back(&self, job: &Request) -> Result<Prepared, Failure>;
    fn verify(&mut self, job: &Request, frozen: &Prepared) -> Result<Output, Failure>;
}

#[derive(Debug)]
pub struct Receipt {
    pub request: Request,
    pub source: Option<Source>,
    pub changed: Option<Prepared>,
    pub verify_calls: u8,
    pub frozen: Option<Prepared>,
    pub output: Option<Output>,
    pub results: Vec<ResultRow>,
    pub outcome: Result<Verdict, Failure>,
}

#[derive(Default)]
pub struct Coordinator {
    used: BTreeSet<String>,
}

impl Coordinator {
    /// Input pins and job IDs come from the trusted coordinator, never a provider.
    /// Reserve the ID even if validation fails. Persist the manifest across restarts.
    pub fn run(
        &mut self,
        job: Request,
        inputs: Inputs<'_>,
        providers: &mut [&mut dyn VerificationProvider],
    ) -> Receipt {
        let mut receipt = Receipt {
            request: job,
            source: None,
            changed: None,
            verify_calls: 0,
            frozen: None,
            output: None,
            results: vec![],
            outcome: Err(Failure::InvalidInput("jobId")),
        };
        let id = &receipt.request.job_id;
        if id.is_empty()
            || id.len() > 100
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
            || !self.used.insert(id.clone())
        {
            return receipt;
        }
        receipt.outcome = receipt.execute(&inputs, providers);
        receipt
    }
}

fn check_files(original: &Prepared, actual: &Prepared, stage: &'static str) -> Result<(), Failure> {
    if original == actual {
        return Ok(());
    }
    let current = actual.hashes();
    let files = original
        .hashes()
        .into_iter()
        .filter(|(k, v)| &current[k] != v)
        .map(|(k, _)| k)
        .collect();
    Err(Failure::Changed { stage, files })
}

impl Receipt {
    fn execute(
        &mut self,
        inputs: &Inputs<'_>,
        providers: &mut [&mut dyn VerificationProvider],
    ) -> Result<Verdict, Failure> {
        let job = &self.request;
        let properties = inputs.validate(job)?;
        let mut matches = providers
            .iter_mut()
            .filter(|p| p.id() == job.versions.provider);
        let provider = matches
            .next()
            .ok_or(Failure::Unavailable(Unavailable::UnknownProvider))?;
        if matches.next().is_some() {
            return Err(Failure::InvalidInput("duplicate provider"));
        }
        let source = provider.source();
        self.source = Some(source);
        if source != job.source {
            return Err(Failure::InvalidInput("provider source"));
        }
        if source != Source::Mock {
            return Err(Failure::Unavailable(Unavailable::NativeAdapterNotInstalled));
        }
        let caps = provider
            .capabilities(&job.versions)
            .map_err(Failure::Unavailable)?;
        let missing: Vec<_> = properties
            .iter()
            .filter(|p| {
                !caps.dense_ms
                    || !caps.ordered_dispatch
                    || !caps.traces
                    || caps.unsupported.contains(&p.key())
            })
            .map(Property::key)
            .collect();
        if !missing.is_empty() {
            return Err(Failure::Unsupported(missing));
        }
        let files = provider.prepare(job, inputs, &properties)?;
        let mapping = registry::check_mapping(&properties, &files)?;
        let frozen = self.frozen.insert(files);
        let before = provider.read_back(job)?;
        if let Err(e) = check_files(frozen, &before, "before") {
            self.changed = Some(before);
            return Err(e);
        }
        self.verify_calls += 1;
        let response = provider.verify(job, frozen);
        let failure = match response {
            Ok(output) => {
                self.output = Some(output);
                None
            }
            Err(e) => Some(e),
        };
        let after = provider.read_back(job)?;
        if let Err(e) = check_files(frozen, &after, "after") {
            self.changed = Some(after);
            return Err(e);
        }
        if let Some(e) = failure {
            return Err(e);
        }
        let output = self
            .output
            .as_ref()
            .ok_or(Failure::Inconclusive("no output"))?;
        let status = report::check(
            job,
            source,
            &properties,
            &mapping,
            output,
            &mut self.results,
        );
        let mut hashes = frozen.hashes();
        hashes.extend(output.hashes());
        if hashes != output.files {
            return Err(Failure::InvalidReport("file hashes"));
        }
        status
    }
}
