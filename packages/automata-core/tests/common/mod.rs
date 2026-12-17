use automata_core::{DecisionRequest, Reference, State};

/// Independent fixture values, ordered window / AC / fan as in ece7cb4.
pub fn state(bits: &str) -> State {
    assert_eq!(bits.len(), 3);
    assert!(bits.bytes().all(|bit| bit == b'0' || bit == b'1'));
    ["windowOpen", "acOn", "fanOn"]
        .into_iter()
        .zip(bits.bytes())
        .map(|(key, bit)| (key.into(), bit == b'1'))
        .collect()
}

pub fn request(bits: &str, command: &str, time_ms: u64) -> DecisionRequest {
    DecisionRequest {
        model: Reference::new("smart-home", 1),
        rules: vec![Reference::new("window-ac", 1)],
        state: state(bits),
        time_ms,
        clocks: Default::default(),
        command: command.into(),
    }
}
