//! The verifier against files signed by the real `minisign` 0.12 with a
//! throwaway key (testdata/, made with `minisign -G -W`, `-S` and `-S -l`),
//! and against signatures made here, which the index tests use as well.
use super::*;

pub(crate) const PUB: &str = include_str!("testdata/minisign-test.pub");
const DATA: &[u8] = include_bytes!("testdata/vector.json");
const PREHASHED: &str = include_str!("testdata/vector.json.minisig");
const LEGACY: &str = include_str!("testdata/vector-legacy.json.minisig");
const COMMENT: &str = "nabiman version:v9.9.9 file:vector.json";

pub(crate) fn encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let word = chunk.iter().enumerate().fold(0u32, |w, (i, b)| w | u32::from(*b) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= chunk.len() { ALPHABET[(word >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

/// A throwaway signer for tests: `seed` picks the key.
pub(crate) struct Signer {
    key: ed25519_dalek::SigningKey,
    id: [u8; 8],
}
impl Signer {
    pub(crate) fn new(seed: u8) -> Self {
        Self { key: ed25519_dalek::SigningKey::from_bytes(&[seed; 32]), id: [seed; 8] }
    }
    pub(crate) fn public_text(&self) -> String {
        let raw = [&b"Ed"[..], &self.id, self.key.verifying_key().as_bytes()].concat();
        format!("untrusted comment: test key\n{}\n", encode(&raw))
    }
    pub(crate) fn public(&self) -> PublicKey {
        PublicKey::parse(&self.public_text()).unwrap()
    }
    /// A `.minisig` as `minisign -S -t <comment>` writes it (prehashed).
    pub(crate) fn sign(&self, data: &[u8], comment: &str) -> String {
        use ed25519_dalek::Signer as _;
        let sig = self.key.sign(&Blake2b512::digest(data)[..]).to_bytes();
        let global = self.key.sign(&[&sig[..], comment.as_bytes()].concat()).to_bytes();
        format!("untrusted comment: test\n{}\ntrusted comment: {comment}\n{}\n", encode(&[&b"ED"[..], &self.id, &sig].concat()), encode(&global))
    }
}

#[test]
fn real_minisign_signatures_verify_in_both_forms() {
    let key = PublicKey::parse(PUB).unwrap();
    assert_eq!(key.id_hex(), "8C5B36F7B0758512", "as minisign prints it in the key's comment");
    assert_eq!(verify(&key, DATA, PREHASHED).as_deref(), Ok(COMMENT));
    assert_eq!(verify(&key, DATA, LEGACY).as_deref(), Ok(COMMENT));
    // The two files really are the two algorithms.
    assert!(PREHASHED.lines().nth(1).unwrap().starts_with("RUQ") && LEGACY.lines().nth(1).unwrap().starts_with("RWQ"));
    // The key line alone is a key too.
    assert_eq!(PublicKey::parse(PUB.lines().nth(1).unwrap()).unwrap(), key);
}

#[test]
fn changed_data_or_a_changed_trusted_comment_is_refused() {
    let key = PublicKey::parse(PUB).unwrap();
    let mut data = DATA.to_vec();
    data[10] ^= 1;
    assert_eq!(verify(&key, &data, PREHASHED), Err(Error::Signature));
    assert_eq!(verify(&key, &data, LEGACY), Err(Error::Signature));
    assert_eq!(verify(&key, b"", PREHASHED), Err(Error::Signature));
    // The comment is covered by the global signature.
    let renamed = PREHASHED.replace("file:vector.json", "file:release-index.json");
    assert_eq!(verify(&key, DATA, &renamed), Err(Error::Signature));
    let newer = LEGACY.replace("v9.9.9", "v9.9.8");
    assert_eq!(verify(&key, DATA, &newer), Err(Error::Signature));
    // A legacy signature presented as a prehashed one (and the reverse) does not pass.
    let relabel = |file: &str, from: &str, to: &str| {
        let mut lines: Vec<String> = file.lines().map(String::from).collect();
        lines[1] = lines[1].replacen(from, to, 1);
        lines.join("\n")
    };
    assert_eq!(verify(&key, DATA, &relabel(LEGACY, "RWQ", "RUQ")), Err(Error::Signature));
    assert_eq!(verify(&key, DATA, &relabel(PREHASHED, "RUQ", "RWQ")), Err(Error::Signature));
}

#[test]
fn another_key_is_refused_by_id_and_by_signature() {
    let other = Signer::new(7);
    assert_eq!(verify(&other.public(), DATA, PREHASHED), Err(Error::KeyId));
    // The right id on the wrong key: the signature decides.
    let real = PublicKey::parse(PUB).unwrap();
    let forged = PublicKey { id: real.id, key: other.public().key };
    assert_eq!(verify(&forged, DATA, PREHASHED), Err(Error::Signature));
    let signed = other.sign(DATA, COMMENT);
    assert_eq!(verify(&other.public(), DATA, &signed).as_deref(), Ok(COMMENT));
    assert_eq!(verify(&real, DATA, &signed), Err(Error::KeyId));
}

#[test]
fn malformed_keys_and_signature_files_are_format_errors() {
    for key in ["", "untrusted comment: only\n", "not base64!", "RWQ=", &encode(&[0u8; 42]), &encode(&[b'E'; 41])] {
        assert!(matches!(PublicKey::parse(key), Err(Error::Format(_))), "{key:?}");
    }
    let key = PublicKey::parse(PUB).unwrap();
    let lines: Vec<&str> = PREHASHED.lines().collect();
    let cases = [
        String::new(),
        lines[..3].join("\n"),
        format!("{}\nextra line\n", PREHASHED.trim_end()),
        PREHASHED.replacen("untrusted comment:", "comment:", 1),
        PREHASHED.replacen("trusted comment: ", "trusted: ", 1),
        [lines[0], "AAAA", lines[2], lines[3]].join("\n"),
        [lines[0], lines[1], lines[2], "AAAA"].join("\n"),
        [lines[0], &lines[1].replacen("RUQ", "RkY", 1), lines[2], lines[3]].join("\n"),
        [lines[0], &format!("{}!", &lines[1][..lines[1].len() - 1]), lines[2], lines[3]].join("\n"),
    ];
    for case in cases {
        assert!(matches!(verify(&key, DATA, &case), Err(Error::Format(_))), "{case:?}");
    }
}

#[test]
fn base64_is_strict() {
    assert_eq!(base64("TmFiaU1hbg==").as_deref(), Some(&b"NabiMan"[..]));
    assert_eq!(base64(&encode(b"ab")).as_deref(), Some(&b"ab"[..]));
    for bad in ["", "TmFiaU1hbg", "TmFi=U1hbg==", "TmFiaU1hbg=", "====", "Tm Fi", "TmFiaU1hbg==\n", "A==="] {
        assert!(base64(bad).is_none(), "{bad:?}");
    }
}

#[test]
fn the_repository_key_is_a_minisign_key() {
    let key = PublicKey::parse(include_str!("../../../docs/release/nabiman-release.pub")).unwrap();
    assert_eq!(key.id_hex().len(), 16);
}
