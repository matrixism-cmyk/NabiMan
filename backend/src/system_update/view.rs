//! What `GET /api/system/update` answers, and the checks an update must
//! pass before it may be asked for (`Blocker`).

use serde::Serialize;

use super::index::{Artifact, Version};
use super::install_mode::{self, InstallMode};
use super::progress::{self, Progress};
use super::Updates;
use crate::lock_safe::LockExt;

/// Why something cannot be done here. `code` is for the page's own text.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Blocker {
    pub code: &'static str,
    pub detail: String,
}

fn blocker(code: &'static str, detail: impl Into<String>) -> Blocker {
    Blocker { code, detail: detail.into() }
}

#[derive(Serialize)]
pub(crate) struct Action {
    pub available: bool,
    pub blockers: Vec<Blocker>,
    /// Rollback: the version it returns to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
}

#[derive(Serialize)]
struct DataFormat {
    installed: u32,
    latest: Option<u32>,
    /// The new version changes the data format: rolling back needs the data snapshot too.
    changes: bool,
}

#[derive(Serialize)]
struct ComponentRow {
    id: String,
    installed: String,
    latest: Option<String>,
    /// `update_available`, `current`, `unknown` (no verified index yet).
    status: &'static str,
    restart: String,
    data_format: DataFormat,
    notes_ko: String,
    notes_en: String,
    artifact: Option<Artifact>,
}

#[derive(Serialize)]
pub(crate) struct Status {
    current: serde_json::Value,
    install: serde_json::Value,
    check: serde_json::Value,
    latest: Option<serde_json::Value>,
    components: Vec<ComponentRow>,
    /// The modules, which are part of core: id, name key, state, `version: "core"`.
    modules: Vec<serde_json::Value>,
    pub apply: Action,
    pub rollback: Action,
    installed_versions: Vec<install_mode::Installed>,
    progress: Option<Progress>,
    last_run: Option<Progress>,
}

/// Free space where the versions are installed, in bytes.
fn free_space(path: &std::path::Path) -> Option<u64> {
    let stat = nix::sys::statvfs::statvfs(path).ok()?;
    Some(stat.blocks_available() as u64 * stat.fragment_size() as u64)
}

impl Updates {
    /// What stands in the way of any change here: the kind of install, the helper, a run in progress.
    fn common_blockers(&self, running: bool) -> Vec<Blocker> {
        let mut blockers = Vec::new();
        match self.mode() {
            InstallMode::Packaged | InstallMode::Managed => {}
            InstallMode::Source => blockers.push(blocker("source_install", "this server was not installed from a release package; updates are applied where it was built")),
            InstallMode::Dev => blockers.push(blocker("dev_install", "development server: deployed directly, not updated from here")),
        }
        if self.mode() == InstallMode::Packaged {
            if self.service_mode {
                // Service mode: only through the helper.
                if !self.helper_socket.exists() {
                    blockers.push(blocker("helper_unreachable", format!("the privileged helper is not running ({})", self.helper_socket.display())));
                }
            } else if !self.is_root {
                blockers.push(blocker("no_helper", "the API is not root and has no privileged helper (run_mode = root as an unprivileged user); run `sudo nabiman-update` on the server, or use service mode"));
            } else if !self.updater_present {
                blockers.push(blocker("no_updater", "/usr/bin/systemd-run or /usr/local/bin/nabiman-update was not found (root-owned, not writable by others); run `sudo nabiman-update` on the server"));
            }
        }
        if self.mode() == InstallMode::Managed {
            // The server's own account runs the updater here; there is no helper for it.
            if self.service_mode {
                blockers.push(blocker("managed_service_mode", "a layout without systemd (update_conf) has no privileged helper: run NabiMan in root mode there, as the account that owns the layout"));
            } else if !self.updater_present {
                let updater = self.lib.join("current/packaging/nabiman-update");
                blockers.push(blocker("no_updater", format!("{} was not found, is not executable, or can be changed by an account other than root and the one NabiMan runs as", updater.display())));
            }
        }
        if running {
            blockers.push(blocker("in_progress", "an update is in progress"));
        }
        blockers
    }

    fn apply_blockers(&self, running: bool) -> Vec<Blocker> {
        let mut blockers = self.common_blockers(running);
        if let Err(error) = &self.settings {
            blockers.push(blocker("settings", error.clone()));
        }
        let latest = self.latest.lock_safe().clone();
        let Some(latest) = latest else {
            blockers.push(blocker("no_release", "no verified release index yet: check for updates first"));
            return blockers;
        };
        if latest.version() <= self.installed {
            blockers.push(blocker("up_to_date", format!("{} is installed and is the latest release", self.installed.tag())));
            return blockers;
        }
        if self.installed < latest.min_upgrade_from() {
            blockers.push(blocker("upgrade_path", format!("{} can only be installed over {} or newer: update to that version first", latest.version, latest.min_upgrade_from)));
        }
        match latest.core().artifacts.get(std::env::consts::ARCH) {
            None => blockers.push(blocker("no_package", format!("the release has no package for {}", std::env::consts::ARCH))),
            Some(artifact) if self.versioned() => {
                // The download, its extracted copy and the new version directory.
                let needed = artifact.size.saturating_mul(4).saturating_add(64 << 20);
                if free_space(&self.lib).is_some_and(|free| free < needed) {
                    blockers.push(blocker("disk_space", format!("{} needs about {} MiB free", self.lib.display(), needed >> 20)));
                }
            }
            Some(_) => {}
        }
        blockers
    }

