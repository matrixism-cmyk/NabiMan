//! What an index must be to be believed: good, bad signature, tampered,
//! another file's signature, unknown schema, downgrade, replay.
use super::super::minisign::tests::Signer;
use super::*;

pub(crate) fn index_json(version: &str, released_at: &str) -> serde_json::Value {
    serde_json::json!({
        "schema": 1, "version": version, "channel": "stable", "released_at": released_at, "min_upgrade_from": "v1.0.0",
        "components": [{
            "id": "core", "version": version, "requires": {}, "restart": "service", "data_format": 1,
            "artifacts": {
                "x86_64": {"file": "nabiman-linux-x86_64.tar.gz", "sha256": "a".repeat(64), "size": 41_000_000},
                "aarch64": {"file": "nabiman-linux-aarch64.tar.gz", "sha256": "b".repeat(64), "size": 40_000_000},
            },
            "notes_ko": "### 수정\n- 오래된 배포판에서 실행됩니다.", "notes_en": "",
        }],
    })
}

/// (bytes, signature) as the release workflow publishes them.
pub(crate) fn published(signer: &Signer, value: &serde_json::Value) -> (Vec<u8>, String) {
    let bytes = serde_json::to_vec_pretty(value).unwrap();
    let version = value["version"].as_str().unwrap_or("v0.0.0").to_string();
    let signature = signer.sign(&bytes, &format!("nabiman version:{version} file:{FILE}"));
    (bytes, signature)
}

const INSTALLED: Version = Version(1, 0, 0);

fn try_accept(value: &serde_json::Value, accepted: Option<&ReleaseIndex>) -> Result<ReleaseIndex, Refusal> {
    let signer = Signer::new(1);
    let (bytes, signature) = published(&signer, value);
    accept(&bytes, &signature, &signer.public(), INSTALLED, accepted)
}

#[test]
fn versions_parse_strictly_and_order_numerically() {
    assert_eq!(Version::parse("v1.0.1"), Some(Version(1, 0, 1)));
    assert_eq!(Version::parse("1.0.1"), Some(Version(1, 0, 1)));
    assert!(Version::parse("v1.0.10").unwrap() > Version::parse("v1.0.9").unwrap());
    assert!(Version::parse("v1.10.0").unwrap() > Version::parse("v1.9.9").unwrap());
    for bad in ["", "v1", "1.0", "v1.0.1-rc1", "latest", "v1.0.1 ", "vv1.0.1", "v1.0.01"] {
        assert_eq!(Version::parse(bad), None, "{bad:?}");
    }
    assert_eq!(Version::installed().tag(), format!("v{}", env!("CARGO_PKG_VERSION")));
}

#[test]
fn a_signed_newer_index_is_accepted_and_reads_as_published() {
    let index = try_accept(&index_json("v1.0.1", "2026-12-02T09:00:00Z"), None).unwrap();
    assert_eq!((index.version(), index.min_upgrade_from()), (Version(1, 0, 1), Version(1, 0, 0)));
    let core = index.core();
    assert_eq!((core.data_format, core.restart.as_str(), core.artifacts.len()), (1, "service", 2));
    assert!(core.notes_ko.contains("오래된 배포판"));
    // The same version as installed is accepted too: "up to date".
    assert!(try_accept(&index_json("v1.0.0", "2026-12-01T09:00:00Z"), None).is_ok());
}

#[test]
fn a_bad_or_foreign_signature_is_refused_before_anything_is_read() {
    let (signer, other) = (Signer::new(1), Signer::new(2));
    let (bytes, signature) = published(&signer, &index_json("v1.0.1", "2026-12-02T09:00:00Z"));
    assert_eq!(accept(&bytes, &signature, &other.public(), INSTALLED, None).unwrap_err().code(), "bad_signature");
    assert_eq!(accept(&bytes, "not a signature", &signer.public(), INSTALLED, None).unwrap_err().code(), "bad_signature");
    assert_eq!(accept(&bytes, "", &signer.public(), INSTALLED, None).unwrap_err().code(), "bad_signature");
    // Not even JSON, yet the answer is about the signature: nothing was parsed.
    assert_eq!(accept(b"<html>", &signature, &signer.public(), INSTALLED, None).unwrap_err(), Refusal::Tampered);
}

#[test]
fn a_changed_index_is_tampered() {
    let signer = Signer::new(1);
    let (bytes, signature) = published(&signer, &index_json("v1.0.1", "2026-12-02T09:00:00Z"));
    let changed = String::from_utf8(bytes).unwrap().replace(&"a".repeat(64), &"c".repeat(64)).into_bytes();
    let refusal = accept(&changed, &signature, &signer.public(), INSTALLED, None).unwrap_err();
    assert_eq!((refusal.code(), refusal.message().contains("changed after it was signed")), ("tampered", true));
}

