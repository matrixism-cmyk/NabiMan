//! The release index (`release-index.json`): what a release contains, read
//! only after its minisign signature has been checked with the trusted key.
//!
//! `accept` is the whole decision: signature first, then that the signature
//! was made for this file and this version (the trusted comment), then the
//! schema, then the content, and last that the index is not older than what
//! runs here or than the index accepted before (a replayed old index).

use std::cmp::Ordering;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::minisign::{self, PublicKey};

pub(crate) const FILE: &str = "release-index.json";
pub(crate) const SCHEMA: u64 = 1;
/// The index and its signature are small; more than this is not read.
pub(crate) const MAX_INDEX: usize = 256 * 1024;
pub(crate) const MAX_SIGNATURE: usize = 4 * 1024;

/// A release version, `vMAJOR.MINOR.PATCH` (the tag) or without the `v`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Version(pub u32, pub u32, pub u32);

impl Version {
    pub(crate) fn parse(text: &str) -> Option<Self> {
        let tag = if text.starts_with('v') { text.to_string() } else { format!("v{text}") };
        if !nabiman_server::privileged::system_ops::valid_release_version(&tag) {
            return None;
        }
        let mut parts = tag[1..].split('.').map(|p| p.parse().ok());
        Some(Self(parts.next()??, parts.next()??, parts.next()??))
    }
    /// The running server's version (`CARGO_PKG_VERSION`).
    pub(crate) fn installed() -> Self {
        Self::parse(env!("CARGO_PKG_VERSION")).expect("the package version is MAJOR.MINOR.PATCH")
    }
    pub(crate) fn tag(self) -> String {
        format!("v{}.{}.{}", self.0, self.1, self.2)
    }
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct Artifact {
    pub file: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct Component {
    pub id: String,
    pub version: String,
    #[serde(default)]
    pub requires: BTreeMap<String, String>,
    #[serde(default)]
    pub artifacts: BTreeMap<String, Artifact>,
    #[serde(default)]
    pub restart: String,
    pub data_format: u32,
    #[serde(default)]
    pub notes_ko: String,
    #[serde(default)]
    pub notes_en: String,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub(crate) struct ReleaseIndex {
    pub schema: u64,
    pub version: String,
    pub channel: String,
    pub released_at: String,
    pub min_upgrade_from: String,
    pub components: Vec<Component>,
}

impl ReleaseIndex {
    pub(crate) fn version(&self) -> Version {
        Version::parse(&self.version).expect("checked by accept")
    }
    pub(crate) fn min_upgrade_from(&self) -> Version {
        Version::parse(&self.min_upgrade_from).expect("checked by accept")
    }
    pub(crate) fn core(&self) -> &Component {
        self.components.iter().find(|c| c.id == "core").expect("checked by accept")
    }
    fn released(&self) -> chrono::DateTime<chrono::FixedOffset> {
        chrono::DateTime::parse_from_rfc3339(&self.released_at).expect("checked by accept")
    }
}

/// Why an index was not accepted. `code` is what the API and the page show.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Refusal {
    /// The signature file is not one, or was made with another key.
    Signature(String),
    /// Signed by the right key, but not this content (changed after signing).
    Tampered,
    /// A valid signature for another file or another version.
    WrongFile(String),
    UnknownSchema(String),
    Invalid(String),
    /// Older than the version that is running: never offered.
    Older { index: String, installed: String },
    /// Older than an index this server already accepted.
    Replay { index: String, accepted: String },
}

impl Refusal {
    pub(crate) fn code(&self) -> &'static str {
        match self {
            Self::Signature(_) => "bad_signature",
            Self::Tampered => "tampered",
            Self::WrongFile(_) => "wrong_file",
            Self::UnknownSchema(_) => "unknown_schema",
            Self::Invalid(_) => "invalid_index",
            Self::Older { .. } => "older_than_installed",
            Self::Replay { .. } => "replay",
        }
    }
    pub(crate) fn message(&self) -> String {
        match self {
            Self::Signature(why) => format!("The release index is not signed by the trusted release key ({why}); it was not read"),
            Self::Tampered => "The release index does not match its signature (changed after it was signed); it was not read".into(),
            Self::WrongFile(found) => format!("The signature is for something else ({found}), not for this release index"),
            Self::UnknownSchema(found) => format!("The release index has format {found}; this NabiMan reads format {SCHEMA}. A newer NabiMan is needed to read it"),
            Self::Invalid(why) => format!("The release index is signed but not valid: {why}"),
            Self::Older { index, installed } => format!("The published release {index} is older than the installed {installed}; older versions are never offered"),
            Self::Replay { index, accepted } => format!("The release index ({index}) is older than the one accepted before ({accepted}); ignored as a replay"),
        }
    }
}

fn hex64(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn content(index: &ReleaseIndex) -> Result<(), String> {
    let version = Version::parse(&index.version).filter(|_| index.version.starts_with('v')).ok_or("version is not vMAJOR.MINOR.PATCH")?;
    let lowest = Version::parse(&index.min_upgrade_from).ok_or("min_upgrade_from is not a version")?;
    if lowest > version {
        return Err("min_upgrade_from is newer than the release".into());
    }
    if index.channel != "stable" {
        return Err(format!("unknown channel {:?}", index.channel));
    }
    chrono::DateTime::parse_from_rfc3339(&index.released_at).map_err(|_| "released_at is not a time")?;
    let mut ids = std::collections::BTreeSet::new();
    for component in &index.components {
        let plain = !component.id.is_empty() && component.id.len() <= 64 && component.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if !plain || !ids.insert(&component.id) {
            return Err("a component id is missing, repeated or not a plain name".into());
        }
        if Version::parse(&component.version).is_none() || component.data_format == 0 {
            return Err(format!("component {} has no valid version or data_format", component.id));
        }
        for (arch, artifact) in &component.artifacts {
            let named = artifact.file == format!("nabiman-linux-{arch}.tar.gz") && matches!(arch.as_str(), "x86_64" | "aarch64");
            if !named || !hex64(&artifact.sha256) || artifact.size == 0 {
                return Err(format!("component {} has an invalid {arch} artifact", component.id));
            }
        }
    }
    let core = index.components.iter().find(|c| c.id == "core").ok_or("no core component")?;
    if core.version != index.version || core.artifacts.is_empty() {
        return Err("the core component is not this release, or has no package".into());
    }
    Ok(())
}

/// `nabiman version:<tag> file:<name>` → (tag, name).
fn comment_parts(comment: &str) -> Option<(&str, &str)> {
    let rest = comment.strip_prefix("nabiman version:")?;
    let (version, file) = rest.split_once(" file:")?;
    Some((version, file))
}

/// The index in `bytes`, if `signature` (its `.minisig`) says the holder of
/// `key` published exactly these bytes as the release index of the version
/// they name, and it is not older than `installed` or than `accepted`.
pub(crate) fn accept(bytes: &[u8], signature: &str, key: &PublicKey, installed: Version, accepted: Option<&ReleaseIndex>) -> Result<ReleaseIndex, Refusal> {
    if bytes.len() > MAX_INDEX || signature.len() > MAX_SIGNATURE {
        return Err(Refusal::Invalid("larger than a release index can be".into()));
    }
    let comment = minisign::verify(key, bytes, signature).map_err(|error| match error {
        minisign::Error::Signature => Refusal::Tampered,
        minisign::Error::KeyId => Refusal::Signature("signed with another key".into()),
        minisign::Error::Format(why) => Refusal::Signature(why.into()),
    })?;
    // From here on the bytes and the comment are the publisher's.
    let (signed_version, signed_file) = comment_parts(&comment).ok_or_else(|| Refusal::WrongFile(comment.clone()))?;
    if signed_file != FILE {
        return Err(Refusal::WrongFile(format!("file {signed_file}")));
    }
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| Refusal::Invalid("not JSON".into()))?;
    match value.get("schema").and_then(serde_json::Value::as_u64) {
        Some(SCHEMA) => {}
        _ => return Err(Refusal::UnknownSchema(value.get("schema").map_or_else(|| "none".into(), ToString::to_string))),
    }
    let index: ReleaseIndex = serde_json::from_value(value).map_err(|e| Refusal::Invalid(e.to_string()))?;
    content(&index).map_err(Refusal::Invalid)?;
    if signed_version != index.version {
        return Err(Refusal::WrongFile(format!("version {signed_version}, while the index says {}", index.version)));
    }
    if index.version() < installed {
        return Err(Refusal::Older { index: index.version.clone(), installed: installed.tag() });
    }
    if let Some(before) = accepted {
        let order = index.version().cmp(&before.version()).then_with(|| index.released().cmp(&before.released()));
        if order == Ordering::Less {
            return Err(Refusal::Replay { index: format!("{} of {}", index.version, index.released_at), accepted: format!("{} of {}", before.version, before.released_at) });
        }
    }
    Ok(index)
}

#[cfg(test)]
#[path = "index_tests.rs"]
pub(crate) mod tests;
