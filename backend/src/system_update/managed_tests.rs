//! A layout without systemd (`update_conf`): what the page is told, what
//! stands in the way, and that pressing the button really starts the
//! layout's own updater, detached, with the fixed arguments.
use actix_web::{test, web, App};
use nabiman_server::privileged::client::Client;
use std::os::unix::fs::PermissionsExt;

use super::api_tests::{newer, Fixture};
use super::install_mode::{Detected, InstallMode};
use super::*;
use crate::models::NabimanUser;

/// The fixture's directory as `nabiman-managed-setup` would leave it; the
/// updater is a stand-in that records how it was called.
fn layout(fixture: &Fixture, version_dir: &str) -> PathBuf {
    let dir = &fixture.dir;
    std::fs::create_dir_all(dir.join(format!("lib/{version_dir}/packaging"))).unwrap();
    let updater = dir.join(format!("lib/{version_dir}/packaging/nabiman-update"));
    std::fs::write(&updater, "#!/bin/sh\necho \"$*\" > \"$(dirname \"$0\")/../../../called\"\n").unwrap();
    std::fs::set_permissions(&updater, std::fs::Permissions::from_mode(0o755)).unwrap();
    let _ = std::fs::remove_file(dir.join("lib/current"));
    std::os::unix::fs::symlink(version_dir, dir.join("lib/current")).unwrap();
    let conf = dir.join("update.conf");
    std::fs::write(&conf, format!("LIB_DIR={0}/lib\nSTATE_DIR={0}/state\nRESTART_CMD=true\n", dir.display())).unwrap();
    std::fs::set_permissions(&conf, std::fs::Permissions::from_mode(0o644)).unwrap();
    conf
}

fn managed(fixture: &Fixture, version_dir: &str, service_mode: bool) -> Updates {
    let pairs = [
        ("NABIMAN_UPDATE_CONF", fixture.dir.join("update.conf").display().to_string()),
        ("NABIMAN_UPDATE_BASE_URL", "http://127.0.0.1:9".to_string()),
    ];
    let settings = settings::settings_in(&|name: &str| pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| v.clone()));
    let detected = Detected { mode: InstallMode::Managed, reason: "managed", version_dir: Some(version_dir.into()) };
    let mut updates = Updates::new(settings, detected, service_mode, &fixture.dir.join("data"));
    updates.is_root = false;
    updates
}

fn codes(action: &view::Action) -> Vec<&'static str> {
    action.blockers.iter().map(|b| b.code).collect()
}

#[actix_web::test]
async fn a_managed_layout_can_be_updated_by_the_account_that_owns_it() {
    let fixture = Fixture::new();
    let tag = Version::installed().tag();
    layout(&fixture, &tag);
    // The key is the layout's (CONFIG_DIR/release.pub: the fixture's), the state directory the conf's.
    let updates = managed(&fixture, &tag, false);
    fixture.publish(&updates, &newer());
    let status = serde_json::to_value(updates.status()).unwrap();
    assert_eq!((status["install"]["mode"].as_str(), status["install"]["reason"].as_str(), status["install"]["key"]["source"].as_str()), (Some("managed"), Some("managed"), Some("installed")));
    assert_eq!(status["install"]["layout"], serde_json::json!({ "lib_dir": fixture.dir.join("lib"), "state_dir": fixture.dir.join("state"), "conf": fixture.dir.join("update.conf") }));
    assert_eq!((status["current"]["dev_build"].as_bool(), status["current"]["directory"].as_str()), (Some(false), Some(tag.as_str())));
    // Not root, no helper, no systemd: available all the same.
    assert_eq!((status["apply"]["available"].as_bool(), status["components"][0]["status"].as_str()), (Some(true), Some("update_available")), "{}", status["apply"]);
    assert_eq!(status["installed_versions"], serde_json::json!([{ "version": tag, "current": true, "previous": false }]));
    assert_eq!(codes(&updates.status().rollback), ["no_previous"]);

    // Service mode has no helper for this layout.
    let service = managed(&fixture, &tag, true);
    fixture.publish(&service, &newer());
    assert_eq!((codes(&service.status().apply), codes(&service.status().rollback)), (vec!["managed_service_mode"], vec!["managed_service_mode", "no_previous"]));

    // The configured updater is missing, or another account could change it: no_updater, naming the file.
    let updater = fixture.dir.join(format!("lib/{tag}/packaging/nabiman-update"));
    std::fs::set_permissions(&updater, std::fs::Permissions::from_mode(0o777)).unwrap();
    let open = managed(&fixture, &tag, false);
    fixture.publish(&open, &newer());
    assert_eq!(codes(&open.status().apply), ["no_updater"]);
    std::fs::remove_file(&updater).unwrap();
    let missing = managed(&fixture, &tag, false);
    fixture.publish(&missing, &newer());
    let status = missing.status();
    assert_eq!((codes(&status.apply), codes(&status.rollback)), (vec!["no_updater"], vec!["no_updater", "no_previous"]));
    assert!(status.apply.blockers[0].detail.contains("lib/current/packaging/nabiman-update"), "{}", status.apply.blockers[0].detail);
}

