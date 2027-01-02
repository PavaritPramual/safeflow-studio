# T2 · Timed home integration for P3

For a validated experimental run only, load the original definition bytes once. Pin
the semantic hash independently in backend configuration. Do not pass through a
client-supplied version, policy, hash, timestamp or device snapshot.

```rust
use automata_core::home::{TimedHome, TimedInput};

let home = TimedHome::load(&model_bytes, &pinned_semantic_hash)?;
let binding_hash = home.semantic_hash();
let decision = home.decide(TimedInput {
    state: snapshot, command, now_ms, clocks,
    active_rule_ids: vec!["window-ac".into()],
});
let digest = home.trace_digest(&serde_json::to_vec(&history)?)?;
```

The same handle exposes canonical() and guards(transition_id) for mapping. Use
the J1 model smart-home revision 3, window-ac revision 1 and the hash in the
reviewed run configuration. The model pins the transition/guard IDs. The current
pilot continues through decide() and its own trace/1 projection.

Read the latest snapshot and time under the same lock. For Live, subtract raw
nanoseconds before dividing by 1,000,000 for clocks["acRestMs"]. Omit an unknown
elapsed value. A supplied value above now_ms is invalid even with an open window.
Only API/Simulator can dispatch, observe and confirm resets. Core returns the
evaluated transition, related IDs, optional checks, reason code, optional
diagnostic, predicted Boolean state and proposed resets. Keep null distinct from
an evaluated empty list. Convert the prediction to W/A/F bits for history and
omit the localized reason string. Do not infer an applied transition from a
decision. Keep raw ns as decimal strings.

trace_digest accepts only the UTF-8 J1 history object. It checks the supported
projection, binding to this model, time units and sequence and preserves array
order. It computes SHA-256, not an attestation of device effects. The caller must
check the trusted P* hash, builds, observations and run identity separately.
Runtime faults stay in the evidence even when the prediction was correct.
The four J1 digest tests hash supplied histories. They do not run HTTP or hardware.
