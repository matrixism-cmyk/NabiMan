//! How each module is doing, from what NabiMan already knows: the add-on
//! programs found at startup, whether the rack and dictation are set up, the
//! MEC collector's last result, and what service mode refuses.
//!
//! One status per module, the first that applies: off, an add-on missing,
//! set-up needed, running. The reasons say why, as codes the web app words.

use serde::Serialize;

use super::registry::Module;
use super::state::State;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub(crate) struct Reason {
    pub code: &'static str,
    pub detail: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Level {
    Note,
    Setup,
    Addon,
}

/// What the status is read from; gathered once per request.
#[derive(Default)]
pub(crate) struct Facts {
    /// Add-on programs that were looked for and not found.
    pub missing_tools: Vec<&'static str>,
    pub rack_configured: bool,
    pub mec_mock: bool,
    /// The MEC collector's last error, while it is failing.
    pub mec_poll_error: Option<String>,
    pub mec_needs_restart: bool,
    pub recording_enabled: bool,
    pub dictation_url: bool,
    pub api_tokens_disabled: bool,
    pub service_mode: bool,
}

impl Facts {
    pub(crate) fn gather(mec: Option<&crate::mec::MecState>) -> Facts {
        use crate::install_config::values::env;
        Facts {
            missing_tools: crate::external_tools::report(false).map(|r| r.tools.iter().filter(|t| !t.found).map(|t| t.name).collect()).unwrap_or_default(),
            rack_configured: crate::rack::enabled_in(&env),
            mec_mock: std::env::var("NABIMAN_MEC_MODE").as_deref() == Ok("mock"),
            mec_poll_error: mec.and_then(|m| {
                let poll = crate::lock_safe::LockExt::lock_safe(&*m.dashboard_poll).status();
                poll.failing.then(|| poll.last_error.unwrap_or_default())
            }),
            mec_needs_restart: super::boot::mec_skipped(),
            recording_enabled: crate::terminal::recording::settings().enabled,
            dictation_url: crate::terminal::dictation::load().url().is_some(),
            api_tokens_disabled: std::env::var("NABIMAN_API_TOKENS_DISABLED").as_deref() == Ok("1"),
            service_mode: crate::run_mode::is_service(),
        }
    }
}

fn reasons_for(module: &Module, facts: &Facts) -> Vec<(Level, Reason)> {
    let mut out = Vec::new();
    let mut add = |level, code, detail: &str| out.push((level, Reason { code, detail: detail.to_string() }));
    for tool in module.addons.iter().filter(|tool| facts.missing_tools.contains(tool)) {
        if module.needs.contains(tool) {
            add(Level::Addon, "addon_missing", tool);
        } else {
            add(Level::Note, "addon_optional_missing", tool);
        }
    }
    match module.id {
        "rack" if !facts.rack_configured => add(Level::Setup, "rack_not_configured", "rack_layout_file, rack_prometheus_url"),
        "mec" => {
            if facts.mec_needs_restart {
                add(Level::Setup, "restart_required", "MEC was off when NabiMan started; its connections are made at startup");
            } else if let Some(error) = &facts.mec_poll_error {
                add(Level::Setup, "mec_collector_failing", error);
            }
            if facts.mec_mock {
                add(Level::Note, "mec_mock_mode", "mec_mode = mock: demo data");
            }
        }
        "recording" if !facts.recording_enabled => add(Level::Setup, "recording_not_enabled", "recording is switched off in its settings"),
        "voice" if !facts.dictation_url => add(Level::Setup, "dictation_not_configured", "dictation_url"),
        "public-api" if facts.api_tokens_disabled => add(Level::Setup, "api_tokens_disabled", "api_tokens_disabled"),
        _ => {}
    }
    if facts.service_mode {
        for feature in crate::run_mode::FEATURES.iter().filter(|f| f.service == crate::run_mode::Status::Unavailable) {
            let owned = |route: &str| module.routes.iter().any(|rule| rule.matches(route.trim_end_matches('/')));
            if feature.routes.iter().any(|(_, route)| owned(route)) {
                // Refused even for reading: nothing of it works in service mode.
                let whole = feature.routes.iter().any(|(writes_only, _)| !writes_only);
                add(if whole { Level::Setup } else { Level::Note }, "service_mode_unavailable", feature.key);
            }
        }
    }
    out
}

/// `(status, reasons)` for a module in `state`.
pub(crate) fn of(module: &Module, state: State, locked: bool, facts: &Facts) -> (&'static str, Vec<Reason>) {
    if state == State::Off {
        let why = if locked { vec![Reason { code: "locked", detail: "modules_off".into() }] } else { vec![] };
        return ("off", why);
    }
    let found = reasons_for(module, facts);
    let status = match found.iter().map(|(level, _)| *level).max() {
        Some(Level::Addon) => "addon_missing",
        Some(Level::Setup) => "needs_setup",
        _ => "running",
    };
    (status, found.into_iter().map(|(_, reason)| reason).collect())
}