    fn rollback_action(&self, running: bool, versions: &[install_mode::Installed]) -> Action {
        let mut blockers = self.common_blockers(running);
        let to = versions.iter().find(|v| v.previous).map(|v| v.version.clone());
        if to.is_none() && self.versioned() {
            blockers.push(blocker("no_previous", "no previous version is installed"));
        }
        Action { available: blockers.is_empty(), blockers, to }
    }

    pub(crate) fn status(&self) -> Status {
        let requests = progress::read_requests(&self.store.dir);
        let state = progress::read_state(&self.state_dir());
        let (in_progress, last_run) = progress::view(&requests, state.as_ref());
        let running = in_progress.is_some();
        let latest = self.latest.lock_safe().clone();
        let versions = if self.versioned() { install_mode::installed_versions(&self.lib) } else { vec![] };
        let core = latest.as_ref().map(|l| l.core().clone());
        let newer = latest.as_ref().is_some_and(|l| l.version() > self.installed);
        let installed_format = super::data_format();
        let latest_format = core.as_ref().map(|c| c.data_format);
        let key = self.key();
        let apply = self.apply_blockers(running);
        Status {
            current: serde_json::json!({
                "version": self.installed.tag(), "commit": crate::runtime_identity::GIT_COMMIT, "data_format": installed_format, "arch": std::env::consts::ARCH,
                // Not the release of its version: a build deployed by hand, possibly ahead of that release.
                "dev_build": self.dev_build.is_some(), "dev_build_reason": self.dev_build, "directory": self.detected.version_dir,
            }),
            install: serde_json::json!({
                "mode": self.mode(), "reason": self.detected.reason, "run_mode": if self.service_mode { "service" } else { "root" },
                "key": key.as_ref().ok().map(|(key, source)| serde_json::json!({ "source": source, "id": key.id_hex() })),
                "key_error": key.as_ref().err(),
                "docs": "docs/release/README.md",
                // Where the versions are (packaged and managed installs), and the file that says so.
                "layout": self.versioned().then(|| serde_json::json!({
                    "lib_dir": self.lib, "state_dir": self.state_dir(),
                    "conf": self.settings.as_ref().ok().and_then(|s| s.layout.as_ref()).map(|l| l.conf.clone()),
                })),
            }),
            check: serde_json::json!({
                "enabled": self.settings.as_ref().is_ok_and(|s| s.check),
                "source": self.settings.as_ref().ok().map(|s| s.releases.clone()),
                "last": *self.last_check.lock_safe(),
            }),
            latest: latest.as_ref().map(|l| serde_json::json!({
                "version": l.version, "released_at": l.released_at, "min_upgrade_from": l.min_upgrade_from, "channel": l.channel, "newer": newer,
            })),
            components: vec![ComponentRow {
                id: "core".into(),
                installed: self.installed.tag(),
                latest: core.as_ref().map(|c| c.version.clone()),
                status: match (&latest, newer) { (None, _) => "unknown", (_, true) => "update_available", _ => "current" },
                restart: core.as_ref().map_or_else(|| "service".into(), |c| c.restart.clone()),
                data_format: DataFormat { installed: installed_format, latest: latest_format, changes: latest_format.is_some_and(|f| f != installed_format) },
                notes_ko: core.as_ref().map(|c| c.notes_ko.clone()).unwrap_or_default(),
                notes_en: core.as_ref().map(|c| c.notes_en.clone()).unwrap_or_default(),
                artifact: core.as_ref().and_then(|c| c.artifacts.get(std::env::consts::ARCH).cloned()),
            }],
            modules: crate::modules::summary(),
            apply: Action { available: apply.is_empty(), blockers: apply, to: None },
            rollback: self.rollback_action(running, &versions),
            installed_versions: versions,
            progress: in_progress,
            last_run,
        }
    }

    /// A versioned layout the updater can change: under systemd, or named by `update_conf`.
    pub(crate) fn versioned(&self) -> bool {
        matches!(self.mode(), InstallMode::Packaged | InstallMode::Managed)
    }

    /// The verified latest version, when it is newer than what runs.
    pub(crate) fn offered(&self) -> Option<Version> {
        self.latest.lock_safe().as_ref().map(|l| l.version()).filter(|v| *v > self.installed)
    }
}
