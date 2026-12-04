//! NabiMan's own updates (docs/release/update-plan.md, phase 1): look for a
//! newer signed release, show it, and have `nabiman-update` install it.
//!
//! - `GET  /api/system/update`: this version, the kind of install, the last
//!   verified release index, whether an update can be applied here (and why
//!   not), and an update in progress.
//! - `POST /api/system/update/check`: look now.
//! - `POST /api/system/update/apply {component, version}`: install the
//!   verified latest release. The version must be the one in the verified
//!   index; no URL and no other option comes from the request.
//! - `POST /api/system/update/rollback`: back to the previous version.
//! - `GET  /api/system/update/history`: finished runs.
//!
//! Super administrators only (`route_access`). The update itself is the
//! installed `nabiman-update`, started in a transient systemd unit of its
//! own by one fixed command (`privileged::system_ops::self_update_plan`),
//! or, where there is no systemd (`layout`), as a detached process. In
//! service mode the API asks the root helper for it as a typed operation
//! (`privileged::protocol::Operation::SelfUpdate`) and never runs it; in
//! root mode, where the API already is root, it runs that same command. Trust: an index
//! is read only after its minisign signature verifies with the installed
//! release key (`index::accept`), and `nabiman-update` verifies the package
//! again, with the same key, before it switches.

mod api;
mod check;
mod fetch;
mod index;
mod install_mode;
mod layout;
mod minisign;
mod progress;
mod settings;
mod view;
#[cfg(test)]
mod api_tests;
#[cfg(test)]
mod managed_tests;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use crate::install_config::values::env;
use crate::lock_safe::LockExt;
use check::{CheckRecord, Store};
use index::{ReleaseIndex, Version};
use install_mode::{Detected, InstallMode};
use settings::Settings;

pub(crate) use api::config;

/// `data_format` of this build, and the lowest version a release may be
/// updated from: packaging/release-meta.json (also read by the release
/// workflow, see scripts/release-index.py).
const RELEASE_META: &str = include_str!("../../../packaging/release-meta.json");

pub(crate) fn data_format() -> u32 {
    serde_json::from_str::<serde_json::Value>(RELEASE_META).ok().and_then(|v| v["data_format"].as_u64()).unwrap_or(0) as u32
}

/// Who hears how an update ended (set once the server has its stores).
struct Reporting {
    channels: crate::notifications::ChannelStore,
    audit: crate::audit::AuditLog,
    forwarding: crate::audit_forwarding::Forwarder,
}

pub(crate) struct Updates {
    settings: Result<Settings, String>,
    detected: Detected,
    /// The API is the unprivileged service user, with the root helper beside it.
    service_mode: bool,
    /// Root mode: the API is root itself (it starts the updater directly) and
    /// `systemd-run` and the installed `nabiman-update` are there to start.
    is_root: bool,
    updater_present: bool,
    /// How the API itself starts the updater (root mode, or a managed layout).
    start: Option<nabiman_server::privileged::system_ops::UpdaterStart>,
    /// Why what runs is not the release of its version (`install_mode::dev_build`).
    dev_build: Option<&'static str>,
    helper_socket: PathBuf,
    store: Store,
    lib: PathBuf,
    installed_key: PathBuf,
    installed: Version,
    latest: Mutex<Option<ReleaseIndex>>,
    last_check: Mutex<Option<CheckRecord>>,
    /// One check at a time; one change to requests.json at a time.
    checking: tokio::sync::Mutex<()>,
    requests: Mutex<()>,
    reporting: OnceLock<Reporting>,
}

