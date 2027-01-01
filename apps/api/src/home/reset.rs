//! Reset tokens span runs. Command and event request IDs remain scoped to one Run.
//! The caller holds the simulator mutex through lookup, admission and publication.
use super::{HomeState, Run, Simulator};
use crate::decision::HOME_MODEL;
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    current_run_id: String,
    state: HomeState,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
pub(crate) enum ResetRequest {
    Tracked {
        expected_run_id: String,
        reset_token: String,
        require_request_ids: bool,
    },
    Legacy {
        #[serde(default)]
        require_request_ids: bool,
    },
}

#[derive(Debug, Serialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
pub(crate) enum ResetResponse {
    Legacy {
        run_id: String,
        state: HomeState,
    },
    Tracked {
        created_run_id: String,
        current_run_id: String,
        replayed: bool,
        is_current: bool,
        state: HomeState,
    },
}

#[derive(Debug, PartialEq)]
pub(crate) enum ResetError {
    Malformed,
    StaleRun,
    TokenConflict,
    TokenRequired,
    NotAuthorized,
}

pub(super) struct ResetRecord {
    expected_run_id: String,
    created_run_id: String,
}

impl ResetRecord {
    pub(super) fn new(expected_run_id: String, created_run_id: String) -> Self {
        Self {
            expected_run_id,
            created_run_id,
        }
    }

    // Both v1 and the isolated Live experiment must recover an old token
    // before checking the current run or consuming a fresh clock origin.
    pub(super) fn check(
        resets: &std::collections::HashMap<String, Self>,
        current: &str,
        expected_run_id: &str,
        reset_token: &str,
        require_request_ids: bool,
    ) -> Result<Option<ResetResponse>, ResetError> {
        if expected_run_id.trim().is_empty() || reset_token.trim().is_empty() {
            return Err(ResetError::Malformed);
        }
        if let Some(original) = resets.get(reset_token) {
            // Tracked resets always require IDs, so false changes the original payload.
            if original.expected_run_id != expected_run_id || !require_request_ids {
                return Err(ResetError::TokenConflict);
            }
            return Ok(Some(ResetResponse::Tracked {
                created_run_id: original.created_run_id.clone(),
                current_run_id: current.to_owned(),
                replayed: true,
                is_current: original.created_run_id == current,
                state: HomeState::INITIAL,
            }));
        }
        if !require_request_ids {
            return Err(ResetError::Malformed);
        }
        if expected_run_id != current {
            return Err(ResetError::StaleRun);
        }
        Ok(None)
    }
}

// Selected by the server, never deserialized from the HTTP body. The bundled
// pilot has no verified runtime build and cannot start a governed AI run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RunBinding {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) semantic_hash: Option<&'static str>,
    model_id: &'static str,
    model_version: u32,
    build_id: Option<&'static str>,
    governed: bool,
}

// Admission inputs come from the same server-side snapshot. The active record
// represents a model AND runtime approval; only R14 fixtures supply one today.
struct Admission {
    target: RunBinding,
    validated: bool,
    active: Option<RunBinding>,
}

impl Admission {
    fn authorize(self) -> Result<RunBinding, ResetError> {
        if !self.validated
            || (self.target.governed
                && (self.target.build_id.is_none() || self.active.as_ref() != Some(&self.target)))
        {
            return Err(ResetError::NotAuthorized);
        }
        Ok(self.target)
    }

    fn pilot() -> Self {
        let model = automata_core::home::model();
        let validated = model.validate(&automata_core::home::policy()).is_ok()
            && model.reference == HOME_MODEL.into()
            && model.initial_state == automata_core::home::state(false, true, false);
        Self {
            target: RunBinding {
                semantic_hash: None,
                model_id: HOME_MODEL.id,
                model_version: HOME_MODEL.version,
                build_id: None,
                governed: false,
            },
            validated,
            active: None,
        }
    }
}

impl Simulator {
    pub(crate) fn snapshot(&self) -> Snapshot {
        Snapshot {
            current_run_id: self.current.history.run_id.clone(),
            state: self.state(),
        }
    }

    pub(crate) fn reset(
        &mut self,
        request: ResetRequest,
        clock: impl FnOnce() -> u64,
    ) -> Result<ResetResponse, ResetError> {
        let hash = self.pilot_hash;
        self.reset_with_admission(request, clock, || {
            let mut admission = Admission::pilot();
            admission.target.semantic_hash = hash;
            admission
        })
    }

