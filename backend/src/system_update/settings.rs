//! The update settings (`update_*` in nabiman.toml, `NABIMAN_UPDATE_*`):
//! whether to look for releases, where, and with which key.

use std::path::PathBuf;

use crate::install_config::values::{text_in, Lookup};

use super::install_mode::InstallMode;
use super::layout::{self, Layout};
use super::minisign::PublicKey;

pub(crate) const DEFAULT_REPO: &str = "matrixism-cmyk/NabiMan";
/// The key `install.sh` installs; `nabiman-update` checks packages with it.
pub(crate) const INSTALLED_KEY: &str = "/etc/nabiman/release.pub";
/// The same key as shipped in the source tree, for installs without the file.
const BUILT_IN_KEY: &str = include_str!("../../../docs/release/nabiman-release.pub");
/// Where `nabiman-update` (root) writes its progress, history and snapshots.
pub(crate) const STATE_DIR: &str = "/var/lib/nabiman-update";

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Settings {
    /// `update_check`: look for a new release once a day (default on).
    pub check: bool,
    /// What replaces `https://github.com/<repo>/releases` (`update_base_url`).
    pub releases: String,
    /// `update_public_key_file`: another key file (tests, a private rebuild).
    pub key_file: Option<PathBuf>,
    /// `update_install_mode`: say what kind of install this is (tests).
    pub forced_mode: Option<InstallMode>,
    pub state_dir: PathBuf,
    /// `update_conf`: the layout of an install without systemd (`layout`).
    pub layout: Option<Layout>,
}

fn plain_repo(repo: &str) -> bool {
    let part = |p: &str| (1..=100).contains(&p.len()) && !p.starts_with('.') && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    repo.split_once('/').is_some_and(|(owner, name)| part(owner) && part(name))
}

