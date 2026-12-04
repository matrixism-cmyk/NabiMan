//! An install without systemd (a container, supervisor): `update_conf`
//! names a small file, written by `packaging/nabiman-managed-setup`, that
//! says where the versions, the updater's state and the release key are.
//! `nabiman-update --conf` reads the same file (and its restart command);
//! the server only needs the directories.
//!
//! The file is `KEY=value` lines; `#` starts a comment line; quotes around a
//! value are dropped; nothing is expanded.

use std::path::{Path, PathBuf};

use nabiman_server::privileged::system_ops::{trusted_file, UpdaterStart};

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Layout {
    pub conf: PathBuf,
    /// `LIB_DIR`: `<version>/`, `current`, `previous`.
    pub lib: PathBuf,
    /// `STATE_DIR`: what `nabiman-update` writes about its runs.
    pub state_dir: PathBuf,
    /// `CONFIG_DIR` (default: where the file is): `release.pub`.
    pub config_dir: PathBuf,
}

fn value(text: &str, key: &str) -> Option<String> {
    let raw = text.lines().filter_map(|line| line.strip_prefix(key)?.strip_prefix('=')).last()?.trim_end();
    let unquoted = [('"', '"'), ('\'', '\'')].iter().find_map(|(open, close)| raw.strip_prefix(*open)?.strip_suffix(*close)).unwrap_or(raw);
    (!unquoted.is_empty()).then(|| unquoted.to_string())
}

pub(crate) fn parse(conf: &Path, text: &str) -> Result<Layout, String> {
    let dir = |key: &str| match value(text, key).map(PathBuf::from) {
        Some(path) if !path.is_absolute() => Err(format!("{}: {key} must be an absolute path", conf.display())),
        other => Ok(other),
    };
    let need = |key: &str| dir(key)?.ok_or_else(|| format!("{} does not name {key}", conf.display()));
    Ok(Layout {
        conf: conf.to_path_buf(),
        lib: need("LIB_DIR")?,
        state_dir: need("STATE_DIR")?,
        config_dir: dir("CONFIG_DIR")?.or_else(|| conf.parent().map(Path::to_path_buf)).unwrap_or_else(|| PathBuf::from("/")),
    })
}

/// Reads `update_conf`. The file decides what the updater runs to restart
/// the server, so it must be one only root or this server's account can change.
pub(crate) fn load(conf: &Path) -> Result<Layout, String> {
    if !conf.is_absolute() {
        return Err(format!("NABIMAN_UPDATE_CONF must be an absolute path, not {}", conf.display()));
    }
    let text = std::fs::read_to_string(conf).map_err(|e| format!("cannot read NABIMAN_UPDATE_CONF {}: {e}", conf.display()))?;
    if !trusted_file(conf, false) {
        return Err(format!("{} must belong to root or to the account NabiMan runs as, and not be writable by others", conf.display()));
    }
    parse(conf, &text)
}

impl Layout {
    /// The updater of the version in use (each package brings its own).
    pub(crate) fn updater(&self) -> PathBuf {
        self.lib.join("current/packaging/nabiman-update")
    }
    pub(crate) fn release_key(&self) -> PathBuf {
        self.config_dir.join("release.pub")
    }
    /// How the API starts the updater here; none while the updater is not a
    /// file this process may run (missing, or someone else could change it).
    pub(crate) fn start(&self, state_dir: &Path) -> Option<UpdaterStart> {
        let updater = self.updater();
        trusted_file(&updater, true).then(|| UpdaterStart::Detached { updater, conf: self.conf.clone(), log: state_dir.join("update.log") })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_is_plain_key_value_lines() {
        let conf = Path::new("/opt/nabiman/update.conf");
        let text = "# comment\nLIB_DIR=/opt/nabiman/releases\nSTATE_DIR=\"/opt/nabiman/update-state\"  \nRESTART_CMD=supervisorctl restart nabiman\nHEALTH_URL=http://127.0.0.1:8080\n#LIB_DIR=/commented\nXLIB_DIR=/other\n";
        let layout = parse(conf, text).unwrap();
        assert_eq!((layout.lib.to_str(), layout.state_dir.to_str(), layout.config_dir.to_str()), (Some("/opt/nabiman/releases"), Some("/opt/nabiman/update-state"), Some("/opt/nabiman")));
        assert_eq!(layout.updater(), PathBuf::from("/opt/nabiman/releases/current/packaging/nabiman-update"));
        assert_eq!(layout.release_key(), PathBuf::from("/opt/nabiman/release.pub"));
        // The last line wins; CONFIG_DIR moves the key; nothing is expanded.
        let moved = parse(conf, &format!("{text}LIB_DIR='/srv/$HOME/r'\nCONFIG_DIR=/etc/nabiman\n")).unwrap();
        assert_eq!((moved.lib.to_str(), moved.release_key().to_str()), (Some("/srv/$HOME/r"), Some("/etc/nabiman/release.pub")));
        assert!(parse(conf, "STATE_DIR=/s\n").unwrap_err().contains("LIB_DIR"));
        assert!(parse(conf, "LIB_DIR=/l\nSTATE_DIR=\n").unwrap_err().contains("STATE_DIR"));
        assert!(parse(conf, "LIB_DIR=releases\nSTATE_DIR=/s\n").unwrap_err().contains("absolute"));
    }

    #[test]
    fn a_file_others_can_change_is_refused_and_the_updater_must_be_runnable() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("nabiman-layout-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("releases/v1.0.0/packaging")).unwrap();
        let conf = dir.join("update.conf");
        assert!(load(&conf).unwrap_err().contains("cannot read"));
        assert!(load(Path::new("update.conf")).unwrap_err().contains("absolute"));
        std::fs::write(&conf, format!("LIB_DIR={0}/releases\nSTATE_DIR={0}/state\n", dir.display())).unwrap();
        std::fs::set_permissions(&conf, std::fs::Permissions::from_mode(0o666)).unwrap();
        assert!(load(&conf).unwrap_err().contains("writable by others"));
        std::fs::set_permissions(&conf, std::fs::Permissions::from_mode(0o644)).unwrap();
        let layout = load(&conf).unwrap();
        // No current link, then a script that is not executable, then one that is.
        assert_eq!(layout.start(&layout.state_dir), None);
        std::os::unix::fs::symlink("v1.0.0", dir.join("releases/current")).unwrap();
        std::fs::write(layout.updater(), "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(layout.updater(), std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(layout.start(&layout.state_dir), None);
        std::fs::set_permissions(layout.updater(), std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(layout.start(&layout.state_dir), Some(UpdaterStart::Detached { updater: layout.updater(), conf: conf.clone(), log: dir.join("state/update.log") }));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
