//! Verifies a minisign signature (https://jedisct1.github.io/minisign/): the
//! format the release workflow signs with, and the one `install.sh` and
//! `verify-release.py` check.
//!
//! A public key is `Ed` + 8 bytes of key id + the 32-byte Ed25519 key, in
//! base64. A signature file has four lines:
//!
//! ```text
//! untrusted comment: …
//! base64(algorithm[2] + key id[8] + signature[64])
//! trusted comment: …
//! base64(global signature[64])
//! ```
//!
//! `Ed` signs the file itself (legacy), `ED` its BLAKE2b-512 digest (what
//! minisign writes today). The global signature covers the signature and the
//! trusted comment, so the comment (`nabiman version:… file:…`) can be
//! believed once both check out. Nothing here reads a key or an algorithm
//! choice from the signed file's side beyond those two fixed forms.

use blake2::{Blake2b512, Digest};
use ed25519_dalek::{Signature, VerifyingKey};

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Error {
    /// The key or the signature file is not in minisign's format.
    Format(&'static str),
    /// Signed with another key than the one given.
    KeyId,
    /// The signature does not match the data, or the trusted comment was changed.
    Signature,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PublicKey {
    id: [u8; 8],
    key: VerifyingKey,
}

/// Standard base64 with padding; anything else is refused.
fn base64(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if bytes.is_empty() || bytes.len() % 4 != 0 {
        return None;
    }
    let pad = bytes.iter().rev().take_while(|b| **b == b'=').count();
    if pad > 2 {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        let mut word = 0u32;
        for (i, b) in chunk.iter().enumerate() {
            let value = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' if bytes.len() - pad <= (out.len() / 3) * 4 + i => 0,
                _ => return None,
            };
            word = (word << 6) | u32::from(value);
        }
        out.extend_from_slice(&word.to_be_bytes()[1..]);
    }
    out.truncate(out.len() - pad);
    Some(out)
}

impl PublicKey {
    /// A `.pub` file (comment line, then the key) or the key line alone.
    pub(crate) fn parse(text: &str) -> Result<Self, Error> {
        let line = text.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with("untrusted comment:"))
            .ok_or(Error::Format("no key line"))?;
        let raw = base64(line).filter(|raw| raw.len() == 42).ok_or(Error::Format("the key is not 42 bytes of base64"))?;
        if &raw[..2] != b"Ed" {
            return Err(Error::Format("not an Ed25519 minisign key"));
        }
        let key = VerifyingKey::from_bytes(raw[10..].try_into().expect("32 bytes")).map_err(|_| Error::Format("not a valid Ed25519 key"))?;
        Ok(Self { id: raw[2..10].try_into().expect("8 bytes"), key })
    }

    /// The key id as minisign prints it (`minisign public key 8C5B36F7B0758512`).
    pub(crate) fn id_hex(&self) -> String {
        self.id.iter().rev().map(|b| format!("{b:02X}")).collect()
    }
}

/// Checks `signature` (a `.minisig` file's text) over `data` with `key`.
/// Returns the trusted comment, which is then as authentic as the data.
pub(crate) fn verify(key: &PublicKey, data: &[u8], signature: &str) -> Result<String, Error> {
    let mut lines = signature.lines();
    let (Some(untrusted), Some(sig_line), Some(trusted), Some(global_line)) = (lines.next(), lines.next(), lines.next(), lines.next()) else {
        return Err(Error::Format("a signature file has four lines"));
    };
    if !untrusted.starts_with("untrusted comment:") || lines.any(|rest| !rest.trim().is_empty()) {
        return Err(Error::Format("not a minisign signature file"));
    }
    let comment = trusted.strip_prefix("trusted comment: ").ok_or(Error::Format("no trusted comment"))?;
    let sig = base64(sig_line.trim()).filter(|raw| raw.len() == 74).ok_or(Error::Format("the signature is not 74 bytes of base64"))?;
    let global = base64(global_line.trim()).filter(|raw| raw.len() == 64).ok_or(Error::Format("the global signature is not 64 bytes of base64"))?;
    let prehashed = match &sig[..2] {
        b"ED" => true,
        b"Ed" => false,
        _ => return Err(Error::Format("unknown signature algorithm")),
    };
    if sig[2..10] != key.id {
        return Err(Error::KeyId);
    }
    let signed = Signature::from_bytes(sig[10..].try_into().expect("64 bytes"));
    let checked = if prehashed {
        key.key.verify_strict(&Blake2b512::digest(data)[..], &signed)
    } else {
        key.key.verify_strict(data, &signed)
    };
    checked.map_err(|_| Error::Signature)?;
    let mut covered = sig[10..].to_vec();
    covered.extend_from_slice(comment.as_bytes());
    key.key.verify_strict(&covered, &Signature::from_bytes(global[..].try_into().expect("64 bytes"))).map_err(|_| Error::Signature)?;
    Ok(comment.to_string())
}

#[cfg(test)]
#[path = "minisign_tests.rs"]
pub(crate) mod tests;