/// A mirror address: https, or plain http on this machine only (tests).
/// No credentials, query or fragment; the trailing `/` is dropped.
pub(crate) fn mirror(text: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(text).map_err(|_| format!("NABIMAN_UPDATE_BASE_URL is not a URL: {text:?}"))?;
    let host = url.host_str().unwrap_or("");
    let loopback = host == "localhost" || host.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    let scheme_ok = url.scheme() == "https" || (url.scheme() == "http" && loopback);
    if !scheme_ok || host.is_empty() {
        return Err("NABIMAN_UPDATE_BASE_URL must be https:// (http:// only for 127.0.0.1 or localhost)".into());
    }
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err("NABIMAN_UPDATE_BASE_URL may not carry a user, password, query or fragment".into());
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

pub(crate) fn settings_in(get: Lookup) -> Result<Settings, String> {
    let check = !matches!(text_in(get, "NABIMAN_UPDATE_CHECK").as_deref().map(str::to_ascii_lowercase).as_deref(), Some("off" | "false" | "0" | "no"));
    let repo = text_in(get, "NABIMAN_UPDATE_REPO").unwrap_or_else(|| DEFAULT_REPO.into());
    if !plain_repo(&repo) {
        return Err(format!("NABIMAN_UPDATE_REPO is owner/name, not {repo:?}"));
    }
    let releases = match text_in(get, "NABIMAN_UPDATE_BASE_URL") {
        Some(url) => mirror(&url)?,
        None => format!("https://github.com/{repo}/releases"),
    };
    let forced_mode = match text_in(get, "NABIMAN_UPDATE_INSTALL_MODE").as_deref() {
        None => None,
        Some("packaged") => Some(InstallMode::Packaged),
        Some("source") => Some(InstallMode::Source),
        Some("dev") => Some(InstallMode::Dev),
        Some("managed") => Some(InstallMode::Managed),
        Some(other) => return Err(format!("NABIMAN_UPDATE_INSTALL_MODE is packaged, managed, source or dev, not {other:?}")),
    };
    let layout = text_in(get, "NABIMAN_UPDATE_CONF").map(|conf| layout::load(std::path::Path::new(&conf))).transpose()?;
    let state_dir = text_in(get, "NABIMAN_UPDATE_STATE_DIR").map(PathBuf::from)
        .or_else(|| layout.as_ref().map(|l| l.state_dir.clone()))
        .unwrap_or_else(|| PathBuf::from(STATE_DIR));
    Ok(Settings {
        check,
        releases,
        key_file: text_in(get, "NABIMAN_UPDATE_PUBLIC_KEY_FILE").map(PathBuf::from),
        forced_mode,
        state_dir,
        layout,
    })
}

impl Settings {
    /// The latest release's index, as GitHub serves it (and a mirror must).
    pub(crate) fn index_url(&self) -> String {
        format!("{}/latest/download/{}", self.releases, super::index::FILE)
    }
}

/// The key an index must be signed with, and where it came from
/// (`override`, `installed`, `built_in`).
pub(crate) fn trusted_key(settings: &Settings, mode: InstallMode, installed: &std::path::Path) -> Result<(PublicKey, &'static str), String> {
    let read = |path: &std::path::Path| {
        let text = std::fs::read_to_string(path).map_err(|e| format!("cannot read the release key {}: {e}", path.display()))?;
        PublicKey::parse(&text).map_err(|_| format!("{} is not a minisign public key", path.display()))
    };
    if let Some(path) = &settings.key_file {
        return read(path).map(|key| (key, "override"));
    }
    if installed.exists() {
        return read(installed).map(|key| (key, "installed"));
    }
    if matches!(mode, InstallMode::Packaged | InstallMode::Managed) {
        return Err(format!("no release key in {}: reinstall with a release's install.sh", installed.display()));
    }
    PublicKey::parse(BUILT_IN_KEY).map(|key| (key, "built_in")).map_err(|_| "the built-in release key is not valid".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(pairs: &[(&str, &str)]) -> Result<Settings, String> {
        let pairs: Vec<(String, String)> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        settings_in(&move |name: &str| pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()))
    }

    #[test]
    fn defaults_look_at_the_public_releases_once_a_day() {
        let s = with(&[]).unwrap();
        assert!(s.check && s.key_file.is_none() && s.forced_mode.is_none() && s.layout.is_none());
        assert_eq!(s.index_url(), "https://github.com/matrixism-cmyk/NabiMan/releases/latest/download/release-index.json");
        assert_eq!(s.state_dir, PathBuf::from("/var/lib/nabiman-update"));
        for off in ["off", "false", "0", "No"] {
            assert!(!with(&[("NABIMAN_UPDATE_CHECK", off)]).unwrap().check, "{off}");
        }
        assert!(with(&[("NABIMAN_UPDATE_CHECK", "on")]).unwrap().check);
    }

    #[test]
    fn a_mirror_is_https_or_this_machine() {
        let url = |u: &str| with(&[("NABIMAN_UPDATE_BASE_URL", u)]).map(|s| s.index_url());
        assert_eq!(url("https://mirror.example/nabiman/").unwrap(), "https://mirror.example/nabiman/latest/download/release-index.json");
        assert_eq!(url("http://127.0.0.1:18097").unwrap(), "http://127.0.0.1:18097/latest/download/release-index.json");
        assert!(url("http://localhost:8000/r").is_ok() && url("http://[::1]:8000").is_ok());
        for bad in ["http://mirror.example", "http://127.0.0.1.evil.example", "http://10.0.0.5", "ftp://mirror.example", "file:///etc", "mirror.example",
            "https://user:pw@mirror.example", "https://mirror.example/?token=1", "https://mirror.example/#x", "https://"] {
            assert!(url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn repo_and_mode_are_checked() {
        assert_eq!(with(&[("NABIMAN_UPDATE_REPO", "acme/nabiman-fork")]).unwrap().releases, "https://github.com/acme/nabiman-fork/releases");
        for bad in ["acme", "acme/x/y", "../x", "acme/x?y", "acme/ x", "/x", ".acme/x"] {
            assert!(with(&[("NABIMAN_UPDATE_REPO", bad)]).is_err(), "{bad}");
        }
        assert_eq!(with(&[("NABIMAN_UPDATE_INSTALL_MODE", "packaged")]).unwrap().forced_mode, Some(InstallMode::Packaged));
        assert_eq!(with(&[("NABIMAN_UPDATE_INSTALL_MODE", "dev")]).unwrap().forced_mode, Some(InstallMode::Dev));
        assert_eq!(with(&[("NABIMAN_UPDATE_INSTALL_MODE", "managed")]).unwrap().forced_mode, Some(InstallMode::Managed));
        assert!(with(&[("NABIMAN_UPDATE_INSTALL_MODE", "docker")]).is_err());
    }

    #[test]
    fn update_conf_names_the_layout_and_where_the_state_is() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("nabiman-update-conf-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let conf = dir.join("update.conf");
        // A file that is named but cannot be read is an error, not a silent return to the systemd paths.
        assert!(with(&[("NABIMAN_UPDATE_CONF", conf.to_str().unwrap())]).unwrap_err().contains("cannot read"));
        std::fs::write(&conf, "LIB_DIR=/opt/nabiman/releases\nSTATE_DIR=/opt/nabiman/update-state\n").unwrap();
        std::fs::set_permissions(&conf, std::fs::Permissions::from_mode(0o644)).unwrap();
        let s = with(&[("NABIMAN_UPDATE_CONF", conf.to_str().unwrap())]).unwrap();
        assert_eq!(s.layout.as_ref().map(|l| l.lib.clone()), Some(PathBuf::from("/opt/nabiman/releases")));
        assert_eq!(s.state_dir, PathBuf::from("/opt/nabiman/update-state"));
        // update_state_dir, when set, still wins (tests).
        let s = with(&[("NABIMAN_UPDATE_CONF", conf.to_str().unwrap()), ("NABIMAN_UPDATE_STATE_DIR", "/elsewhere")]).unwrap();
        assert_eq!(s.state_dir, PathBuf::from("/elsewhere"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_installed_key_wins_and_a_packaged_install_needs_it() {
        let dir = std::env::temp_dir().join(format!("nabiman-update-key-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (installed, other) = (dir.join("release.pub"), dir.join("other.pub"));
        let signer = super::super::minisign::tests::Signer::new(3);
        let mut s = with(&[]).unwrap();
        // Nothing installed: the built-in key, but never for a packaged install.
        assert_eq!(trusted_key(&s, InstallMode::Dev, &installed).unwrap().1, "built_in");
        assert_eq!(trusted_key(&s, InstallMode::Source, &installed).unwrap().1, "built_in");
        assert!(trusted_key(&s, InstallMode::Packaged, &installed).unwrap_err().contains("install.sh"));
        assert!(trusted_key(&s, InstallMode::Managed, &installed).is_err());
        std::fs::write(&installed, signer.public_text()).unwrap();
        let (key, source) = trusted_key(&s, InstallMode::Packaged, &installed).unwrap();
        assert_eq!((key, source), (signer.public(), "installed"));
        assert_eq!(trusted_key(&s, InstallMode::Dev, &installed).unwrap().1, "installed");
        // An unreadable installed key is an error, not a fall back to another key.
        std::fs::write(&installed, "garbage").unwrap();
        assert!(trusted_key(&s, InstallMode::Dev, &installed).is_err());
        std::fs::write(&other, super::super::minisign::tests::Signer::new(4).public_text()).unwrap();
        s.key_file = Some(other);
        assert_eq!(trusted_key(&s, InstallMode::Packaged, &installed).unwrap().1, "override");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