#[test]
fn a_signature_for_another_file_or_version_is_refused() {
    let signer = Signer::new(1);
    let bytes = serde_json::to_vec(&index_json("v1.0.1", "2026-12-02T09:00:00Z")).unwrap();
    // A real signature of these bytes, but published as the package, or under another tag.
    for comment in ["nabiman version:v1.0.1 file:nabiman-linux-x86_64.tar.gz", "nabiman version:v1.0.2 file:release-index.json", "release-index.json", ""] {
        let signature = signer.sign(&bytes, comment);
        assert_eq!(accept(&bytes, &signature, &signer.public(), INSTALLED, None).unwrap_err().code(), "wrong_file", "{comment:?}");
    }
}

#[test]
fn an_unknown_schema_is_refused_even_when_signed() {
    for schema in [serde_json::json!(2), serde_json::json!(0), serde_json::json!("1"), serde_json::Value::Null] {
        let mut value = index_json("v1.0.1", "2026-12-02T09:00:00Z");
        value["schema"] = schema.clone();
        assert_eq!(try_accept(&value, None).unwrap_err().code(), "unknown_schema", "{schema}");
    }
    let mut none = index_json("v1.0.1", "2026-12-02T09:00:00Z");
    none.as_object_mut().unwrap().remove("schema");
    assert_eq!(try_accept(&none, None).unwrap_err().code(), "unknown_schema");
}

#[test]
fn an_older_release_is_never_offered() {
    let signer = Signer::new(1);
    let (bytes, signature) = published(&signer, &index_json("v1.0.1", "2026-12-02T09:00:00Z"));
    let refusal = accept(&bytes, &signature, &signer.public(), Version(1, 1, 0), None).unwrap_err();
    assert_eq!(refusal, Refusal::Older { index: "v1.0.1".into(), installed: "v1.1.0".into() });
    assert_eq!(refusal.code(), "older_than_installed");
}

#[test]
fn an_index_older_than_the_last_accepted_one_is_a_replay() {
    let latest = try_accept(&index_json("v1.0.2", "2026-12-10T09:00:00Z"), None).unwrap();
    // An older version, and the same version from an earlier time.
    assert_eq!(try_accept(&index_json("v1.0.1", "2026-12-02T09:00:00Z"), Some(&latest)).unwrap_err().code(), "replay");
    assert_eq!(try_accept(&index_json("v1.0.2", "2026-12-09T09:00:00Z"), Some(&latest)).unwrap_err().code(), "replay");
    // The same index again, a re-issue and a newer release are fine.
    assert!(try_accept(&index_json("v1.0.2", "2026-12-10T09:00:00Z"), Some(&latest)).is_ok());
    assert!(try_accept(&index_json("v1.0.2", "2026-12-11T09:00:00Z"), Some(&latest)).is_ok());
    assert!(try_accept(&index_json("v1.0.3", "2026-12-05T09:00:00Z"), Some(&latest)).is_ok());
}

#[test]
fn signed_but_malformed_content_is_invalid() {
    let edits: [(&str, fn(&mut serde_json::Value)); 9] = [
        ("version", |v| v["version"] = "1.0.1".into()),
        ("channel", |v| v["channel"] = "beta".into()),
        ("released_at", |v| v["released_at"] = "yesterday".into()),
        ("min_upgrade_from", |v| v["min_upgrade_from"] = "v2.0.0".into()),
        ("no core", |v| v["components"][0]["id"] = "extra".into()),
        ("core version", |v| v["components"][0]["version"] = "v1.0.0".into()),
        ("artifact file", |v| v["components"][0]["artifacts"]["x86_64"]["file"] = "../../etc/passwd".into()),
        ("artifact hash", |v| v["components"][0]["artifacts"]["x86_64"]["sha256"] = "zz".into()),
        ("components", |v| v["components"] = serde_json::json!("core")),
    ];
    for (what, edit) in edits {
        let mut value = index_json("v1.0.1", "2026-12-02T09:00:00Z");
        edit(&mut value);
        // Signed under the version the comment check expects, so only the content is at fault.
        let signer = Signer::new(1);
        let bytes = serde_json::to_vec(&value).unwrap();
        let signature = signer.sign(&bytes, &format!("nabiman version:{} file:{FILE}", value["version"].as_str().unwrap()));
        assert_eq!(accept(&bytes, &signature, &signer.public(), INSTALLED, None).unwrap_err().code(), "invalid_index", "{what}");
    }
    let huge = vec![b' '; MAX_INDEX + 1];
    assert_eq!(accept(&huge, "", &Signer::new(1).public(), INSTALLED, None).unwrap_err().code(), "invalid_index");
}
