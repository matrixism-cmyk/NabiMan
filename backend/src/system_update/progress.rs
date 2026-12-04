//! How an update is going, and how past ones ended.
//!
//! `nabiman-update` (root) writes `state.json` at every stage and appends
//! each finished run to `history.jsonl`, both in its own directory
//! (`/var/lib/nabiman-update`, root's; readable by the API). The API only
//! reads them, so it can answer after it has itself been restarted by the
//! update. What the API knows and the updater does not (who pressed the
//! button) is kept in `data_dir/update/requests.json` and joined by time.

use std::path::Path;

use serde::{Deserialize, Serialize};

/// The stages, in order; the last three end a run.
pub(crate) const STAGES: &[&str] = &["download", "verify", "backup", "switch", "restart", "health", "done", "rolled_back", "failed"];
/// A request the updater has not picked up after this long did not start.
const START_GRACE_SECS: i64 = 120;
const KEEP: usize = 50;

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct StageAt {
    pub stage: String,
    pub at: String,
}

/// `state.json`, and one line of `history.jsonl`.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct RunState {
    pub schema: u32,
    /// `update` or `rollback`.
    pub action: String,
    pub stage: String,
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub to: Option<String>,
    pub started_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub pid: Option<u32>,
    /// Where the data snapshot taken before the switch is.
    #[serde(default)]
    pub snapshot: Option<String>,
    #[serde(default)]
    pub stages: Vec<StageAt>,
}

impl RunState {
    pub(crate) fn finished(&self) -> bool {
        matches!(self.stage.as_str(), "done" | "rolled_back" | "failed")
    }
    /// Still going: not at an end and its process exists.
    pub(crate) fn running(&self) -> bool {
        !self.finished() && self.pid.is_some_and(|pid| Path::new(&format!("/proc/{pid}")).exists())
    }
    fn valid(&self) -> bool {
        self.schema == 1 && matches!(self.action.as_str(), "update" | "rollback") && STAGES.contains(&self.stage.as_str()) && time(&self.started_at).is_some()
    }
}

fn time(text: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(text).ok().map(|t| t.with_timezone(&chrono::Utc))
}

fn small_file(path: &Path, max: u64) -> Option<String> {
    std::fs::metadata(path).ok().filter(|m| m.is_file() && m.len() <= max)?;
    std::fs::read_to_string(path).ok()
}

pub(crate) fn read_state(dir: &Path) -> Option<RunState> {
    serde_json::from_str::<RunState>(&small_file(&dir.join("state.json"), 64 * 1024)?).ok().filter(RunState::valid)
}

/// Finished runs, newest first.
pub(crate) fn read_history(dir: &Path) -> Vec<RunState> {
    let text = small_file(&dir.join("history.jsonl"), 1024 * 1024).unwrap_or_default();
    let mut runs: Vec<RunState> = text.lines().filter_map(|l| serde_json::from_str::<RunState>(l).ok()).filter(RunState::valid).collect();
    runs.reverse();
    runs.truncate(KEEP);
    runs
}

/// What the API was asked to do, and (once known) how it ended.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct Request {
    pub id: String,
    pub action: String,
    pub actor: String,
    pub from: String,
    #[serde(default)]
    pub to: Option<String>,
    pub requested_at: String,
    /// `done`, `rolled_back`, `failed`, `not_started`; none while it runs.
    #[serde(default)]
    pub result: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub finished_at: Option<String>,
}

impl Request {
    pub(crate) fn new(action: &str, actor: &str, from: &str, to: Option<&str>) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(), action: action.into(), actor: actor.into(), from: from.into(), to: to.map(String::from),
            requested_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true), result: None, error: None, finished_at: None,
        }
    }
    /// The updater's run that answers this request: same action, started at or after it.
    fn matches(&self, run: &RunState) -> bool {
        let (Some(asked), Some(started)) = (time(&self.requested_at), time(&run.started_at)) else { return false };
        run.action == self.action && started >= asked - chrono::Duration::seconds(5) && started <= asked + chrono::Duration::seconds(START_GRACE_SECS)
    }
}

