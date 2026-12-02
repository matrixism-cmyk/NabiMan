//! What kind of install this is, which decides whether the update button
//! exists at all:
//!
//! - `packaged`: the server runs from `/usr/local/lib/nabiman/<version>/`,
//!   there is a `current` link beside it and `nabiman-update` is installed
//!   (what `install.sh` sets up). Only this kind can be updated from the page.
//! - `source`: anything else on a machine that runs systemd (a source build
//!   started by a unit, a binary copied into place).
//! - `dev`: no systemd (this development box under supervisor, a container).
//!
//! `update_install_mode` overrides the detection (tests).

use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum InstallMode {
    Packaged,
    Source,
    Dev,
}

/// What detection looks at; tests build their own.
pub(crate) struct Probe {
    /// The running executable (`/proc/self/exe`, resolved).
    pub exe: Option<PathBuf>,
    /// `/usr/local/lib/nabiman`.
    pub lib: PathBuf,
    /// `/usr/local/bin/nabiman-update`.
    pub updater: PathBuf,
    /// systemd is this machine's init (`/run/systemd/system` exists).
    pub systemd: bool,
}

impl Probe {
    pub(crate) fn of_this_process() -> Self {
        Self {
            exe: std::fs::read_link("/proc/self/exe").ok(),
            lib: PathBuf::from("/usr/local/lib/nabiman"),
            updater: PathBuf::from("/usr/local/bin/nabiman-update"),
            systemd: Path::new("/run/systemd/system").is_dir(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Detected {
    pub mode: InstallMode,
    /// `forced`, `packaged`, `not_versioned`, `no_current_link`, `no_updater`, `no_systemd`.
    pub reason: &'static str,
    /// The version directory the server runs from (packaged installs).
    #[serde(skip)]
    pub version_dir: Option<String>,
}

/// The `<version>` when `exe` is `<lib>/<version>/nabiman-server`.
fn versioned(exe: &Path, lib: &Path) -> Option<String> {
    let dir = exe.parent()?;
    (dir.parent()? == lib && exe.file_name()? == "nabiman-server").then(|| dir.file_name()?.to_str().map(String::from))?
}

pub(crate) fn detect(probe: &Probe, forced: Option<InstallMode>) -> Detected {
    let version_dir = probe.exe.as_deref().and_then(|exe| versioned(exe, &probe.lib));
    if let Some(mode) = forced {
        return Detected { mode, reason: "forced", version_dir };
    }
    let other = |reason| Detected { mode: if probe.systemd { InstallMode::Source } else { InstallMode::Dev }, reason: if probe.systemd { reason } else { "no_systemd" }, version_dir: None };
    if version_dir.is_none() {
        return other("not_versioned");
    }
    if !std::fs::symlink_metadata(probe.lib.join("current")).is_ok_and(|m| m.file_type().is_symlink()) {
        return other("no_current_link");
    }
    if !probe.updater.exists() {
        return other("no_updater");
    }
    if !probe.systemd {
        return other("no_systemd");
    }
    Detected { mode: InstallMode::Packaged, reason: "packaged", version_dir }
}

/// One installed version, as `nabiman-update --list` shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Installed {
    pub version: String,
    pub current: bool,
    pub previous: bool,
}

fn link_name(link: &Path) -> Option<String> {
    std::fs::read_link(link).ok()?.file_name()?.to_str().map(String::from)
}

/// The versions under `lib`, newest activation first.
pub(crate) fn installed_versions(lib: &Path) -> Vec<Installed> {
    let (current, previous) = (link_name(&lib.join("current")), link_name(&lib.join("previous")));
    let mut found: Vec<(std::time::SystemTime, String)> = std::fs::read_dir(lib).into_iter().flatten().flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.file_name().to_str()?.to_string())))
        .filter(|(_, name)| !name.starts_with('.'))
        .collect();
    found.sort_by(|a, b| b.cmp(a));
    found.into_iter().map(|(_, version)| Installed { current: current.as_deref() == Some(&version), previous: previous.as_deref() == Some(&version), version }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tree(PathBuf);
    impl Tree {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("nabiman-install-mode-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(root.join("lib/v1.0.0")).unwrap();
            std::fs::create_dir_all(root.join("bin")).unwrap();
            std::fs::write(root.join("lib/v1.0.0/nabiman-server"), "").unwrap();
            Self(root)
        }
        fn probe(&self, exe: &str, systemd: bool) -> Probe {
            Probe { exe: Some(self.0.join(exe)), lib: self.0.join("lib"), updater: self.0.join("bin/nabiman-update"), systemd }
        }
        fn link_and_updater(&self) {
            std::os::unix::fs::symlink("v1.0.0", self.0.join("lib/current")).unwrap();
            std::fs::write(self.0.join("bin/nabiman-update"), "").unwrap();
        }
    }
    impl Drop for Tree {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_versioned_install_with_its_link_and_updater_is_packaged() {
        let tree = Tree::new();
        // The directory alone is not enough.
        assert_eq!(detect(&tree.probe("lib/v1.0.0/nabiman-server", true), None).reason, "no_current_link");
        std::os::unix::fs::symlink("v1.0.0", tree.0.join("lib/current")).unwrap();
        assert_eq!(detect(&tree.probe("lib/v1.0.0/nabiman-server", true), None).reason, "no_updater");
        std::fs::write(tree.0.join("bin/nabiman-update"), "").unwrap();
        let found = detect(&tree.probe("lib/v1.0.0/nabiman-server", true), None);
        assert_eq!((found.mode, found.reason, found.version_dir.as_deref()), (InstallMode::Packaged, "packaged", Some("v1.0.0")));
    }

    #[test]
    fn anything_else_is_source_under_systemd_and_dev_without() {
        let tree = Tree::new();
        tree.link_and_updater();
        for exe in ["bin/nabiman-server", "lib/nabiman-server", "lib/v1.0.0/other", "lib/v1.0.0/sub/nabiman-server", "src/backend/target/release/nabiman-server"] {
            let found = detect(&tree.probe(exe, true), None);
            assert_eq!((found.mode, found.reason), (InstallMode::Source, "not_versioned"), "{exe}");
            assert_eq!(detect(&tree.probe(exe, false), None).mode, InstallMode::Dev, "{exe}");
        }
        // The packaged layout without systemd (a container image): nothing could restart it.
        let found = detect(&tree.probe("lib/v1.0.0/nabiman-server", false), None);
        assert_eq!((found.mode, found.reason), (InstallMode::Dev, "no_systemd"));
        let unknown = Probe { exe: None, ..tree.probe("x", true) };
        assert_eq!(detect(&unknown, None).mode, InstallMode::Source);
    }

    #[test]
    fn the_setting_overrides_detection() {
        let tree = Tree::new();
        let found = detect(&tree.probe("bin/nabiman-server", false), Some(InstallMode::Packaged));
        assert_eq!((found.mode, found.reason), (InstallMode::Packaged, "forced"));
        assert_eq!(detect(&tree.probe("lib/v1.0.0/nabiman-server", true), Some(InstallMode::Dev)).mode, InstallMode::Dev);
    }

    #[test]
    fn installed_versions_mark_current_and_previous() {
        let tree = Tree::new();
        let lib = tree.0.join("lib");
        std::fs::create_dir_all(lib.join("v1.0.1")).unwrap();
        std::fs::create_dir_all(lib.join(".update.tmp")).unwrap();
        std::os::unix::fs::symlink("v1.0.1", lib.join("current")).unwrap();
        std::os::unix::fs::symlink("v1.0.0", lib.join("previous")).unwrap();
        let mut list = installed_versions(&lib);
        list.sort_by(|a, b| a.version.cmp(&b.version));
        assert_eq!(list, [
            Installed { version: "v1.0.0".into(), current: false, previous: true },
            Installed { version: "v1.0.1".into(), current: true, previous: false },
        ]);
        assert!(installed_versions(&tree.0.join("missing")).is_empty());
    }
}