impl Updates {
    fn new(settings: Result<Settings, String>, detected: Detected, service_mode: bool, data_dir: &std::path::Path) -> Self {
        let layout = settings.as_ref().ok().and_then(|s| s.layout.clone());
        // A managed layout brings its own updater; otherwise the systemd one.
        let start = match (&layout, &settings) {
            (Some(layout), Ok(settings)) => layout.start(&settings.state_dir),
            _ => nabiman_server::privileged::system_ops::Tools::detect().updater,
        };
        let mut updates = Self {
            settings, detected, service_mode,
            is_root: unsafe { libc::geteuid() } == 0,
            updater_present: start.is_some(),
            start,
            dev_build: None,
            helper_socket: PathBuf::from(crate::install_config::values::text_in(&env, "NABIMAN_HELPER_SOCKET").unwrap_or_else(|| "/run/nabiman-helper/control.sock".into())),
            store: check::store_in(data_dir),
            lib: layout.as_ref().map_or_else(|| PathBuf::from("/usr/local/lib/nabiman"), |l| l.lib.clone()),
            installed_key: layout.as_ref().map_or_else(|| PathBuf::from(settings::INSTALLED_KEY), |l| l.release_key()),
            installed: Version::installed(),
            latest: Mutex::new(None), last_check: Mutex::new(None),
            checking: tokio::sync::Mutex::new(()), requests: Mutex::new(()), reporting: OnceLock::new(),
        };
        updates.load();
        updates
    }

    fn from_env() -> Self {
        let settings = settings::settings_in(&env);
        if let Err(error) = &settings {
            log_warn!("update", "update settings are not valid; no update checks", error = error.clone());
        }
        let forced = settings.as_ref().ok().and_then(|s| s.forced_mode);
        let probe = install_mode::Probe::of_this_process(settings.as_ref().ok().and_then(|s| s.layout.as_ref()));
        let detected = install_mode::detect(&probe, forced);
        let dev_build = probe.exe.as_deref().and_then(|exe| install_mode::dev_build(exe, detected.version_dir.as_deref(), &Version::installed().tag()));
        let mut updates = Self::new(settings, detected, crate::run_mode::is_service(), &nabiman_server::data_dir());
        updates.dev_build = dev_build;
        updates
    }

    /// What the last check left in the data directory; the cached index only if it still verifies.
    fn load(&mut self) {
        *self.last_check.lock_safe() = self.store.load_check();
        if let Ok((key, _)) = self.key() {
            *self.latest.lock_safe() = self.store.load_index(&key, self.installed);
        }
    }

    fn mode(&self) -> InstallMode {
        self.detected.mode
    }

    fn key(&self) -> Result<(minisign::PublicKey, &'static str), String> {
        let settings = self.settings.as_ref().map_err(Clone::clone)?;
        settings::trusted_key(settings, self.mode(), &self.installed_key)
    }

    fn state_dir(&self) -> PathBuf {
        self.settings.as_ref().map_or_else(|_| PathBuf::from(settings::STATE_DIR), |s| s.state_dir.clone())
    }

    /// Looks for a release now and remembers how it went.
    async fn check_now(&self) -> CheckRecord {
        let _one = self.checking.lock().await;
        let record = match (&self.settings, self.key()) {
            (Err(error), _) => CheckRecord::now(false, "settings", error.clone()),
            (_, Err(error)) => CheckRecord::now(false, "settings", error),
            (Ok(settings), Ok((key, _))) => {
                let fetched = check::fetch_pair(&settings.index_url()).await;
                let accepted = self.latest.lock_safe().clone();
                let checked = check::judge(fetched, &key, self.installed, accepted.as_ref(), &self.store);
                if let Some(index) = checked.index {
                    *self.latest.lock_safe() = Some(index);
                }
                checked.record
            }
        };
        if !record.ok {
            log_warn!("update", "update check did not find a usable release index", outcome = record.outcome.clone(), detail = record.message.clone());
        }
        self.store.save_check(&record);
        *self.last_check.lock_safe() = Some(record.clone());
        record
    }

    /// Settles requests whose run has ended: an audit record and a notification each.
    fn reconcile(&self) {
        let _one = self.requests.lock_safe();
        let mut requests = progress::read_requests(&self.store.dir);
        if !requests.iter().any(|r| r.result.is_none()) {
            return;
        }
        let dir = self.state_dir();
        let finished = progress::settle(&mut requests, progress::read_state(&dir).as_ref(), &progress::read_history(&dir), chrono::Utc::now());
        if finished.is_empty() {
            return;
        }
        if let Err(error) = progress::write_requests(&self.store.dir, &requests) {
            log_warn!("update", "cannot record how the update ended", error = error.to_string());
        }
        for request in &finished {
            self.report(request);
        }
    }