    fn replace_run(&mut self, next: Run) {
        let old = std::mem::replace(&mut self.current, next).history;
        self.completed.insert(old.run_id.clone(), old);
    }

    fn reset_with_admission(
        &mut self,
        request: ResetRequest,
        clock: impl FnOnce() -> u64,
        admission: impl FnOnce() -> Admission,
    ) -> Result<ResetResponse, ResetError> {
        let (expected_run_id, reset_token, require_request_ids) = match request {
            ResetRequest::Legacy {
                require_request_ids,
            } => {
                if self.current.history.binding.is_some() {
                    return Err(ResetError::TokenRequired);
                }
                self.replace_run(Run::new(clock(), require_request_ids));
                return Ok(ResetResponse::Legacy {
                    run_id: self.current.history.run_id.clone(),
                    state: HomeState::INITIAL,
                });
            }
            ResetRequest::Tracked {
                expected_run_id,
                reset_token,
                require_request_ids,
            } => (expected_run_id, reset_token, require_request_ids),
        };
        if let Some(replay) = ResetRecord::check(
            &self.resets,
            &self.current.history.run_id,
            &expected_run_id,
            &reset_token,
            require_request_ids,
        )? {
            return Ok(replay);
        }
        // Admission is only for a new run. A failed check never consumes a token.
        let binding = admission().authorize()?;
        let mut next = Run::new(clock(), true);
        next.history.binding = Some(binding);
        let created_run_id = next.history.run_id.clone();
        self.replace_run(next);
        self.resets.insert(
            reset_token,
            ResetRecord::new(expected_run_id, created_run_id.clone()),
        );
        Ok(ResetResponse::Tracked {
            current_run_id: created_run_id.clone(),
            created_run_id,
            replayed: false,
            is_current: true,
            state: HomeState::INITIAL,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::to_value;

    fn tracked(id: &str, token: &str) -> ResetRequest {
        ResetRequest::Tracked {
            expected_run_id: id.into(),
            reset_token: token.into(),
            require_request_ids: true,
        }
    }

    #[test]
    fn conflicting_clock_histories_halt_without_repair_or_dispatch() {
        for (observed, model) in [(None, Some(50)), (Some(50), None), (Some(50), Some(51))] {
            let mut sim = Simulator::new(0, None);
            let r0 = sim.snapshot().current_run_id;
            sim.reset(tracked(&r0, "Z1"), || 0).unwrap();
            sim.current.ac_off_at_ms = observed;
            sim.current.model_reset_at_ms = model;
            let result = sim.submit_command(
                crate::decision::HomeCommand::AcOff,
                (60, 60),
                Some(super::super::RequestIds {
                    expected_run_id: sim.snapshot().current_run_id,
                    request_id: "K1".into(),
                }),
                &|_| panic!("unexpected Core call"),
            );
            assert!(matches!(
                result,
                Err(super::super::WriteError::ResetDivergence)
            ));
            assert!(sim.current.history.halted);
            assert!(sim.current.history.entries.is_empty());
            assert_eq!(sim.current.ac_off_at_ms, observed);
            assert_eq!(sim.current.model_reset_at_ms, model);
            assert_eq!(sim.state(), HomeState::INITIAL);
        }
    }

    // Include internal counters and clocks which are not visible in a reset response.
    fn evidence(sim: &Simulator) -> serde_json::Value {
        serde_json::json!({
            "snapshot": sim.snapshot(),
            "history": sim.current.history,
            "completed": sim.completed,
            "started": sim.current.started_at_ms,
            "off": sim.current.ac_off_at_ms,
            "reset": sim.current.model_reset_at_ms,
            "processed": sim.current.last_processed_at,
            "changed": sim.current.last_change_at,
            "requests": sim.current.request_index,
            "tokens": sim.resets.len(),
        })
    }

    fn turn_off(sim: &mut Simulator, run_id: &str, now: u64) {
        sim.submit_command(
            crate::decision::HomeCommand::AcOff,
            (now, now),
            Some(super::super::RequestIds {
                expected_run_id: run_id.into(),
                request_id: "K1".into(),
            }),
            &crate::core_adapter::evaluate,
        )
        .unwrap();
        assert_eq!(sim.current.ac_off_at_ms, Some(50));
        assert_eq!(sim.current.model_reset_at_ms, Some(50));
    }

    #[test]
    fn r14_rejects_unapproved_build_without_consuming_token_or_losing_state() {
        let mut sim = Simulator::new(0, None);
        let r0 = sim.snapshot().current_run_id;
        sim.reset(tracked(&r0, "Z1"), || 10).unwrap();
        let r1 = sim.snapshot().current_run_id;
        assert!(!sim.current.history.binding.as_ref().unwrap().governed);
        turn_off(&mut sim, &r1, 60);
        let before = evidence(&sim);
        let target = RunBinding {
            governed: true,
            build_id: Some("B"),
            ..Admission::pilot().target
        };
        let no_build = RunBinding {
            build_id: None,
            ..target.clone()
        };
        let not_admitted = [
            Admission {
                target: no_build.clone(),
                validated: true,
                active: Some(no_build),
            },
            Admission {
                target: target.clone(),
                validated: true,
                active: Some(RunBinding {
                    model_id: "other",
                    ..target.clone()
                }),
            },
            Admission {
                target: target.clone(),
                validated: true,
                active: None,
            },
            Admission {
                target: target.clone(),
                validated: true,
                active: Some(RunBinding {
                    build_id: Some("A"),
                    ..target.clone()
                }),
            },
            Admission {
                target: target.clone(),
                validated: true,
                active: Some(RunBinding {
                    model_version: 2,
                    ..target.clone()
                }),
            },
            Admission {
                target: target.clone(),
                validated: false,
                active: Some(target.clone()),
            },
            Admission {
                validated: false,
                ..Admission::pilot()
            },
        ];
        for decision in not_admitted {
            let result = sim.reset_with_admission(
                tracked(&r1, "Z2"),
                || panic!("clock read on rejection"),
                || decision,
            );
            assert_eq!(result.unwrap_err(), ResetError::NotAuthorized);
            assert_eq!(evidence(&sim), before);
            assert!(!sim.resets.contains_key("Z2"));
        }
        // The same token can now create a run, but only with matching evidence.
        sim.reset_with_admission(
            tracked(&r1, "Z2"),
            || 100,
            || Admission {
                target: target.clone(),
                validated: true,
                active: Some(target.clone()),
            },
        )
        .unwrap();
        let r2 = sim.snapshot().current_run_id;
        assert_ne!(r1, r2);
        assert_eq!(sim.current.history.binding.as_ref(), Some(&target));
        assert_eq!(sim.state(), HomeState::INITIAL);
        assert_eq!(sim.current.ac_off_at_ms, None);
        assert!(sim.current.history.entries.is_empty());
        assert_eq!(
            to_value(sim.history(&r1).unwrap()).unwrap(),
            before["history"]
        );

        // Replaying even the current reset must return its original initial state
        // without replacing the state reached by a later command.
        turn_off(&mut sim, &r2, 150);
        let after = evidence(&sim);

        let retry = |sim: &mut Simulator, req| {
            sim.reset_with_admission(
                req,
                || panic!("replay advanced clock"),
                || panic!("unexpected admission"),
            )
        };
        assert_eq!(
            retry(&mut sim, tracked(&r1, "Z3")).unwrap_err(),
            ResetError::StaleRun
        );
        assert_eq!(evidence(&sim), after);
        assert_eq!(
            retry(&mut sim, tracked(&r2, "Z1")).unwrap_err(),
            ResetError::TokenConflict
        );
        assert_eq!(evidence(&sim), after);
        for (prior, token, created) in [(&r0, "Z1", &r1), (&r1, "Z2", &r2)] {
            let replay = to_value(retry(&mut sim, tracked(prior, token)).unwrap()).unwrap();
            assert_eq!(replay["createdRunId"], created.as_str());
            assert_eq!(replay["currentRunId"], r2);
            assert_eq!(replay["replayed"], true);
            assert_eq!(replay["isCurrent"], created == &r2);
            assert_eq!(replay["state"], to_value(HomeState::INITIAL).unwrap());
            assert_eq!(evidence(&sim), after);
        }
        assert_eq!(sim.resets.len(), 2);
        sim.reset(tracked(&r2, "Z3"), || 160).unwrap();
        assert!(!sim.current.history.binding.as_ref().unwrap().governed);
        assert_eq!(sim.resets.len(), 3);
        assert_eq!(
            to_value(sim.history(&r2).unwrap()).unwrap(),
            after["history"]
        );
    }
}
