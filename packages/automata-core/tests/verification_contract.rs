//! T3a. Only this test crate registers a mock. No network, UPPAAL, or Runtime.
use automata_core::verification::*;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path};

const ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/experiments/0.4.0");
fn read(name: &str) -> Vec<u8> {
    let bytes = fs::read(Path::new(ROOT).join(name)).unwrap();
    // Load the Git fixtures in LF. Never normalize any prepared/frozen bytes.
    String::from_utf8(bytes)
        .unwrap()
        .replace("\r\n", "\n")
        .into_bytes()
}
fn json_file(name: &str) -> Value {
    serde_json::from_slice(&read(name)).unwrap()
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn bytes(value: &Value) -> Vec<u8> {
    serde_json::to_vec(value).unwrap()
}

struct Case {
    job: Request,
    model: Vec<u8>,
    oracle: Vec<u8>,
    registry: Vec<u8>,
    reference: Vec<u8>,
    driver: Option<Vec<u8>>,
}
impl Case {
    fn new(id: &str, scope: Scope) -> Self {
        let approved = json_file("j1-verification.json");
        let request = &approved["request"];
        let field = |name: &str| request[name].as_str().unwrap().to_owned();
        let registry = read("j1-properties.json");
        let reference = if scope == Scope::Sample {
            read("core/verification/reference.json")
        } else {
            let reg: Registry = serde_json::from_slice(&registry).unwrap();
            let selected: Vec<_> = reg
                .properties
                .into_iter()
                .filter(|p| (p.mode == "open") == (scope == Scope::Open))
                .collect();
            serde_json::to_vec(&selected).unwrap()
        };
        let driver = if matches!(scope, Scope::Driver { .. }) {
            Some(driver_inputs())
        } else {
            None
        };
        Self {
            job: Request {
                job_id: id.into(),
                source: Source::Mock,
                semantic_hash: field("semanticHash"),
                oracle_hash: field("oracleHash"),
                reference_rest_ms: request["referenceRestMs"].as_u64().unwrap(),
                registry_sha256: "26e47dddd0ac65c0eff356c9ca6f52d7f26a584bc4dbe9bbc8a0357ff3a6dc78"
                    .into(),
                reference_sha256: if scope == Scope::Sample {
                    field("referenceSha256")
                } else {
                    hash(&reference)
                },
                scope,
                versions: Versions {
                    provider: field("provider"),
                    version: field("providerVersion"),
                    exporter: "none".into(),
                    tool: "none".into(),
                    options: vec![],
                    runtime_build: "none".into(),
                },
            },
            model: read("core/canonical.json"),
            oracle: bytes(&json_file("policy.json")),
            registry,
            reference,
            driver,
        }
    }
    fn inputs(&self) -> Inputs<'_> {
        Inputs {
            model: &self.model,
            oracle: &self.oracle,
            registry: &self.registry,
            reference: &self.reference,
            driver: self.driver.as_deref(),
        }
    }
    fn run(&self, m: &mut Mock) -> Receipt {
        Coordinator::default().run(self.job.clone(), self.inputs(), &mut [m])
    }
}
fn driver_inputs() -> Vec<u8> {
    bytes(&json!([
        [50, "ac.off"],
        [180050, "ac.on"],
        [180051, "window.open"]
    ]))
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
enum Fault {
    #[default]
    None,
    Missing,
    License,
    Clock,
    Formula,
    Swap,
    Query,
    Before,
    Map,
    After,
    Version,
    Job,
    Omit,
    Duplicate,
    Extra,
    WrongLine,
    Contradiction,
    Unreadable,
    Timeout,
    FailedThenTimeout,
    NoWitness,
    NoCounterexample,
    NoPath,
    Hashes,
    Reorder,
    Exit,
    RawDuplicate,
    RawMissing,
}

#[derive(Default)]
struct Mock {
    fault: Fault,
    prepare_calls: usize,
    verify_calls: usize,
    disk: Option<Prepared>,
    properties: Vec<Property>,
}
impl Mock {
    fn new(fault: Fault) -> Self {
        Self {
            fault,
            ..Self::default()
        }
    }
}

impl VerificationProvider for Mock {
    fn id(&self) -> &str {
        "mock"
    }
    fn source(&self) -> Source {
        Source::Mock
    }
    fn capabilities(&self, versions: &Versions) -> Result<Capabilities, Unavailable> {
        if versions.version != "mock-example/1" {
            return Err(Unavailable::WrongVersion);
        }
        if self.fault == Fault::Missing {
            return Err(Unavailable::MissingExecutable);
        }
        if self.fault == Fault::License {
            return Err(Unavailable::License);
        }
        let mut caps = Capabilities {
            dense_ms: self.fault != Fault::Clock,
            ordered_dispatch: true,
            traces: true,
            unsupported: Default::default(),
        };
        if self.fault == Fault::Formula {
            caps.unsupported.insert(Key {
                id: "NO_EARLY".into(),
                sub_id: "main".into(),
            });
        }
        Ok(caps)
    }
    fn prepare(
        &mut self,
        job: &Request,
        _: &Inputs<'_>,
        properties: &[Property],
    ) -> Result<Prepared, Failure> {
        self.prepare_calls += 1;
        self.properties = serde_json::from_value(json!(properties)).unwrap();
        let mut files = Prepared {
            xml: b"<mock/>\n".to_vec(),
            queries: vec![],
            mapping: vec![],
        };
        if job.scope == Scope::Sample {
            files.queries = read("core/verification/sample.q");
            files.mapping = read("core/verification/prepared.json");
            if self.fault == Fault::Swap {
                files.mapping = read("core/verification/swapped.json");
            }
            if self.fault == Fault::Query {
                files.queries = b"A[] !badCommit\nA[] !badFalseDeny\n".to_vec();
            }
        } else {
            let mut rows = vec![];
            for (i, p) in properties.iter().enumerate() {
                files
                    .queries
                    .extend_from_slice(format!("{}\n", p.query()).as_bytes());
                rows.push(json!({"id":p.id,"subId":p.sub_id,"file":"sample.q","line":i+1,"formulaNumber":i+1}));
            }
            files.mapping = bytes(&json!(rows));
        }
        self.disk = Some(files.clone());
        Ok(files)
    }
    fn read_back(&self, _: &Request) -> Result<Prepared, Failure> {
        let mut disk = self.disk.clone().unwrap();
        if self.fault == Fault::Before {
            disk.xml = b"<changed/>\n".to_vec();
        }
        if self.fault == Fault::Map {
            disk.mapping.push(b' ');
        }
        Ok(disk)
    }
    fn verify(&mut self, job: &Request, frozen: &Prepared) -> Result<Output, Failure> {
        self.verify_calls += 1;
        assert_eq!(self.disk.as_ref().unwrap(), frozen);
        let mut out = Output {
            schema: "verification-report/draft-2".into(),
            request: job.clone(),
            source: Source::Mock,
            files: frozen.hashes(),
            stdout: vec![],
            stderr: vec![],
            exit_code: Some(0),
            rows: vec![],
            traces: BTreeMap::new(),
            verdict: Verdict::Passed,
        };
        for (i, p) in self.properties.iter().enumerate() {
            let n = i + 1;
            let mut r = Row {
                id: p.id.clone(),
                sub_id: p.sub_id.clone(),
                formula_number: n,
                raw: Some(p.expected_raw),
                line: n,
                raw_file: "mock-results.txt".into(),
                proof: Some(p.proof),
                trace: None,
                error: None,
                verdict: Verdict::Passed,
            };
            if (p.id == "OPEN_AT_T" && self.fault == Fault::NoWitness)
                || (p.id == "NO_WA_ALWAYS" && self.fault == Fault::NoCounterexample)
            {
                r.proof = None;
                r.verdict = Verdict::Inconclusive;
                out.verdict = Verdict::Inconclusive;
            } else if (self.fault == Fault::NoPath && p.id == "OPEN_AT_T")
                || (self.fault == Fault::FailedThenTimeout && i == 0)
            {
                r.proof = None;
                r.raw = Some(false);
                r.verdict = Verdict::Failed;
                out.verdict = Verdict::Failed;
            } else if i == 1
                && matches!(
                    self.fault,
                    Fault::Timeout | Fault::FailedThenTimeout | Fault::Unreadable
                )
            {
                r.proof = None;
                r.raw = None;
                r.error = Some(
                    if self.fault == Fault::Unreadable {
                        "unreadable"
                    } else {
                        "timeout"
                    }
                    .into(),
                );
                r.verdict = Verdict::Inconclusive;
                if out.verdict != Verdict::Failed {
                    out.verdict = Verdict::Inconclusive;
                }
            } else if p.proof != Proof::Complete {
                let name = format!("trace-{n}");
                out.traces.insert(
                    name.clone(),
                    format!("mock trace {} {}", p.id, p.sub_id).into_bytes(),
                );
                r.trace = Some(name);
            }
            let word = if self.fault == Fault::Contradiction && i == 0 {
                "false".into()
            } else {
                r.raw
                    .map(|b| b.to_string())
                    .unwrap_or_else(|| r.error.clone().unwrap())
            };
            out.stdout
                .extend_from_slice(format!("{n} {word}\n").as_bytes());
            out.rows.push(r);
        }
        match self.fault {
            Fault::After => {
                self.disk.as_mut().unwrap().mapping = read("core/verification/swapped.json");
                out.rows[0].id = "NO_FALSE_DENY".into();
                out.rows[1].id = "NO_EARLY".into();
                out.files = self.disk.as_ref().unwrap().hashes();
            }
            Fault::Version => out.schema = "draft-1".into(),
            Fault::Job => out.request.job_id = "J1-MC04-control".into(),
            Fault::Omit => {
                out.rows.pop();
            }
            Fault::Duplicate => out.rows[1] = out.rows[0].clone(),
            Fault::Extra => out.rows.push(out.rows[0].clone()),
            Fault::WrongLine => out.rows[0].line = 2,
            Fault::Reorder => out.rows.reverse(),
            Fault::Exit => out.exit_code = Some(1),
            Fault::RawDuplicate => out.stdout = b"1 true\n1 true\n".to_vec(),
            Fault::RawMissing => out.stdout = b"1 true\n".to_vec(),
            _ => {}
        }
        out.files.extend(out.hashes());
        if self.fault == Fault::Hashes {
            out.files.remove("model.xml");
        }
        Ok(out)
    }
}

#[test]
fn mc01_separate_jobs_and_no_verifier_during_dispatch() {
    let c = Case::new("sample-1", Scope::Sample);
    let mut coordinator = Coordinator::default();
    let mut mock = Mock::default();
    let r = coordinator.run(c.job.clone(), c.inputs(), &mut [&mut mock]);
    assert_eq!(r.outcome, Ok(Verdict::Passed));
    assert_eq!(r.source, Some(Source::Mock));
    let report = &json_file("j1-verification.json")["report"];
    let output = r.output.unwrap();
    assert_eq!(json!(output.rows), report["results"]);
    for (name, value) in report["files"].as_object().unwrap() {
        assert_eq!(&output.files[name], value);
    }
    assert_eq!(
        coordinator
            .run(c.job.clone(), c.inputs(), &mut [&mut mock])
            .outcome,
        Err(Failure::InvalidInput("jobId"))
    );
    let _ = automata_core::decide(common::request("010", "ac.off", 50));
    assert_eq!(mock.verify_calls, 1);
}
mod common;

#[test]
fn mc02_no_fallback_mc03_no_dropped_properties() {
    for fault in [
        Fault::Missing,
        Fault::License,
        Fault::Clock,
        Fault::Formula,
        Fault::None,
    ] {
        let mut c = Case::new("selection", Scope::Sample);
        if fault == Fault::None {
            c.job.versions.provider = "missing".into();
        }
        let mut m = Mock::new(fault);
        let outcome = c.run(&mut m).outcome;
        match fault {
            Fault::Missing => assert_eq!(
                outcome,
                Err(Failure::Unavailable(Unavailable::MissingExecutable))
            ),
            Fault::License => assert_eq!(outcome, Err(Failure::Unavailable(Unavailable::License))),
            Fault::Clock | Fault::Formula => {
                let Err(Failure::Unsupported(keys)) = outcome else {
                    panic!("expected unsupported")
                };
                assert_eq!(keys[0].id, "NO_EARLY");
                assert_eq!(keys.len(), if fault == Fault::Clock { 2 } else { 1 });
            }
            _ => assert_eq!(
                outcome,
                Err(Failure::Unavailable(Unavailable::UnknownProvider))
            ),
        }
        assert_eq!((m.prepare_calls, m.verify_calls), (0, 0));
    }
}

#[test]
fn mc04_preflight_before_prepare() {
    for field in [
        "model",
        "P*",
        "hash",
        "threshold",
        "content",
        "registry",
        "reference",
    ] {
        let mut c = Case::new("pins", Scope::Sample);
        match field {
            "model" => c.model.push(0),
            "P*" => c.oracle.clear(),
            "hash" => c.job.oracle_hash.clear(),
            "threshold" => c.job.reference_rest_ms -= 1,
            "content" => {
                let mut p = json_file("policy.json");
                p["T_ref"] = json!(179000);
                c.oracle = bytes(&p);
                c.job.oracle_hash = hash(&c.oracle);
            }
            "registry" => c.registry.push(0),
            _ => c.reference.push(0),
        }
        let mut m = Mock::default();
        assert!(matches!(
            c.run(&mut m).outcome,
            Err(Failure::InvalidInput(_))
        ));
        assert_eq!((m.prepare_calls, m.verify_calls), (0, 0));
    }
}

#[test]
fn mc04_four_fresh_jobs() {
    let mut coordinator = Coordinator::default();
    for (name, fault, calls) in [
        ("control", Fault::None, 1),
        ("swap", Fault::Swap, 0),
        ("before", Fault::Before, 0),
        ("after", Fault::After, 1),
    ] {
        let c = Case::new(&format!("T3a-MC04-{name}"), Scope::Sample);
        let mut m = Mock::new(fault);
        let r = coordinator.run(c.job.clone(), c.inputs(), &mut [&mut m]);
        assert_eq!(m.prepare_calls, 1);
        assert_eq!(m.verify_calls, calls);
        assert_eq!(r.verify_calls as usize, calls);
        match fault {
            Fault::None => assert_eq!(r.outcome, Ok(Verdict::Passed)),
            Fault::Swap => {
                let Err(Failure::InvalidMapping(ref errors)) = r.outcome else {
                    panic!("mapping accepted")
                };
                assert_eq!(
                    errors.iter().map(|x| x.key.id.as_str()).collect::<Vec<_>>(),
                    ["NO_FALSE_DENY", "NO_EARLY"]
                );
                assert!(r.frozen.is_none() && r.output.is_none());
            }
            Fault::Before => assert!(matches!(
                r.outcome,
                Err(Failure::Changed {
                    stage: "before",
                    ..
                })
            )),
            Fault::After => {
                assert!(matches!(
                    r.outcome,
                    Err(Failure::Changed { stage: "after", .. })
                ));
                assert_eq!(
                    r.output.as_ref().unwrap().stdout,
                    read("core/verification/mock-results.txt")
                );
            }
            _ => unreachable!(),
        }
        println!(
            "{} verify={} {:?}",
            r.request.job_id, m.verify_calls, r.outcome
        );
        evidence(&r, &m);
    }
}

#[test]
fn mc04_invalid_reports_and_corruption() {
    let c = Case::new("bad-report", Scope::Sample);
    for fault in [
        Fault::Map,
        Fault::Query,
        Fault::Version,
        Fault::Job,
        Fault::Omit,
        Fault::Duplicate,
        Fault::Extra,
        Fault::WrongLine,
        Fault::Contradiction,
        Fault::Hashes,
        Fault::RawDuplicate,
        Fault::RawMissing,
    ] {
        let mut m = Mock::new(fault);
        let r = c.run(&mut m);
        match fault {
            Fault::Map => assert!(matches!(
                r.outcome,
                Err(Failure::Changed {
                    stage: "before",
                    ..
                })
            )),
            Fault::Query => assert!(matches!(r.outcome, Err(Failure::InvalidMapping(_)))),
            _ => assert!(
                matches!(r.outcome, Err(Failure::InvalidReport(_))),
                "{fault:?} {:?}",
                r.outcome
            ),
        }
        assert_eq!(
            m.verify_calls,
            usize::from(!matches!(fault, Fault::Map | Fault::Query))
        );
        if fault == Fault::Contradiction {
            assert_eq!(r.results[0].verdict, Verdict::Failed);
        }
    }
    assert_eq!(
        c.run(&mut Mock::new(Fault::Reorder)).outcome,
        Ok(Verdict::Passed)
    );
}
#[test]
fn mc04_incomplete_proofs_and_failure_priority() {
    let c = Case::new("proof", Scope::Open);
    for fault in [
        Fault::NoWitness,
        Fault::NoCounterexample,
        Fault::NoPath,
        Fault::Timeout,
        Fault::Unreadable,
        Fault::FailedThenTimeout,
        Fault::Exit,
    ] {
        let r = c.run(&mut Mock::new(fault));
        assert_eq!(
            r.outcome,
            Ok(
                if matches!(fault, Fault::NoPath | Fault::FailedThenTimeout) {
                    Verdict::Failed
                } else {
                    Verdict::Inconclusive
                }
            ),
            "{fault:?}"
        );
        if fault == Fault::FailedThenTimeout {
            assert_eq!(r.results[0].verdict, Verdict::Failed);
            assert_eq!(r.results[1].verdict, Verdict::Inconclusive);
        }
    }
}
#[test]
fn mc06_scope_of_reuse() {
    let c = Case::new("old", Scope::Sample);
    let mut new = c.job.clone();
    new.job_id = "new".into();
    assert_eq!(recheck(&c.job, &new), Recheck::SameInputs);
    new.versions.version.push('2');
    assert_eq!(recheck(&c.job, &new), Recheck::Model);
    new.versions = c.job.versions.clone();
    new.reference_sha256.push('1');
    assert_eq!(recheck(&c.job, &new), Recheck::Model);
    new.reference_sha256.clone_from(&c.job.reference_sha256);
    new.versions.runtime_build = "B".into();
    assert_eq!(recheck(&c.job, &new), Recheck::Runtime);
    new.versions.options.push("-t".into());
    assert_eq!(recheck(&c.job, &new), Recheck::ModelAndRuntime);
}
#[test]
fn open_includes_invalid_and_mod03_while_ce08_is_a_separate_driver() {
    let open = Case::new("open", Scope::Open);
    let r = open.run(&mut Mock::default());
    assert_eq!(r.outcome, Ok(Verdict::Passed));
    assert_eq!(r.results.len(), 24);
    assert!(
        r.results
            .iter()
            .any(|r| r.key.id == "NO_UNEXPECTED_INVALID")
    );
    assert!(
        r.results
            .iter()
            .any(|r| r.key.id == "NO_WA_ALWAYS" && r.raw == Some(false))
    );
    let mut driver = Case::new(
        "CE08",
        Scope::Driver {
            case_id: "CE08".into(),
            input_sha256: hash(&driver_inputs()),
        },
    );
    let r = driver.run(&mut Mock::default());
    assert_eq!(r.outcome, Ok(Verdict::Passed));
    assert_eq!(r.results.len(), 3);
    assert!(r.results.iter().all(|r| r.key.id == "DRIVER"));
    driver.driver = None;
    assert_eq!(driver.run(&mut Mock::default()).verify_calls, 0);
}

/// Optional reproducible archive. Never overwrite an earlier run or fabricate
/// stdout, exit codes or traces for a job stopped before verify.
fn evidence(r: &Receipt, m: &Mock) {
    let Some(root) = std::env::var_os("T3A_EVIDENCE_DIR") else {
        return;
    };
    let dir = Path::new(&root).join(&r.request.job_id);
    fs::create_dir(&dir).unwrap();
    let mut hashes = BTreeMap::new();
    let mut save = |name: &str, data: &[u8]| {
        fs::write(dir.join(name), data).unwrap();
        hashes.insert(name.to_string(), hash(data));
    };
    let files = r
        .frozen
        .as_ref()
        .unwrap_or_else(|| m.disk.as_ref().unwrap());
    save("model.xml", &files.xml);
    save("sample.q", &files.queries);
    save("prepared.json", &files.mapping);
    if let Some(changed) = &r.changed {
        if changed.xml != files.xml {
            save("changed.xml", &changed.xml);
        }
        if changed.mapping != files.mapping {
            save("changed-mapping.json", &changed.mapping);
        }
        if changed.queries != files.queries {
            save("changed.q", &changed.queries);
        }
    }
    if let Some(o) = &r.output {
        save("mock-results.txt", &o.stdout);
        save("stderr.txt", &o.stderr);
        save(
            "reported.json",
            &serde_json::to_vec_pretty(&json!({"schema":o.schema,"jobId":o.request.job_id,
            "source":o.source,"files":o.files,"results":o.rows,"verdict":o.verdict}))
            .unwrap(),
        );
    }
    let manifest = json!({
        "base":"d7179f170a0401cb92c10818a59df480adf36b2f",
        "exampleOnly":true,"eligibleForAcceptance":false,"eligibleForActivation":false,
        "request":r.request,"prepareCalls":m.prepare_calls,"verifyCalls":m.verify_calls,
        "frozen":r.frozen.is_some(),"sha256":hashes,"exitCode":r.output.as_ref().and_then(|o|o.exit_code),
        "outcome":r.outcome,"checkedResults":r.results,"traces":[],
        "timeDomain":"dense","timeUnit":"ms","order":"one-pending-at-idle","aggregate":"all-required"
    });
    fs::write(
        dir.join("manifest.json"),
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();
}

#[test]
fn source_and_definition_changes_cannot_reuse_old_evidence() {
    let mut c = Case::new("identity", Scope::Sample);
    let original = c.job.clone();
    c.job.source = Source::Uppaal;
    let mut m = Mock::default();
    assert_eq!(
        c.run(&mut m).outcome,
        Err(Failure::InvalidInput("provider source"))
    );
    assert_eq!(m.prepare_calls, 0);
    c.job = original.clone();
    c.job.semantic_hash = "different".into();
    assert_eq!(recheck(&original, &c.job), Recheck::ModelAndRuntime);
}
