//! How NabiMan's own updater is started, so that it outlives the server it
//! restarts: one fixed argv either way, and only the version from outside.
//!
//! - `Systemd`: a transient unit (`systemd-run --unit=nabiman-self-update`).
//!   The helper (service mode) and the root API both use it.
//! - `Detached`: no systemd (a container, supervisor). The API starts the
//!   installed updater itself as the leader of a new session, with its output
//!   in a log file: it is in no process group or terminal of the server, so
//!   stopping the server (and its whole group) does not stop the update.
use super::protocol::Operation;
use super::system_ops::{Plan, Step, UPDATE_UNIT};
use std::{
    fs,
    io,
    os::unix::{fs::{MetadataExt, OpenOptionsExt}, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UpdaterStart {
    Systemd { run: PathBuf, updater: PathBuf },
    /// `updater --conf conf ...`, detached; what it prints goes to `log`.
    Detached { updater: PathBuf, conf: PathBuf, log: PathBuf },
}

/// The log is kept to about this size (one older file beside it).
const LOG_MAX: u64 = 1024 * 1024;

/// A file root or this process's own account owns, that nobody else can
/// change: what may be run (or read for what to run) as this process.
pub fn trusted_file(path: &Path, executable: bool) -> bool {
    let own = unsafe { libc::geteuid() };
    fs::metadata(path).is_ok_and(|m| m.is_file() && (!executable || m.mode() & 0o111 != 0) && (m.uid() == 0 || m.uid() == own) && m.mode() & 0o022 == 0)
}

/// The one command for `operation` (already validated: `system_ops::plan`).
pub(super) fn plan(operation: &Operation, start: Option<&UpdaterStart>) -> Result<Plan, String> {
    let what: Vec<String> = match operation {
        Operation::SelfUpdate { version } => vec!["--version".into(), version.clone()],
        Operation::SelfRollback {} => vec!["--rollback".into()],
        _ => return Err("Not an update operation".into()),
    };
    let text = |path: &Path| path.to_string_lossy().into_owned();
    let (program, mut args, detach) = match start.ok_or("systemd-run or /usr/local/bin/nabiman-update not found (packaged installs under systemd, or a layout named by update_conf)")? {
        // Its own unit, not a child: the update restarts this helper and the
        // API, and must outlive both. systemd-run returns once it has started.
        UpdaterStart::Systemd { run, updater } => (run.clone(), vec![
            format!("--unit={UPDATE_UNIT}"), "--collect".into(), "--quiet".into(), "--no-ask-password".into(), "--description=NabiMan update".into(), "--".into(), text(updater),
        ], None),
        UpdaterStart::Detached { updater, conf, log } => (updater.clone(), vec!["--conf".into(), text(conf)], Some(log.clone())),
    };
    args.extend(what);
    Ok(Plan { backend: "nabiman-update", steps: vec![Step { program, args }], deadline: Duration::from_secs(30), tail: false, detach })
}

fn open_log(log: &Path) -> io::Result<fs::File> {
    if let Some(dir) = log.parent() {
        fs::create_dir_all(dir)?;
    }
    if fs::metadata(log).is_ok_and(|m| m.len() > LOG_MAX) {
        let _ = fs::rename(log, log.with_extension("log.1"));
    }
    fs::OpenOptions::new().create(true).append(true).mode(0o644).open(log)
}

/// Starts `step` as the leader of a new session and returns its pid at once.
/// Nothing of the caller's reaches it but the fixed environment below: no
/// terminal, no process group, no open file (the standard library opens
/// everything close-on-exec), so it lives on when the caller is stopped.
pub fn spawn_detached(step: &Step, log: &Path) -> io::Result<u32> {
    let mut out = open_log(log)?;
    // The log is appended to: say where each run begins.
    let _ = io::Write::write_all(&mut out, format!("=== {} {} {}\n", chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true), step.program.display(), step.args.join(" ")).as_bytes());
    let err = out.try_clone()?;
    let mut command = Command::new(&step.program);
    command.args(&step.args).env_clear()
        .env("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin").env("LC_ALL", "C")
        .current_dir("/").stdin(Stdio::null()).stdout(out).stderr(err);
    // Safety: setsid is async-signal-safe, and nothing else runs between fork and exec.
    unsafe {
        command.pre_exec(|| if libc::setsid() == -1 { Err(io::Error::last_os_error()) } else { Ok(()) });
    }
    let mut child = command.spawn()?;
    let pid = child.id();
    // While this process lives it collects the exit status, so a run that ended is not left as a zombie that looks alive.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(pid)
}

#[cfg(test)]
#[path = "self_update_detached_tests.rs"]
mod detached_tests;
