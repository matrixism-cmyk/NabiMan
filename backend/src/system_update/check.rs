//! Looking for a new release: fetch the index and its signature, accept it
//! (see `index::accept`) and remember the result in `data_dir/update/`:
//!
//! - `index.json` + `index.json.minisig`: the last accepted index, exactly as
//!   published. It is verified again every time it is loaded, so the cache
//!   is never more trusted than the publisher's signature.
//! - `check.json`: when the last check ran and how it ended.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::fetch::{self, FetchError};
use super::index::{self, ReleaseIndex, Version};
use super::minisign::PublicKey;

/// How the last check ended.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct CheckRecord {
    pub checked_at: String,
    /// The index was accepted (`current`, `available`).
    pub ok: bool,
    /// `current`, `available`, `not_published`, `unreachable`, `settings`,
    /// or why the index was refused (`bad_signature`, `tampered`,
    /// `wrong_file`, `unknown_schema`, `invalid_index`, `older_than_installed`, `replay`).
    pub outcome: String,
    pub message: String,
}

impl CheckRecord {
    pub(crate) fn now(ok: bool, outcome: &str, message: String) -> Self {
        Self { checked_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true), ok, outcome: outcome.into(), message }
    }
    /// Older than a day (or unreadable): time to look again.
    pub(crate) fn due(record: Option<&Self>, now: chrono::DateTime<chrono::Utc>) -> bool {
        record.and_then(|r| chrono::DateTime::parse_from_rfc3339(&r.checked_at).ok()).map_or(true, |at| now.signed_duration_since(at) >= chrono::Duration::hours(24) || now < at)
    }
}

pub(crate) struct Store {
    pub dir: PathBuf,
}

impl Store {
    fn write(&self, name: &str, bytes: &[u8]) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        crate::private_storage::write(&self.dir.join(name), bytes)
    }
    fn read(&self, name: &str, max: usize) -> Option<Vec<u8>> {
        let path = self.dir.join(name);
        std::fs::metadata(&path).ok().filter(|m| m.is_file() && m.len() <= max as u64)?;
        std::fs::read(path).ok()
    }
    /// The cached index, if it still verifies with `key` and is not older than `installed`.
    pub(crate) fn load_index(&self, key: &PublicKey, installed: Version) -> Option<ReleaseIndex> {
        let bytes = self.read("index.json", index::MAX_INDEX)?;
        let signature = String::from_utf8(self.read("index.json.minisig", index::MAX_SIGNATURE)?).ok()?;
        index::accept(&bytes, &signature, key, installed, None).ok()
    }
    fn save_index(&self, bytes: &[u8], signature: &str) -> std::io::Result<()> {
        // The signature first: a crash in between leaves a pair that does not verify, never a wrong one that does.
        self.write("index.json.minisig", signature.as_bytes())?;
        self.write("index.json", bytes)
    }
    pub(crate) fn load_check(&self) -> Option<CheckRecord> {
        serde_json::from_slice(&self.read("check.json", 16 * 1024)?).ok()
    }
    pub(crate) fn save_check(&self, record: &CheckRecord) {
        if let Err(error) = self.write("check.json", &serde_json::to_vec_pretty(record).unwrap_or_default()) {
            log_warn!("update", "cannot save the update check result", error = error.to_string());
        }
    }
}

/// What a check found: the record to show, and the index when one was accepted.
pub(crate) struct Checked {
    pub record: CheckRecord,
    pub index: Option<ReleaseIndex>,
}

/// Judges what was fetched. `accepted` is the index accepted before (replay check).
pub(crate) fn judge(fetched: Result<(Vec<u8>, Vec<u8>), FetchError>, key: &PublicKey, installed: Version, accepted: Option<&ReleaseIndex>, store: &Store) -> Checked {
    let failed = |outcome: &str, message: String| Checked { record: CheckRecord::now(false, outcome, message), index: None };
    let (bytes, signature) = match fetched {
        Ok(pair) => pair,
        Err(FetchError::NotFound) => return failed("not_published", "The latest release has no release index (it was published before the update screen existed)".into()),
        Err(error) => return failed("unreachable", error.message("the release index")),
    };
    let Ok(signature) = String::from_utf8(signature) else {
        return failed("bad_signature", "The release index signature is not a minisign signature; the index was not read".into());
    };
    match index::accept(&bytes, &signature, key, installed, accepted) {
        Ok(found) => {
            if let Err(error) = store.save_index(&bytes, &signature) {
                log_warn!("update", "cannot cache the release index", error = error.to_string());
            }
            let newer = found.version() > installed;
            let message = if newer { format!("{} is available", found.version) } else { format!("{} is the latest release", found.version) };
            Checked { record: CheckRecord::now(true, if newer { "available" } else { "current" }, message), index: Some(found) }
        }
        Err(refusal) => failed(refusal.code(), refusal.message()),
    }
}

/// Fetches the index and then, only if it is there, its signature.
pub(crate) async fn fetch_pair(url: &str) -> Result<(Vec<u8>, Vec<u8>), FetchError> {
    let client = fetch::client(url).map_err(FetchError::Network)?;
    let bytes = fetch::get(&client, url, index::MAX_INDEX).await?;
    match fetch::get(&client, &format!("{url}.minisig"), index::MAX_SIGNATURE).await {
        // An index without a signature is as good as a bad signature.
        Err(FetchError::NotFound) => Ok((bytes, Vec::new())),
        other => Ok((bytes, other?)),
    }
}

pub(crate) fn store_in(data_dir: &Path) -> Store {
    Store { dir: data_dir.join("update") }
}

#[cfg(test)]
#[path = "check_tests.rs"]
mod tests;