pub(crate) fn read_requests(store: &Path) -> Vec<Request> {
    small_file(&store.join("requests.json"), 1024 * 1024).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub(crate) fn write_requests(store: &Path, requests: &[Request]) -> std::io::Result<()> {
    std::fs::create_dir_all(store)?;
    let keep = &requests[requests.len().saturating_sub(KEEP)..];
    crate::private_storage::write(&store.join("requests.json"), &serde_json::to_vec_pretty(keep).map_err(std::io::Error::other)?)
}

/// Settles the requests that have ended: returns those newly finished (for
/// the audit record and the notification). `now` is given for tests.
pub(crate) fn settle(requests: &mut [Request], state: Option<&RunState>, history: &[RunState], now: chrono::DateTime<chrono::Utc>) -> Vec<Request> {
    let mut finished = Vec::new();
    for request in requests.iter_mut().filter(|r| r.result.is_none()) {
        let run = state.filter(|s| request.matches(s)).or_else(|| history.iter().find(|h| request.matches(h)));
        let end = match run {
            Some(run) if run.finished() => Some((run.stage.clone(), run.error.clone(), run.updated_at.clone())),
            Some(run) if !run.running() => Some(("failed".into(), Some(format!("the updater stopped during {}", run.stage)), run.updated_at.clone())),
            Some(_) => None,
            None if time(&request.requested_at).map_or(true, |at| now.signed_duration_since(at).num_seconds() > START_GRACE_SECS) => {
                Some(("not_started".into(), Some("the updater did not start (see journalctl -u nabiman-self-update; without systemd, update.log in the updater's state directory)".into()), now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)))
            }
            None => None,
        };
        if let Some((result, error, at)) = end {
            (request.result, request.error, request.finished_at) = (Some(result), error, Some(at));
            finished.push(request.clone());
        }
    }
    finished
}

/// What the page shows while an update runs (and right after).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Progress {
    pub action: String,
    /// `requested` until the updater has written its first stage.
    pub stage: String,
    pub from: Option<String>,
    pub to: Option<String>,
    pub started_at: String,
    pub updated_at: String,
    pub error: Option<String>,
    pub running: bool,
    /// Ended without reaching an end stage: the updater was stopped.
    pub interrupted: bool,
    pub requested_by: Option<String>,
    pub stages: Vec<StageAt>,
}

/// The run in progress or, when none is, the last one that ended.
pub(crate) fn view(requests: &[Request], state: Option<&RunState>) -> (Option<Progress>, Option<Progress>) {
    let asker = |run: &RunState| requests.iter().rev().find(|r| r.matches(run)).map(|r| r.actor.clone());
    let shown = |run: &RunState| Progress {
        action: run.action.clone(), stage: run.stage.clone(), from: run.from.clone(), to: run.to.clone(), started_at: run.started_at.clone(),
        updated_at: run.updated_at.clone(), error: run.error.clone(), running: run.running(), interrupted: !run.finished() && !run.running(),
        requested_by: asker(run), stages: run.stages.clone(),
    };
    let pending = requests.iter().rev().find(|r| r.result.is_none());
    match (state, pending) {
        (Some(run), _) if run.running() => (Some(shown(run)), None),
        // Asked, and the updater has not written anything for this request yet.
        (state, Some(request)) if !state.is_some_and(|s| request.matches(s)) => (Some(Progress {
            action: request.action.clone(), stage: "requested".into(), from: Some(request.from.clone()), to: request.to.clone(),
            started_at: request.requested_at.clone(), updated_at: request.requested_at.clone(), error: None, running: true, interrupted: false,
            requested_by: Some(request.actor.clone()), stages: vec![],
        }), state.map(shown)),
        (Some(run), _) => (None, Some(shown(run))),
        (None, _) => (None, None),
    }
}

/// One line of the history list: a finished run, with who asked when known.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct HistoryEntry {
    pub action: String,
    pub from: Option<String>,
    pub to: Option<String>,
    pub result: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub error: Option<String>,
    pub actor: Option<String>,
}

pub(crate) fn history(requests: &[Request], runs: &[RunState]) -> Vec<HistoryEntry> {
    let mut entries: Vec<HistoryEntry> = runs.iter().map(|run| HistoryEntry {
        action: run.action.clone(), from: run.from.clone(), to: run.to.clone(), result: run.stage.clone(), started_at: run.started_at.clone(),
        finished_at: Some(run.updated_at.clone()), error: run.error.clone(), actor: requests.iter().rev().find(|r| r.matches(run)).map(|r| r.actor.clone()),
    }).collect();
    // Requests that never became a run (the helper refused later, the unit did not start).
    entries.extend(requests.iter().filter(|r| r.result.as_deref() == Some("not_started")).map(|r| HistoryEntry {
        action: r.action.clone(), from: Some(r.from.clone()), to: r.to.clone(), result: "not_started".into(), started_at: r.requested_at.clone(),
        finished_at: r.finished_at.clone(), error: r.error.clone(), actor: Some(r.actor.clone()),
    }));
    entries.sort_by(|a, b| time(&b.started_at).cmp(&time(&a.started_at)));
    entries.truncate(KEEP);
    entries
}

#[cfg(test)]
#[path = "progress_tests.rs"]
mod tests;
