//! The routes: who may call them, what each kind of install is told, and
//! that nothing a client sends can choose what is installed.
use actix_web::{test, web, App};
use nabiman_server::privileged::client::Client;

use super::index::tests::{index_json, published};
use super::install_mode::{Detected, InstallMode};
use super::minisign::tests::Signer;
use super::*;
use crate::models::{NabimanUser, UserRole};

const ROUTES: [(&str, &str); 5] = [
    ("GET", "/api/system/update"), ("POST", "/api/system/update/check"), ("POST", "/api/system/update/apply"),
    ("POST", "/api/system/update/rollback"), ("GET", "/api/system/update/history"),
];

pub(super) struct Fixture {
    pub(super) dir: PathBuf,
    pub(super) signer: Signer,
}
impl Fixture {
    pub(super) fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("nabiman-update-api-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("state")).unwrap();
        let signer = Signer::new(5);
        std::fs::write(dir.join("release.pub"), signer.public_text()).unwrap();
        Self { dir, signer }
    }
    fn updates(&self, mode: InstallMode, service_mode: bool) -> Updates {
        // A mirror nothing listens on: a check in a test never leaves this machine.
        let pairs = [
            ("NABIMAN_UPDATE_PUBLIC_KEY_FILE", self.dir.join("release.pub").display().to_string()),
            ("NABIMAN_UPDATE_STATE_DIR", self.dir.join("state").display().to_string()),
            ("NABIMAN_UPDATE_BASE_URL", "http://127.0.0.1:9".to_string()),
        ];
        let settings = settings::settings_in(&|name: &str| pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| v.clone()));
        let mut updates = Updates::new(settings, Detected { mode, reason: "forced", version_dir: None }, service_mode, &self.dir.join("data"));
        // As the tests run: not root, nothing to start. Tests say otherwise where it matters.
        (updates.is_root, updates.updater_present) = (false, false);
        updates.lib = self.dir.join("lib");
        updates.helper_socket = self.dir.join("helper.sock");
        updates
    }
    /// As a check would leave it: a verified index for `version` in the cache.
    pub(super) fn publish(&self, updates: &Updates, version: &str) {
        let (bytes, signature) = published(&self.signer, &index_json(version, "2026-12-02T09:00:00Z"));
        let checked = check::judge(Ok((bytes, signature.into_bytes())), &self.signer.public(), updates.installed, None, &updates.store);
        *updates.latest.lock_safe() = checked.index;
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub(super) fn newer() -> String {
    let now = Version::installed();
    Version(now.0, now.1, now.2 + 1).tag()
}

macro_rules! app {
    ($updates:expr, $dir:expr) => {
        test::init_service(App::new()
            .app_data(web::Data::new($updates))
            .app_data(web::Data::new(Client::new($dir.join("helper.sock"), 0)))
            .configure(api::routes)).await
    };
}

async fn body(response: actix_web::dev::ServiceResponse) -> serde_json::Value {
    test::read_body_json(response).await
}

#[actix_web::test]
async fn only_super_administrators_reach_the_update_routes() {
    for (method, path) in ROUTES {
        assert!(crate::rbac::check_permission(&UserRole::Admin, method, path), "{method} {path}");
        for role in [UserRole::Operator, UserRole::Viewer, UserRole::Remote] {
            assert!(!crate::rbac::check_permission(&role, method, path), "{role:?} {method} {path}");
        }
        assert!(!crate::route_access::member_reachable(method, path), "member {method} {path}");
        assert_eq!(crate::route_access::lookup(path).map(|r| r.class), Some(crate::route_access::Class::Admin));
        // An account limited to its scopes (whatever it manages there) is not a super administrator.
        let scoped: NabimanUser = serde_json::from_value(serde_json::json!({
            "id": "scoped", "username": "scoped", "password_hash": "", "role": "operator", "created_at": "now", "status": "active", "scope_restricted": true
        })).unwrap();
        assert!(scoped.restricted() && !scoped.super_admin());
        assert!(!crate::scope_access::permission(&scoped, method, path), "scoped {method} {path}");
    }
}

#[actix_web::test]
async fn a_viewer_and_an_operator_get_403_and_an_administrator_gets_through() {
    use std::sync::{Arc, Mutex};
    let secret: crate::auth::JwtSecret = Arc::new("test-secret".into());
    let sessions = crate::jwt_sessions::new_session_store();
    let mut users = Vec::new();
    let mut tokens = Vec::new();
    for role in ["viewer", "operator", "admin"] {
        let user: NabimanUser = serde_json::from_value(serde_json::json!({
            "id": format!("{role}-id"), "username": role, "password_hash": "hash", "role": role, "created_at": "now", "status": "active"
        })).unwrap();
        crate::jwt_sessions::register_session(&sessions, &format!("{role}-session"), role, &user.id, "127.0.0.1");
        users.push(user);
        let now = chrono::Utc::now().timestamp() as usize;
        let claims = crate::auth::Claims { sub: role.into(), role: role.into(), sid: format!("{role}-session"), iat: now, exp: now + 300 };
        tokens.push(jsonwebtoken::encode(&jsonwebtoken::Header::default(), &claims, &jsonwebtoken::EncodingKey::from_secret(secret.as_bytes())).unwrap());
    }
    let fixture = Fixture::new();
    let app = test::init_service(App::new()
        .wrap(crate::AuthCheck::new(secret, sessions, Arc::new(Mutex::new(users))))
        .app_data(web::Data::new(fixture.updates(InstallMode::Dev, false)))
        .app_data(web::Data::new(Client::new(fixture.dir.join("helper.sock"), 0)))
        .configure(api::routes)).await;
    for (method, path) in ROUTES {
        let call = |token: &str| {
            let request = if method == "GET" { test::TestRequest::get() } else { test::TestRequest::post() };
            request.uri(path).insert_header(("Authorization", format!("Bearer {token}"))).set_json(serde_json::json!({})).to_request()
        };
        assert_eq!(test::call_service(&app, call(&tokens[0])).await.status(), 403, "viewer {method} {path}");
        assert_eq!(test::call_service(&app, call(&tokens[1])).await.status(), 403, "operator {method} {path}");
        assert_ne!(test::call_service(&app, call(&tokens[2])).await.status(), 403, "admin {method} {path}");
    }
    let anonymous = test::call_service(&app, test::TestRequest::get().uri("/api/system/update").to_request()).await;
    assert_eq!(anonymous.status(), 401);
}

#[actix_web::test]
async fn each_kind_of_install_is_told_what_it_can_do() {
    let fixture = Fixture::new();
    for (mode, service, name, code) in [
        (InstallMode::Dev, false, "dev", "dev_install"),
        (InstallMode::Source, false, "source", "source_install"),
        (InstallMode::Packaged, false, "packaged", "no_helper"),
        (InstallMode::Packaged, true, "packaged", "helper_unreachable"),
    ] {
        let updates = fixture.updates(mode, service);
        fixture.publish(&updates, &newer());
        let app = app!(updates, fixture.dir);
        let response = test::call_service(&app, test::TestRequest::get().uri("/api/system/update").to_request()).await;
        assert_eq!(response.headers().get("cache-control").unwrap(), "no-store");
        let data = body(response).await["data"].clone();
        assert_eq!(data["install"]["mode"], name);
        assert_eq!(data["current"]["version"], Version::installed().tag());
        assert_eq!(data["latest"]["version"], newer());
        assert_eq!(data["components"][0]["status"], "update_available");
        assert_eq!((data["apply"]["available"].as_bool(), data["rollback"]["available"].as_bool()), (Some(false), Some(false)));
        assert_eq!(data["apply"]["blockers"][0]["code"], code, "{name} service={service}");
        assert_eq!(data["install"]["key"]["source"], "override");
        // Applying is refused with the same reason, whatever the request says.
        let apply = test::TestRequest::post().uri("/api/system/update/apply").set_json(serde_json::json!({ "component": "core", "version": newer() })).to_request();
        let refused = test::call_service(&app, apply).await;
        assert_eq!(refused.status(), 409);
        assert_eq!(body(refused).await["data"]["blockers"][0]["code"], code);
        let rollback = test::call_service(&app, test::TestRequest::post().uri("/api/system/update/rollback").to_request()).await;
        assert_eq!(rollback.status(), 409);
    }
}

#[actix_web::test]
async fn root_mode_starts_the_updater_itself_and_says_when_it_cannot() {
    let fixture = Fixture::new();
    let state = |is_root: bool, updater_present: bool| {
        let mut updates = fixture.updates(InstallMode::Packaged, false);
        (updates.is_root, updates.updater_present) = (is_root, updater_present);
        fixture.publish(&updates, &newer());
        let status = updates.status();
        (status.apply.available, status.apply.blockers.iter().map(|b| b.code).collect::<Vec<_>>(), status.rollback.blockers.iter().map(|b| b.code).collect::<Vec<_>>())
    };
    // The default install: the API is root and the updater is installed. No helper needed.
    assert_eq!(state(true, true), (true, vec![], vec!["no_previous"]));
    // Root, but systemd-run or nabiman-update is missing: said so, for update and rollback alike.
    assert_eq!(state(true, false), (false, vec!["no_updater"], vec!["no_updater", "no_previous"]));
    // Not root and no helper: still refused, whatever is installed.
    assert_eq!(state(false, true).1, ["no_helper"]);
    assert_eq!(state(false, false).1, ["no_helper"]);
    // Service mode never starts it itself, even as root with the updater there: the helper or nothing.
    let mut service = fixture.updates(InstallMode::Packaged, true);
    (service.is_root, service.updater_present) = (true, true);
    fixture.publish(&service, &newer());
    assert_eq!(service.status().apply.blockers[0].code, "helper_unreachable");
    // A non-root API asked anyway (a stale page): refused before anything runs.
    let app = app!(fixture.updates(InstallMode::Packaged, false), fixture.dir);
    let post = test::TestRequest::post().uri("/api/system/update/apply").set_json(serde_json::json!({ "component": "core", "version": newer() })).to_request();
    let refused = test::call_service(&app, post).await;
    assert_eq!(refused.status(), 409);
    assert_eq!(body(refused).await["data"]["blockers"][0]["code"], "no_helper");
}

#[actix_web::test]
async fn the_direct_launch_runs_the_helper_s_command_or_nothing() {
    use nabiman_server::privileged::{protocol::Operation, system_ops};
    // What root mode runs is what the helper's dispatcher builds, argument for argument.
    let tools = system_ops::Tools { firewall: None, packages: None, updater: Some(system_ops::UpdaterStart::Systemd { run: PathBuf::from("/usr/bin/systemd-run"), updater: PathBuf::from("/usr/local/bin/nabiman-update") }) };
    for operation in [Operation::SelfUpdate { version: "v1.0.1".into() }, Operation::SelfRollback {}] {
        let (direct, helper) = (system_ops::self_update_plan(&operation, &tools).unwrap(), system_ops::plan(&operation, &tools).unwrap());
        assert_eq!(direct, helper);
        assert_eq!(direct.steps[0].args[0], "--unit=nabiman-self-update");
    }
    // On this machine (no root-owned updater at the fixed paths, or a bad version): a refusal, and no process.
    for operation in [Operation::SelfUpdate { version: "v1.0.1; id".into() }, Operation::SelfUpdate { version: "--rollback".into() }] {
        assert_eq!(api::launch_as_root(operation, tools.updater.clone()).await.unwrap_err().status(), 409);
    }
    assert_eq!(api::launch_as_root(Operation::SelfRollback {}, None).await.unwrap_err().status(), 409);
}

#[actix_web::test]
async fn a_packaged_install_with_its_helper_may_apply_only_the_verified_version() {
    let fixture = Fixture::new();
    let updates = fixture.updates(InstallMode::Packaged, true);
    std::fs::write(fixture.dir.join("helper.sock"), "").unwrap();
    std::fs::create_dir_all(fixture.dir.join("lib/v0.9.0")).unwrap();
    std::os::unix::fs::symlink("v0.9.0", fixture.dir.join("lib/previous")).unwrap();
    // Nothing verified yet: no version can be applied.
    let app = app!(updates, fixture.dir);
    let data = body(test::call_service(&app, test::TestRequest::get().uri("/api/system/update").to_request()).await).await["data"].clone();
    assert_eq!((data["components"][0]["status"].as_str(), data["apply"]["blockers"][0]["code"].as_str()), (Some("unknown"), Some("no_release")));
    assert_eq!((data["rollback"]["available"].as_bool(), data["rollback"]["to"].as_str()), (Some(true), Some("v0.9.0")));

    let updates = fixture.updates(InstallMode::Packaged, true);
    fixture.publish(&updates, &newer());
    let app = app!(updates, fixture.dir);
    let data = body(test::call_service(&app, test::TestRequest::get().uri("/api/system/update").to_request()).await).await["data"].clone();
    assert_eq!(data["apply"]["available"], true, "{}", data["apply"]);
    let post = |json: serde_json::Value| test::TestRequest::post().uri("/api/system/update/apply").set_json(json).to_request();
    // Not what the verified index names, not a version at all, another component, extra fields: refused before the helper is asked.
    for (json, status) in [
        (serde_json::json!({ "component": "core", "version": "v99.0.0" }), 409),
        (serde_json::json!({ "component": "core", "version": Version::installed().tag() }), 409),
        (serde_json::json!({ "component": "core", "version": "latest" }), 400),
        (serde_json::json!({ "component": "core", "version": format!("{} --insecure-skip-verify", newer()) }), 400),
        (serde_json::json!({ "component": "tmux", "version": newer() }), 400),
        (serde_json::json!({ "component": "core", "version": newer(), "base_url": "https://evil.example" }), 400),
        (serde_json::json!({ "component": "core", "version": newer(), "url": "https://evil.example/x.tar.gz" }), 400),
        (serde_json::json!({ "version": newer() }), 400),
    ] {
        let response = test::call_service(&app, post(json.clone())).await;
        assert_eq!(response.status().as_u16(), status, "{json}");
    }
    assert!(progress::read_requests(&fixture.dir.join("data/update")).is_empty(), "nothing was started");
}

#[actix_web::test]
async fn up_to_date_the_upgrade_path_and_a_run_in_progress_block_applying() {
    let fixture = Fixture::new();
    std::fs::write(fixture.dir.join("helper.sock"), "").unwrap();
    let dir = &fixture.dir;
    let blockers = |updates: Updates| async move {
        let app = app!(updates, dir);
        let data = body(test::call_service(&app, test::TestRequest::get().uri("/api/system/update").to_request()).await).await["data"].clone();
        (data["apply"]["blockers"].as_array().unwrap().iter().map(|b| b["code"].as_str().unwrap().to_string()).collect::<Vec<_>>(), data)
    };
    let updates = fixture.updates(InstallMode::Packaged, true);
    fixture.publish(&updates, &Version::installed().tag());
    let (codes, data) = blockers(updates).await;
    assert_eq!((codes, data["components"][0]["status"].as_str()), (vec!["up_to_date".to_string()], Some("current")));
    // A release that cannot be installed over this version directly.
    let updates = fixture.updates(InstallMode::Packaged, true);
    let mut far = index_json("v9.0.0", "2027-01-01T00:00:00Z");
    far["min_upgrade_from"] = "v8.0.0".into();
    let (bytes, signature) = published(&fixture.signer, &far);
    *updates.latest.lock_safe() = index::accept(&bytes, &signature, &fixture.signer.public(), updates.installed, None).ok();
    let (codes, data) = blockers(updates).await;
    assert_eq!(codes, ["upgrade_path"]);
    assert!(data["apply"]["blockers"][0]["detail"].as_str().unwrap().contains("v8.0.0"));
    // The updater is at work (its state file names a live process).
    let updates = fixture.updates(InstallMode::Packaged, true);
    fixture.publish(&updates, &newer());
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    std::fs::write(fixture.dir.join("state/state.json"), serde_json::json!({
        "schema": 1, "action": "update", "stage": "backup", "from": "v1.0.0", "to": newer(), "started_at": now, "updated_at": now,
        "error": null, "pid": std::process::id(), "snapshot": null, "stages": [{ "stage": "download", "at": now }],
    }).to_string()).unwrap();
    let (codes, data) = blockers(updates).await;
    assert_eq!(codes, ["in_progress"]);
    assert_eq!((data["progress"]["stage"].as_str(), data["progress"]["running"].as_bool(), data["rollback"]["available"].as_bool()), (Some("backup"), Some(true), Some(false)));
}

#[actix_web::test]
async fn history_lists_finished_runs_with_who_asked() {
    let fixture = Fixture::new();
    let updates = fixture.updates(InstallMode::Packaged, true);
    let request = progress::Request::new("update", "admin", "v1.0.0", Some("v1.0.1"));
    let run = serde_json::json!({
        "schema": 1, "action": "update", "stage": "rolled_back", "from": "v1.0.0", "to": "v1.0.1", "started_at": request.requested_at, "updated_at": request.requested_at,
        "error": "v1.0.1 did not come up healthy within 60s", "pid": 1, "snapshot": null, "stages": [],
    });
    std::fs::write(fixture.dir.join("state/history.jsonl"), format!("{run}\n")).unwrap();
    std::fs::write(fixture.dir.join("state/state.json"), run.to_string()).unwrap();
    progress::write_requests(&updates.store.dir, &[request]).unwrap();
    let app = app!(updates, fixture.dir);
    let entries = body(test::call_service(&app, test::TestRequest::get().uri("/api/system/update/history").to_request()).await).await["data"]["entries"].clone();
    assert_eq!((entries[0]["result"].as_str(), entries[0]["actor"].as_str(), entries[0]["to"].as_str()), (Some("rolled_back"), Some("admin"), Some("v1.0.1")));
    // Reading settled the request: it is recorded as ended, once.
    let settled = progress::read_requests(&fixture.dir.join("data/update"));
    assert_eq!((settled[0].result.as_deref(), settled[0].error.as_deref()), (Some("rolled_back"), Some("v1.0.1 did not come up healthy within 60s")));
}