#[actix_web::test]
async fn a_development_build_is_named_and_offered_only_a_newer_release() {
    let fixture = Fixture::new();
    let tag = Version::installed().tag();
    layout(&fixture, "dev-230dc32");
    std::fs::create_dir_all(fixture.dir.join(format!("lib/{tag}"))).unwrap();
    std::os::unix::fs::symlink(&tag, fixture.dir.join("lib/previous")).unwrap();
    let dev = || {
        let mut updates = managed(&fixture, "dev-230dc32", false);
        updates.dev_build = Some("directory");
        updates
    };
    // The newest release is the version this build reports: nothing newer, so no badge and no button.
    let updates = dev();
    fixture.publish(&updates, &tag);
    let status = serde_json::to_value(updates.status()).unwrap();
    assert_eq!((status["current"]["dev_build"].as_bool(), status["current"]["dev_build_reason"].as_str(), status["current"]["directory"].as_str()), (Some(true), Some("directory"), Some("dev-230dc32")));
    assert_eq!((status["latest"]["newer"].as_bool(), status["components"][0]["status"].as_str(), status["apply"]["blockers"][0]["code"].as_str()), (Some(false), Some("current"), Some("up_to_date")));
    // The release it was put over is still the way back.
    assert_eq!((status["rollback"]["available"].as_bool(), status["rollback"]["to"].as_str()), (Some(true), Some(tag.as_str())));
    // A newer release: offered like to any install.
    let updates = dev();
    fixture.publish(&updates, &newer());
    let status = serde_json::to_value(updates.status()).unwrap();
    assert_eq!((status["current"]["dev_build"].as_bool(), status["latest"]["newer"].as_bool(), status["apply"]["available"].as_bool()), (Some(true), Some(true), Some(true)));
}

#[actix_web::test]
async fn the_button_starts_the_layout_s_updater_detached_with_the_verified_version() {
    use std::sync::{Arc, Mutex};
    let fixture = Fixture::new();
    let tag = Version::installed().tag();
    let conf = layout(&fixture, &tag);
    let updates = managed(&fixture, &tag, false);
    fixture.publish(&updates, &newer());

    let secret: crate::auth::JwtSecret = Arc::new("test-secret".into());
    let sessions = crate::jwt_sessions::new_session_store();
    let user: NabimanUser = serde_json::from_value(serde_json::json!({ "id": "admin-id", "username": "admin", "password_hash": "hash", "role": "admin", "created_at": "now", "status": "active" })).unwrap();
    crate::jwt_sessions::register_session(&sessions, "admin-session", "admin", &user.id, "127.0.0.1");
    let now = chrono::Utc::now().timestamp() as usize;
    let claims = crate::auth::Claims { sub: "admin".into(), role: "admin".into(), sid: "admin-session".into(), iat: now, exp: now + 300 };
    let token = jsonwebtoken::encode(&jsonwebtoken::Header::default(), &claims, &jsonwebtoken::EncodingKey::from_secret(secret.as_bytes())).unwrap();
    let app = test::init_service(App::new()
        .wrap(crate::AuthCheck::new(secret, sessions, Arc::new(Mutex::new(vec![user]))))
        .app_data(web::Data::new(updates))
        .app_data(web::Data::new(Client::new(fixture.dir.join("helper.sock"), 0)))
        .configure(api::routes)).await;
    let post = |path: &str, json: serde_json::Value| test::TestRequest::post().uri(path).insert_header(("Authorization", format!("Bearer {token}"))).set_json(json).to_request();

    // Anything but the verified version is refused before a process exists.
    let refused = test::call_service(&app, post("/api/system/update/apply", serde_json::json!({ "component": "core", "version": "v99.0.0" }))).await;
    assert_eq!(refused.status(), 409);
    assert!(!fixture.dir.join("called").exists());

    let accepted = test::call_service(&app, post("/api/system/update/apply", serde_json::json!({ "component": "core", "version": newer() }))).await;
    assert_eq!(accepted.status(), 202);
    let called = fixture.dir.join("called");
    for _ in 0..200 {
        if called.exists() { break; }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert_eq!(std::fs::read_to_string(&called).unwrap(), format!("--conf {} --version {}\n", conf.display(), newer()));
    assert!(fixture.dir.join("state/update.log").exists(), "its output goes to the state directory");
    let requests = progress::read_requests(&fixture.dir.join("data/update"));
    assert_eq!((requests.len(), requests[0].action.as_str(), requests[0].actor.as_str(), requests[0].to.clone()), (1, "update", "admin", Some(newer())));
}