    fn report(&self, request: &progress::Request) {
        let result = request.result.as_deref().unwrap_or("failed");
        let (from, to) = (request.from.as_str(), request.to.as_deref().unwrap_or("the previous version"));
        log_info!("update", "update finished", action = request.action.clone(), result = result.to_string(), from = from.to_string(), to = to.to_string());
        let Some(reporting) = self.reporting.get() else { return };
        let entry = crate::audit::AuditEntry {
            timestamp: chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC").to_string(),
            user: request.actor.clone(),
            method: "RESULT".into(),
            path: format!("/api/system/update/{}", if request.action == "rollback" { "rollback" } else { "apply" }),
            status: if result == "done" { 200 } else { 500 },
            ip: "local".into(),
            hash: None,
            change: Some(crate::audit_change::Change::new("system_update", "core", &request.action)
                .field("version", Some(from), request.to.as_deref())
                .field("result", None, Some(result))
                .field("detail", None, request.error.as_deref())),
        };
        if let Some(saved) = crate::audit::append_entry(&reporting.audit, entry) {
            reporting.forwarding.enqueue(&saved);
        }
        let subject = format!("NabiMan {}: {result}", if request.action == "rollback" { "rollback" } else { "update" });
        let body = format!("{} {from} -> {to}, requested by {}: {result}{}", request.action, request.actor, request.error.as_ref().map(|e| format!(" ({e})")).unwrap_or_default());
        let channels = reporting.channels.lock_safe().clone();
        // Sending can take seconds (SMTP, a webhook): never on the caller's thread.
        std::thread::spawn(move || crate::notifications::send_notification(&channels, &subject, &body));
    }
}

fn shared() -> Arc<Updates> {
    static SHARED: OnceLock<Arc<Updates>> = OnceLock::new();
    SHARED.get_or_init(|| Arc::new(Updates::from_env())).clone()
}

/// The daily check and the follow-up of updates in progress. Called once,
/// from the server's runtime, after the stores exist.
pub(crate) fn start(channels: crate::notifications::ChannelStore, audit: crate::audit::AuditLog, forwarding: crate::audit_forwarding::Forwarder) {
    let updates = shared();
    let _ = updates.reporting.set(Reporting { channels, audit, forwarding });
    actix_web::rt::spawn(async move {
        // An update that restarted this server is settled first; the first look for a release waits a little.
        let mut ticks = 0u64;
        loop {
            let reconciling = updates.clone();
            let _ = actix_web::web::block(move || reconciling.reconcile()).await;
            let enabled = updates.settings.as_ref().is_ok_and(|s| s.check);
            if enabled && ticks >= 12 && ticks % 12 == 0 && CheckRecord::due(updates.last_check.lock_safe().as_ref(), chrono::Utc::now()) {
                updates.check_now().await;
            }
            ticks += 1;
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        }
    });
}

#[cfg(test)]
mod meta_tests {
    /// packaging/release-meta.json names each database's schema version. A
    /// new migration step changes one of them, this test fails, and whoever
    /// adds the step decides there whether `data_format` goes up (it does
    /// when an older NabiMan can no longer open the data).
    #[test]
    fn data_format_is_reviewed_whenever_a_schema_changes() {
        let meta: serde_json::Value = serde_json::from_str(super::RELEASE_META).unwrap();
        let schemas = [
            &crate::audit_forwarding::store::SCHEMA, &crate::terminal::claude_events::SCHEMA, &crate::mec::db::schema::SCHEMA,
            &crate::server_facts::SCHEMA, &crate::terminal::topology::SCHEMA, &crate::usage::ledger::SCHEMA,
        ];
        let listed = meta["sqlite_schemas"].as_object().unwrap();
        assert_eq!(listed.len(), schemas.len(), "packaging/release-meta.json lists every database");
        for schema in schemas {
            assert_eq!(listed.get(schema.name).and_then(|v| v.as_i64()), Some(schema.current()),
                "{}: update packaging/release-meta.json (and data_format if older versions cannot read the new schema)", schema.name);
        }
        assert!(super::data_format() >= 1);
        assert!(super::Version::parse(meta["min_upgrade_from"].as_str().unwrap()).unwrap() <= super::Version::installed());
    }
}
