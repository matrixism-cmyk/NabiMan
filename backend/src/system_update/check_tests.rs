//! A check from fetched bytes to what is remembered, without a network.
use super::super::index::tests::{index_json, published};
use super::super::minisign::tests::Signer;
use super::*;

fn store() -> (Store, PathBuf) {
    let dir = std::env::temp_dir().join(format!("nabiman-update-check-{}", uuid::Uuid::new_v4()));
    (store_in(&dir), dir)
}
const INSTALLED: Version = Version(1, 0, 0);

#[test]
fn an_accepted_index_is_cached_and_verified_again_when_loaded() {
    let (store, dir) = store();
    let signer = Signer::new(1);
    let (bytes, signature) = published(&signer, &index_json("v1.0.1", "2026-12-02T09:00:00Z"));
    let checked = judge(Ok((bytes, signature.into_bytes())), &signer.public(), INSTALLED, None, &store);
    assert_eq!((checked.record.ok, checked.record.outcome.as_str()), (true, "available"));
    assert_eq!(checked.index.unwrap().version, "v1.0.1");
    assert_eq!(store.load_index(&signer.public(), INSTALLED).unwrap().version, "v1.0.1");
    // Another trusted key, a changed cache file, or a server that has moved past it: not loaded.
    assert!(store.load_index(&Signer::new(2).public(), INSTALLED).is_none());
    assert!(store.load_index(&signer.public(), Version(1, 0, 2)).is_none());
    let path = dir.join("update/index.json");
    std::fs::write(&path, String::from_utf8(std::fs::read(&path).unwrap()).unwrap().replace("v1.0.1", "v9.0.0")).unwrap();
    assert!(store.load_index(&signer.public(), INSTALLED).is_none());
    // Private files, like the rest of the data directory.
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(dir.join("update/index.json.minisig")).unwrap().permissions().mode() & 0o777, 0o600);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn the_same_version_is_current_and_refusals_keep_the_cache() {
    let (store, dir) = store();
    let signer = Signer::new(1);
    let (bytes, signature) = published(&signer, &index_json("v1.0.0", "2026-12-01T09:00:00Z"));
    let current = judge(Ok((bytes, signature.into_bytes())), &signer.public(), INSTALLED, None, &store);
    assert_eq!(current.record.outcome, "current");
    let accepted = current.index.unwrap();
    // A tampered index next: refused with why, and the accepted one stays cached.
    let (bytes, signature) = published(&signer, &index_json("v1.0.1", "2026-12-02T09:00:00Z"));
    let tampered = String::from_utf8(bytes).unwrap().replace("41000000", "41000001").into_bytes();
    let refused = judge(Ok((tampered, signature.into_bytes())), &signer.public(), INSTALLED, Some(&accepted), &store);
    assert_eq!((refused.record.ok, refused.record.outcome.as_str(), refused.index.is_none()), (false, "tampered", true));
    assert!(refused.record.message.contains("does not match its signature"));
    assert_eq!(store.load_index(&signer.public(), INSTALLED).unwrap().version, "v1.0.0");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn fetch_failures_have_their_own_outcomes() {
    let (store, dir) = store();
    let key = Signer::new(1).public();
    let outcome = |fetched| judge(fetched, &key, INSTALLED, None, &store).record.outcome;
    assert_eq!(outcome(Err(FetchError::NotFound)), "not_published");
    assert_eq!(outcome(Err(FetchError::Http(503))), "unreachable");
    assert_eq!(outcome(Err(FetchError::Network("dns".into()))), "unreachable");
    assert_eq!(outcome(Err(FetchError::TooLarge)), "unreachable");
    // No signature file at all, or one that is not text.
    assert_eq!(outcome(Ok((b"{}".to_vec(), Vec::new()))), "bad_signature");
    assert_eq!(outcome(Ok((b"{}".to_vec(), vec![0xff, 0xfe]))), "bad_signature");
    assert!(!dir.join("update/index.json").exists(), "nothing refused is cached");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_check_is_due_after_a_day() {
    let now = chrono::Utc::now();
    let at = |hours: i64| CheckRecord { checked_at: (now - chrono::Duration::hours(hours)).to_rfc3339(), ok: true, outcome: "current".into(), message: String::new() };
    assert!(CheckRecord::due(None, now));
    assert!(!CheckRecord::due(Some(&at(1)), now) && !CheckRecord::due(Some(&at(23)), now));
    assert!(CheckRecord::due(Some(&at(24)), now) && CheckRecord::due(Some(&at(100)), now));
    assert!(CheckRecord::due(Some(&at(-5)), now), "a time in the future is not trusted");
    let unreadable = CheckRecord { checked_at: "yesterday".into(), ..at(1) };
    assert!(CheckRecord::due(Some(&unreadable), now));
}

#[actix_web::test]
async fn a_loopback_mirror_serves_the_index_and_plain_http_elsewhere_is_refused() {
    // A tiny mirror on this machine: the index, its signature, and a 404 for the rest.
    let signer = Signer::new(1);
    let (bytes, signature) = published(&signer, &index_json("v1.0.1", "2026-12-02T09:00:00Z"));
    let (body, sig) = (bytes.clone(), signature.clone());
    let server = actix_test::start(move || {
        let (body, sig) = (body.clone(), sig.clone());
        actix_web::App::new()
            .route("/latest/download/release-index.json", actix_web::web::get().to(move |req: actix_web::HttpRequest| {
                // Nothing identifying: the product and version, no cookie, no authorization.
                let agent = req.headers().get("user-agent").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                let clean = agent == concat!("NabiMan/", env!("CARGO_PKG_VERSION")) && !req.headers().contains_key("cookie") && !req.headers().contains_key("authorization");
                let body = body.clone();
                async move { if clean { actix_web::HttpResponse::Ok().body(body) } else { actix_web::HttpResponse::BadRequest().finish() } }
            }))
            .route("/latest/download/release-index.json.minisig", actix_web::web::get().to(move || { let sig = sig.clone(); async move { sig } }))
            .route("/big/latest/download/release-index.json", actix_web::web::get().to(|| async { "x".repeat(index::MAX_INDEX + 1) }))
    });
    let base = format!("http://{}", server.addr());
    let fetched = fetch_pair(&format!("{base}/latest/download/release-index.json")).await.unwrap();
    assert_eq!((fetched.0, String::from_utf8(fetched.1).unwrap()), (bytes, signature));
    assert_eq!(fetch_pair(&format!("{base}/none/latest/download/release-index.json")).await, Err(FetchError::NotFound));
    assert_eq!(fetch_pair(&format!("{base}/big/latest/download/release-index.json")).await, Err(FetchError::TooLarge));
    assert!(matches!(fetch_pair("http://127.0.0.1:9/latest/download/release-index.json").await, Err(FetchError::Network(_))));
}
