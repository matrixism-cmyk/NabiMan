//! The registry, the state files and the three routes.

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use actix_web::{http::StatusCode, test as at, web, App};
use serde_json::{json, Value};

use super::registry::{self, Fresh, MODULES};
use super::state::{self, Entry, State, Store};
use crate::models::NabimanUser;

pub(super) struct Dir(pub std::path::PathBuf);
impl Dir {
    pub(super) fn new() -> Dir {
        let dir = std::env::temp_dir().join(format!("nabiman-modules-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Dir(dir)
    }
    pub(super) fn store(&self) -> state::TestStore {
        state::test_store(Store::load(&self.0, BTreeSet::new()).unwrap())
    }
    fn json(&self, name: &str) -> Value {
        serde_json::from_slice(&std::fs::read(self.0.join(name)).unwrap()).unwrap()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn account(id: &str, role: &str, extra: Value) -> NabimanUser {
    let mut user = json!({ "id": id, "username": id, "password_hash": "hash", "role": role, "created_at": "now", "status": "active" });
    user.as_object_mut().unwrap().extend(extra.as_object().cloned().unwrap_or_default());
    serde_json::from_value(user).unwrap()
}

/// Signed-in accounts of every kind, and a bearer token for each (by id).
pub(super) struct People {
    pub secret: crate::auth::JwtSecret,
    pub sessions: crate::jwt_sessions::SessionStore,
    pub users: crate::users::UserStore,
}

impl People {
    pub(super) fn new() -> People {
        let users = vec![
            account("admin", "admin", json!({})),
            account("operator", "operator", json!({})),
            account("viewer", "viewer", json!({})),
            account("scoped", "operator", json!({ "scope_restricted": true })),
            account("member", "remote", json!({})),
        ];
        let sessions = crate::jwt_sessions::new_session_store();
        for user in &users {
            crate::jwt_sessions::register_session(&sessions, &format!("sid-{}", user.id), &user.username, &user.id, "127.0.0.1");
        }
        People { secret: Arc::new("modules-test-secret".into()), sessions, users: Arc::new(Mutex::new(users)) }
    }
    pub(super) fn token(&self, id: &str) -> String {
        let role = self.users.lock().unwrap().iter().find(|u| u.id == id).unwrap().role.as_str().to_string();
        crate::jwt_sessions::create_token_pair(&self.secret, id, &role, &format!("sid-{id}")).unwrap().0
    }
    pub(super) fn auth(&self) -> crate::AuthCheck {
        crate::AuthCheck::new(self.secret.clone(), self.sessions.clone(), self.users.clone())
    }
}

macro_rules! app {
    ($people:expr, $log:expr) => {
        at::init_service(
            App::new()
                .wrap(actix_web::middleware::from_fn(super::gate))
                .wrap($people.auth())
                .wrap(crate::audit_middleware::AuditMiddleware::new($log.clone(), crate::audit_forwarding::Forwarder::disabled_for_test()))
                .app_data(web::Data::new($people.users.clone()))
                .app_data(web::Data::new($people.sessions.clone()))
                .configure(super::config)
                .configure(crate::users::config),
        )
        .await
    };
}

macro_rules! call {
    ($app:expr, $people:expr, $who:expr, $method:ident, $uri:expr, $body:expr) => {{
        let mut request = at::TestRequest::$method().uri($uri);
        if let Some(who) = $who {
            request = request.insert_header(("Authorization", format!("Bearer {}", $people.token(who))));
        }
        let body: Option<Value> = $body;
        if let Some(body) = body {
            request = request.set_json(body);
        }
        let response = at::call_service(&$app, request.to_request()).await;
        let status = response.status();
        let bytes = at::read_body(response).await;
        (status, serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null))
    }};
}
pub(super) use call;

fn log(dir: &Dir) -> crate::audit::AuditLog {
    crate::audit::log_at(dir.0.join("audit.jsonl"))
}

fn row<'a>(body: &'a Value, id: &str) -> Option<&'a Value> {
    body["data"]["modules"].as_array().unwrap().iter().find(|m| m["id"] == id)
}

#[test]
fn the_table_is_the_plans_eleven_modules_with_its_decisions() {
    let ids: Vec<&str> = MODULES.iter().map(|m| m.id).collect();
    assert_eq!(ids, ["mec", "rack", "console", "preview", "voice", "recording", "serial", "claude", "public-api", "alerts", "host"]);
    let fixed: Vec<&str> = MODULES.iter().filter(|m| !m.optional_allowed).map(|m| m.id).collect();
    assert_eq!(fixed, ["recording", "public-api", "host"]);
    let off: Vec<&str> = MODULES.iter().filter(|m| m.fresh == Fresh::Off).map(|m| m.id).collect();
    assert_eq!(off, ["mec", "rack"]);
    assert!(registry::find("mine").is_none(), "`/api/modules/mine` must not be a module's id");
    for m in MODULES {
        for setting in m.settings {
            let name = format!("NABIMAN_{}", setting.to_ascii_uppercase());
            assert!(crate::install_config::catalogue::KNOWN.contains(&name.as_str()), "{}: {setting} is not a setting", m.id);
        }
        assert!(m.needs.iter().all(|n| m.addons.contains(n)), "{}: needs is part of addons", m.id);
    }
    let nav = include_str!("../../../frontend/src/nav.ts");
    for tab in MODULES.iter().flat_map(|m| m.tabs) {
        assert!(nav.contains(&format!("key: '{tab}'")), "{tab} is not a tab in nav.ts");
    }
    let tools: Vec<&str> = crate::external_tools::detect(&crate::external_tools::Sources { get: &|_| None, guacd: "127.0.0.1:1".into() }).iter().map(|t| t.name).collect();
    for addon in MODULES.iter().flat_map(|m| m.addons) {
        assert!(tools.contains(addon), "{addon} is not an external tool");
    }
}

#[test]
fn every_route_is_one_modules_or_core_and_every_rule_matches_a_route() {
    for route in crate::route_access::all() {
        let owners: Vec<&str> = registry::owners(route.pattern).iter().map(|m| m.id).collect();
        assert!(owners.len() <= 1, "{} belongs to more than one module: {owners:?}", route.pattern);
    }
    for m in MODULES {
        for rule in m.routes {
            assert!(crate::route_access::all().any(|route| rule.matches(route.pattern)), "{}: {rule:?} matches no route", m.id);
        }
    }
    for (pattern, id) in registry::ALSO {
        assert!(crate::route_access::lookup(pattern).is_some() && registry::find(id).is_some(), "{pattern} + {id}");
    }
    // The modules API itself, signing in, the terminal and its shares are core.
    for core in ["/api/modules", "/api/modules/mine", "/api/modules/mec", "/api/auth/login", "/api/terminal", "/api/share/x/ws", "/api/backup", "/api/diagnostics/ping", "/api/system/update"] {
        assert!(registry::of_path(core).is_none(), "{core}");
    }
    for (path, id) in [("/api/mec/v1/health/summary", "mec"), ("/api/cshare/t/ws", "console"), ("/api/share/t/dictation", "voice"), ("/api/terminal/sessions/p/serial", "serial"), ("/api/terminal/claude-events", "claude"), ("/api/terminal/claude/chats", "voice"), ("/api/cron/add", "host")] {
        assert_eq!(registry::of_path(path).map(|(m, _)| m.id), Some(id), "{path}");
    }
}

#[test]
fn no_file_is_everything_on_and_a_fresh_install_gets_its_defaults() {
    let upgrade = Dir::new();
    assert!(!state::seed(&upgrade.0, false).unwrap() && !upgrade.0.join(state::FILE).exists(), "an upgrade writes nothing");
    let store = Store::load(&upgrade.0, BTreeSet::new()).unwrap();
    assert!(MODULES.iter().all(|m| store.state(m.id) == State::On));

    let fresh = Dir::new();
    assert!(state::seed(&fresh.0, true).unwrap());
    let store = Store::load(&fresh.0, BTreeSet::new()).unwrap();
    for m in MODULES {
        assert_eq!(store.state(m.id), if matches!(m.id, "mec" | "rack") { State::Off } else { State::On }, "{}", m.id);
    }
    assert_eq!(fresh.json(state::FILE)["version"], 1);
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(fresh.0.join(state::FILE)).unwrap().permissions().mode() & 0o777, 0o600);
    // Seeding again never undoes what an administrator chose since.
    std::fs::write(fresh.0.join(state::FILE), br#"{"version":1,"modules":{"mec":{"state":"on"}}}"#).unwrap();
    assert!(!state::seed(&fresh.0, true).unwrap());
    let store = Store::load(&fresh.0, BTreeSet::new()).unwrap();
    assert_eq!((store.state("mec"), store.state("rack"), store.saved("mec").default_on), (State::On, State::On, true), "an id the file lacks is on");
}

#[test]
fn a_file_that_cannot_be_read_stops_the_start_and_says_which() {
    for (name, text) in [
        (state::FILE, "{ not json"),
        (state::FILE, r#"{"version":1,"modules":{"mec":{"state":"sometimes"}}}"#),
        (state::FILE, r#"{"version":2,"modules":{}}"#),
        (state::FILE, r#"[]"#),
        (state::PREFS_FILE, r#"{"version":1,"users":{"u":{"mec":"yes"}}}"#),
    ] {
        let dir = Dir::new();
        std::fs::write(dir.0.join(name), text).unwrap();
        let error = Store::load(&dir.0, BTreeSet::new()).expect_err(text);
        assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
        assert!(error.to_string().contains(name) && error.to_string().contains("does not start"), "{error}");
    }
}

#[test]
fn modules_off_locks_and_refuses_a_name_that_is_no_module() {
    let get = |name: &str| (name == "NABIMAN_MODULES_OFF").then(|| " rack, mec ,".to_string());
    assert_eq!(state::locked_in(&get).unwrap().into_iter().collect::<Vec<_>>(), ["mec", "rack"]);
    assert!(state::locked_in(&|_| None).unwrap().is_empty());
    let error = state::locked_in(&|_| Some("rack,racks".into())).unwrap_err();
    assert!(error.contains("racks") && error.contains("modules_off"), "{error}");
    let store = Store { locked: ["rack".to_string()].into(), ..Default::default() };
    assert_eq!((store.state("rack"), store.saved("rack").state, store.state("mec")), (State::Off, State::On, State::On));
}

#[test]
fn the_licence_rule_and_the_other_refusals() {
    let module = |id| registry::find(id).unwrap();
    let mut store = Store::default();
    // Without a plan that leaves it out (entitled), anything goes; off is never refused.
    assert_eq!(super::http::objection(module("mec"), &store, State::On, true), None);
    assert_eq!(super::http::objection(module("mec"), &store, State::Off, false), None);
    // A plan that leaves it out: what is on stays on (and may become optional), what is off cannot be switched on.
    assert_eq!(super::http::objection(module("mec"), &store, State::Optional, false), None);
    store.modules.insert("mec".into(), Entry { state: State::Off, default_on: true });
    assert_eq!(super::http::objection(module("mec"), &store, State::On, false).unwrap().0, "MODULE_NOT_IN_PLAN");
    assert_eq!(super::http::objection(module("mec"), &store, State::On, true), None);
    for id in ["recording", "public-api", "host"] {
        assert_eq!(super::http::objection(module(id), &store, State::Optional, true).unwrap().0, "MODULE_OPTIONAL_NOT_ALLOWED");
    }
    store.locked.insert("rack".into());
    assert_eq!(super::http::objection(module("rack"), &store, State::On, true).unwrap().0, "MODULE_LOCKED");
    assert_eq!(super::http::objection(module("rack"), &store, State::Off, true), None);
}

#[actix_web::test]
async fn who_may_call_the_three_routes() {
    let dir = Dir::new();
    let _store = dir.store();
    let (people, log) = (People::new(), log(&dir));
    let app = app!(people, log);
    assert_eq!(call!(app, people, None::<&str>, get, "/api/modules", None).0, StatusCode::UNAUTHORIZED);
    assert_eq!(call!(app, people, None::<&str>, put, "/api/modules/mec", Some(json!({"state": "off"}))).0, StatusCode::UNAUTHORIZED);
    for who in ["admin", "operator", "viewer", "scoped", "member"] {
        let (status, body) = call!(app, people, Some(who), get, "/api/modules", None);
        assert_eq!(status, StatusCode::OK, "{who}");
        assert_eq!(body["data"]["modules"].as_array().unwrap().len(), MODULES.len(), "{who}: everything is on");
        let mec = row(&body, "mec").unwrap();
        assert_eq!((mec["state"].as_str(), mec["visible"].as_bool(), mec["version"].as_str()), (Some("on"), Some(true), Some("core")));
        assert_eq!(mec.get("reasons").is_some(), who == "admin", "{who}");
        assert_eq!(mec["includes"].get("settings").is_some(), who == "admin", "{who}");
        assert!(mec["includes"]["tabs"].as_array().unwrap().iter().any(|t| t == "mecNoc"));
    }
    for who in ["operator", "viewer", "scoped", "member"] {
        assert_eq!(call!(app, people, Some(who), put, "/api/modules/mec", Some(json!({"state": "off"}))).0, StatusCode::FORBIDDEN, "{who}");
    }
    assert_eq!(state::with(|s| s.state("mec")), State::On);
    // An administrator: unknown ids and states are 400, optional where it is not allowed is 409.
    assert_eq!(call!(app, people, Some("admin"), put, "/api/modules/nope", Some(json!({"state": "off"}))).0, StatusCode::BAD_REQUEST);
    assert_eq!(call!(app, people, Some("admin"), put, "/api/modules/mec", Some(json!({"state": "maybe"}))).0, StatusCode::BAD_REQUEST);
    let (status, body) = call!(app, people, Some("admin"), put, "/api/modules/host", Some(json!({"state": "optional"})));
    assert_eq!((status, body["data"]["code"].as_str(), body["data"]["module"].as_str()), (StatusCode::CONFLICT, Some("MODULE_OPTIONAL_NOT_ALLOWED"), Some("host")));
    let (status, body) = call!(app, people, Some("admin"), put, "/api/modules/mec", Some(json!({"state": "off"})));
    assert_eq!(status, StatusCode::OK);
    assert_eq!(row(&body, "mec").unwrap()["status"], "off");
    assert_eq!(dir.json(state::FILE)["modules"]["mec"], json!({"state": "off", "default_on": true}));
    // Off: administrators still see the row, nobody else does.
    for who in ["operator", "viewer", "scoped", "member"] {
        let (_, body) = call!(app, people, Some(who), get, "/api/modules", None);
        assert!(row(&body, "mec").is_none() && row(&body, "rack").is_some(), "{who}");
    }
    // Optional: everyone may choose for themselves, and only for optional modules.
    let (status, _) = call!(app, people, Some("admin"), put, "/api/modules/rack", Some(json!({"state": "optional", "default_on": false})));
    assert_eq!(status, StatusCode::OK);
    for who in ["admin", "operator", "viewer", "scoped", "member"] {
        let (_, body) = call!(app, people, Some(who), get, "/api/modules", None);
        let rack = row(&body, "rack").unwrap();
        assert_eq!((rack["state"].as_str(), rack["mine"].is_null(), rack["visible"].as_bool()), (Some("optional"), true, Some(false)), "{who}");
        let (status, body) = call!(app, people, Some(who), put, "/api/modules/mine", Some(json!({"choices": {"rack": true}})));
        assert_eq!(status, StatusCode::OK, "{who}");
        let rack = row(&body, "rack").unwrap();
        assert_eq!((rack["mine"].as_bool(), rack["visible"].as_bool()), (Some(true), Some(true)), "{who}");
        for not_optional in ["console", "mec", "nope"] {
            let (status, _) = call!(app, people, Some(who), put, "/api/modules/mine", Some(json!({"choices": {not_optional: false}})));
            assert_eq!(status, StatusCode::BAD_REQUEST, "{who} {not_optional}");
        }
    }
    assert_eq!(dir.json(state::PREFS_FILE)["users"]["viewer"], json!({"rack": true}));
    // null clears the choice: back to the default.
    let (_, body) = call!(app, people, Some("viewer"), put, "/api/modules/mine", Some(json!({"choices": {"rack": null}})));
    assert_eq!((row(&body, "rack").unwrap()["mine"].is_null(), row(&body, "rack").unwrap()["visible"].as_bool()), (true, Some(false)));
    assert!(dir.json(state::PREFS_FILE)["users"].get("viewer").is_none());
}

#[actix_web::test]
async fn changes_are_audited_and_a_locked_module_cannot_be_turned_on() {
    let dir = Dir::new();
    let _store = state::test_store(Store::load(&dir.0, ["rack".to_string()].into()).unwrap());
    let (people, log) = (People::new(), log(&dir));
    let app = app!(people, log);
    let (_, body) = call!(app, people, Some("admin"), get, "/api/modules", None);
    let rack = row(&body, "rack").unwrap();
    assert_eq!((rack["state"].as_str(), rack["locked"].as_bool(), rack["reasons"][0]["code"].as_str()), (Some("off"), Some(true), Some("locked")));
    for state in ["on", "optional"] {
        let (status, body) = call!(app, people, Some("admin"), put, "/api/modules/rack", Some(json!({"state": state})));
        assert_eq!((status, body["data"]["code"].as_str()), (StatusCode::CONFLICT, Some("MODULE_LOCKED")));
    }
    assert!(!dir.0.join(state::FILE).exists(), "a refusal saves nothing");
    call!(app, people, Some("admin"), put, "/api/modules/console", Some(json!({"state": "optional", "default_on": false})));
    call!(app, people, Some("viewer"), put, "/api/modules/mine", Some(json!({"choices": {"console": true}})));
    let changes: Vec<crate::audit_change::Change> = crate::audit::entries_of(&log).into_iter().filter_map(|e| e.change).collect();
    assert_eq!(changes.len(), 2, "the refused calls noted nothing: {changes:?}");
    assert_eq!((changes[0].resource.as_str(), changes[0].id.as_str(), changes[0].action.as_str()), ("module", "console", "update"));
    let field = |c: &crate::audit_change::Change, name: &str| c.fields.iter().find(|f| f.field == name).map(|f| (f.old.clone(), f.new.clone()));
    assert_eq!(field(&changes[0], "state"), Some((Some("on".into()), Some("optional".into()))));
    assert_eq!(field(&changes[0], "default_on"), Some((Some("true".into()), Some("false".into()))));
    assert_eq!((changes[1].resource.as_str(), changes[1].id.as_str()), ("module_choice", "viewer"));
    assert_eq!(field(&changes[1], "console"), Some((None, Some("true".into()))));
}

#[actix_web::test]
async fn a_deleted_users_choices_go_with_the_user() {
    let dir = Dir::new();
    let _users_file = crate::users::isolated_test_storage();
    let _store = dir.store();
    let (people, log) = (People::new(), log(&dir));
    let app = app!(people, log);
    call!(app, people, Some("admin"), put, "/api/modules/voice", Some(json!({"state": "optional"})));
    for who in ["viewer", "operator"] {
        call!(app, people, Some(who), put, "/api/modules/mine", Some(json!({"choices": {"voice": false}})));
    }
    assert!(dir.json(state::PREFS_FILE)["users"].get("viewer").is_some());
    let (status, body) = call!(app, people, Some("admin"), delete, "/api/users/viewer", None);
    assert_eq!((status, body["success"].as_bool()), (StatusCode::OK, Some(true)), "{body}");
    let users = &dir.json(state::PREFS_FILE)["users"];
    assert!(users.get("viewer").is_none() && users.get("operator").is_some(), "{users}");
    assert_eq!(state::with(|s| s.choice("viewer", "voice")), None);
}
