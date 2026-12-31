use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum HomeCommand {
    #[serde(rename = "ac.off")]
    AcOff,
    #[serde(rename = "fan.on")]
    FanOn,
}

#[derive(Clone, Copy, Serialize)]
pub struct Reference {
    pub id: &'static str,
    pub version: u32,
}

pub const HOME_MODEL: Reference = Reference {
    id: "smart-home",
    version: 1,
};
pub const HOME_RULES: &[Reference] = &[Reference {
    id: "window-ac",
    version: 1,
}];

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceState {
    pub window_open: bool,
    pub ac_on: bool,
    pub fan_on: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Clocks {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ac_rest_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionRequest {
    pub clocks: Clocks,
    pub model: Reference,
    pub rules: &'static [Reference],
    pub state: DeviceState,
    pub time_ms: u64,
    pub command: HomeCommand,
}

#[derive(Clone, Serialize)]
#[serde(
    tag = "outcome",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Decision {
    Allow {
        reason_code: &'static str,
        reason: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        rule_id: Option<String>,
        transition_id: String,
        next_state: DeviceState,
        violated_rule_ids: Vec<String>,
        reset: Vec<String>,
    },
    Deny {
        reason_code: &'static str,
        reason: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        rule_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        transition_id: Option<String>,
        violated_rule_ids: Vec<String>,
    },
    Invalid {
        reason_code: &'static str,
        reason: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        rule_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        transition_id: Option<String>,
    },
}
