//! Modules: the parts of NabiMan a super administrator can turn off, on, or
//! leave to each user (`docs/release/modules-plan.md`).
//!
//! - `registry`: the one table of what each module is made of.
//! - `state`: `modules.json` and `module_prefs.json` in the data directory.
//! - `gate`: the middleware that answers 404 for a module that is off.
//! - `status`: how each module is doing, and why.
//! - `http`: `GET /api/modules`, `PUT /api/modules/{id}`, `PUT /api/modules/mine`.
//! - `boot`: startup (seed, load, whether MEC connects).
//!
//! "Optional" changes only what a user sees; the API and the background
//! work follow the server-wide state (anything but off runs).

pub(crate) mod boot;
mod gate;
mod http;
pub(crate) mod registry;
pub(crate) mod state;
mod status;
#[cfg(test)]
mod gate_tests;
#[cfg(test)]
mod tests;

pub(crate) use gate::{disabled, gate};
pub(crate) use http::config;
pub(crate) use registry::MODULES;
pub(crate) use state::forget_user;

/// Whether a module runs on this server now (on, or optional). Read live by
/// the gate and by every background task at each tick.
pub(crate) fn is_on(id: &str) -> bool {
    state::with(|store| store.state(id) != state::State::Off)
}

/// The modules as the update screen lists them: part of core, with their state.
pub(crate) fn summary() -> Vec<serde_json::Value> {
    state::with(|store| {
        MODULES.iter().map(|m| serde_json::json!({ "id": m.id, "name": m.name, "state": store.state(m.id).as_str(), "version": "core" })).collect()
    })
}

/// For a test: these modules are off on this thread until the guard drops.
#[cfg(test)]
pub(crate) fn off_for_test(ids: &[&str]) -> state::TestStore {
    let modules = ids.iter().map(|id| (id.to_string(), state::Entry { state: state::State::Off, default_on: true })).collect();
    state::test_store(state::Store { modules, ..Default::default() })
}
