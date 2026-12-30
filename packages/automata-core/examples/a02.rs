//! Offline example. The entries describe a synthetic run, not observed device I/O.
use automata_core::{
    evidence::{TRACE_SCHEMA, TraceStep, pilot_semantic_hash, pilot_trace_digest},
    home,
};
use serde_json::json;

fn main() {
    let mut steps: Vec<TraceStep> =
        serde_json::from_slice(include_bytes!("../docs/evidence/a02/steps.json")).unwrap();
    let hash = pilot_semantic_hash().unwrap();
    let base = home::inspect_fixture(include_bytes!(
        "../../../docs/experiments/0.3.0/core/models/BASE.json"
    ))
    .unwrap();
    assert_eq!(hash, base.semantic_hash);
    let ab = pilot_trace_digest(&steps).unwrap();
    assert_eq!(ab, pilot_trace_digest(&steps).unwrap());
    // Reverse only the array. This is intentionally not a valid run for replay.
    steps.reverse();
    let ba = pilot_trace_digest(&steps).unwrap();
    assert_ne!(ab, ba);
    let report = json!({
        "schema":TRACE_SCHEMA, "semanticHash":hash, "baseSemanticHash":base.semantic_hash,
        "traceDigestAB":ab, "traceDigestBA":ba,
    });
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
