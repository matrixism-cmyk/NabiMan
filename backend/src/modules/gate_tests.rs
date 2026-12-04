//! The gate, and the guards on what runs without a request.

use actix_web::{http::StatusCode, test as at, web, App, HttpResponse};
use serde_json::{json, Value};

use super::state::{self, Entry, State};
use super::tests::{call, Dir, People};

use super::off_for_test as off;

/// An App behind sign-in and the gate that serves `paths`; `public` adds
/// the share links' public prefixes (whose WebSockets then want a ticket).
macro_rules! served {
    ($people:expr, $public:expr, [$($path:expr),*]) => {
        at::init_service(
            App::new()
                .wrap(actix_web::middleware::from_fn(super::gate))
                .wrap($people.auth())
                .app_data(web::Data::new(crate::extension_points::ExtensionPoints {
                    public_prefixes: if $public { crate::remote::extension_points().public_prefixes } else { vec![] },
                    url_passes: vec![],
                    report_parts: vec![],
                    server_exists: None,
                }))
                $(.route($path, web::route().to(|| async { HttpResponse::Ok().json(json!({"served": true})) })))*,
        )
        .await
    };
}

#[actix_web::test]
async fn a_module_that_is_off_answers_404_to_everyone_signed_in_and_401_to_everyone_else() {
    let people = People::new();
    let app = served!(people, false, ["/api/mec/v1/health/summary", "/api/remote/consoles", "/api/remote/rdp", "/api/remote/serial", "/api/terminal/dictation", "/api/server/status", "/api/modules"]);
    let _store = off(&["mec", "console", "serial", "voice"]);
    // Not signed in: 401 as ever, with nothing about modules.
    for path in ["/api/mec/v1/health/summary", "/api/remote/consoles", "/api/remote/rdp"] {
        let (status, body) = call!(app, people, None::<&str>, get, path, None);
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
        assert!(!body.to_string().contains("MODULE"), "{body}");
    }
    // Super administrators are not exempt.
    let (status, body) = call!(app, people, Some("admin"), get, "/api/remote/consoles", None);
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body, json!({"success": false, "message": "The console module is turned off on this server", "data": {"code": "MODULE_DISABLED", "module": "console"}}));
    // Under /api/mec/ the answer is MEC's envelope with the same code.
    let (status, body) = call!(app, people, Some("operator"), get, "/api/mec/v1/health/summary", None);
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!((body["error"]["code"].as_str(), body["error"]["details"]["module"].as_str(), body["data"].is_null()), (Some("MODULE_DISABLED"), Some("mec"), true));
    assert!(body["meta"]["request_id"].is_string());
    // WebSocket routes are refused at the handshake request, before any upgrade.
    for path in ["/api/remote/rdp", "/api/remote/serial", "/api/terminal/dictation"] {
        let request = at::TestRequest::get().uri(path)
            .insert_header(("Authorization", format!("Bearer {}", people.token("admin"))))
            .insert_header(("Upgrade", "websocket")).insert_header(("Connection", "Upgrade"))
            .insert_header(("Sec-WebSocket-Version", "13")).insert_header(("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ=="));
        assert_eq!(at::call_service(&app, request.to_request()).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    // Core is untouched, and so is the modules API.
    for path in ["/api/server/status", "/api/modules"] {
        assert_eq!(call!(app, people, Some("admin"), get, path, None).0, StatusCode::OK, "{path}");
    }
    // A role that may not call the route is told 403 first, as before.
    assert_eq!(call!(app, people, Some("member"), get, "/api/mec/v1/health/summary", None).0, StatusCode::FORBIDDEN);
}

#[actix_web::test]
async fn optional_serves_like_on_and_turning_a_module_back_on_serves_again() {
    let people = People::new();
    let app = served!(people, false, ["/api/rack/status"]);
    let dir = Dir::new();
    let _store = dir.store();
    assert_eq!(call!(app, people, Some("admin"), get, "/api/rack/status", None).0, StatusCode::OK, "no file: on");
    for (state, status) in [(State::Off, StatusCode::NOT_FOUND), (State::Optional, StatusCode::OK), (State::Off, StatusCode::NOT_FOUND), (State::On, StatusCode::OK)] {
        state::set("rack", Entry { state, default_on: false }).unwrap();
        assert_eq!(call!(app, people, Some("viewer"), get, "/api/rack/status", None).0, status, "{state:?}");
    }
}

#[actix_web::test]
async fn public_routes_of_a_module_are_refused_and_the_terminal_share_is_not() {
    let people = People::new();
    let app = served!(people, true, ["/api/cshare/{token}", "/api/cshare/{token}/ws", "/api/cshare/{token}/dictation", "/api/share/{token}", "/api/share/{token}/ws", "/api/share/{token}/dictation"]);
    let expect = |app_status: Vec<(&'static str, StatusCode)>| app_status;
    {
        let _store = off(&["console"]);
        for (path, status) in expect(vec![
            ("/api/cshare/tok", StatusCode::NOT_FOUND), ("/api/cshare/tok/ws", StatusCode::NOT_FOUND), ("/api/cshare/tok/dictation", StatusCode::NOT_FOUND),
            ("/api/share/tok", StatusCode::OK), ("/api/share/tok/ws", StatusCode::OK), ("/api/share/tok/dictation", StatusCode::OK),
        ]) {
            let (got, body) = call!(app, people, None::<&str>, get, path, None);
            assert_eq!(got, status, "{path}");
            if status == StatusCode::NOT_FOUND {
                assert_eq!((body["data"]["code"].as_str(), body["data"]["module"].as_str()), (Some("MODULE_DISABLED"), Some("console")), "{path}");
            }
        }
    }
    let _store = off(&["voice"]);
    for (path, status) in expect(vec![
        ("/api/cshare/tok", StatusCode::OK), ("/api/cshare/tok/ws", StatusCode::OK), ("/api/cshare/tok/dictation", StatusCode::NOT_FOUND),
        ("/api/share/tok", StatusCode::OK), ("/api/share/tok/dictation", StatusCode::NOT_FOUND),
    ]) {
        assert_eq!(call!(app, people, None::<&str>, get, path, None).0, status, "{path}");
    }
}

#[test]
fn with_everything_on_no_listed_route_is_refused() {
    for route in crate::route_access::all() {
        let path: String = route.pattern.split('/').map(|s| if s.starts_with('{') { "x" } else { s }).collect::<Vec<_>>().join("/");
        assert!(super::gate::refused(&path).is_none(), "{path}");
    }
    let _store = off(&super::MODULES.iter().map(|m| m.id).collect::<Vec<_>>());
    let refused = crate::route_access::all().filter(|r| super::gate::refused(&r.pattern.replace(['{', '}'], "")).is_some()).count();
    let owned = crate::route_access::all().filter(|r| super::registry::of_pattern(r.pattern).is_some()).count();
    assert!(owned > 150 && refused == owned, "{refused} of {owned}");
}

#[test]
fn background_work_reads_the_state_at_each_tick() {
    assert!(super::is_on("alerts") && super::is_on("claude") && super::is_on("mec"));
    assert!(super::boot::live(true, false), "on and connected at startup: MEC's collector and scan run");
    assert!(!super::boot::live(false, false) && !super::boot::live(true, true), "off, or turned on after a start without it: they wait");
    let _store = off(&["alerts", "claude", "mec", "rack", "recording", "public-api"]);
    for id in ["alerts", "claude", "mec", "rack", "recording", "public-api"] {
        assert!(!super::is_on(id), "{id}");
    }
    assert!(!super::boot::mec_live());
    assert!(super::is_on("console") && super::is_on("host"));
}

#[test]
fn the_update_screen_lists_the_modules_as_part_of_core() {
    let _store = off(&["mec"]);
    let rows = super::summary();
    assert_eq!(rows.len(), super::MODULES.len());
    assert_eq!(rows[0], json!({"id": "mec", "name": "module.mec", "state": "off", "version": "core"}));
    assert_eq!(rows[1]["state"], "on");
}

#[test]
fn status_is_the_first_of_off_addon_missing_needs_setup_running() {
    use super::status::{of, Facts};
    let module = |id| super::registry::find(id).unwrap();
    let ready = Facts { rack_configured: true, recording_enabled: true, dictation_url: true, ..Default::default() };
    for m in super::MODULES {
        assert_eq!(of(m, State::On, false, &ready), ("running", vec![]), "{}", m.id);
        assert_eq!(of(m, State::Off, false, &ready).0, "off");
    }
    let bare = Facts { missing_tools: vec!["guacd", "soffice", "rhwp", "socat", "claude"], ..Default::default() };
    let codes = |id| { let (status, reasons) = of(module(id), State::Optional, false, &bare); (status, reasons.iter().map(|r| r.code).collect::<Vec<_>>()) };
    assert_eq!(codes("console"), ("addon_missing", vec!["addon_missing"]));
    assert_eq!(codes("preview"), ("addon_missing", vec!["addon_missing", "addon_optional_missing"]));
    assert_eq!(codes("voice"), ("addon_missing", vec!["addon_missing", "dictation_not_configured"]), "an add-on comes before set-up");
    assert_eq!(codes("rack"), ("needs_setup", vec!["rack_not_configured"]));
    assert_eq!(codes("recording"), ("needs_setup", vec!["recording_not_enabled"]));
    assert_eq!(codes("alerts"), ("running", vec![]));
    let only_rhwp = Facts { missing_tools: vec!["rhwp"], ..Default::default() };
    assert_eq!(of(module("preview"), State::On, false, &only_rhwp).0, "running", "Hangul falls back to LibreOffice");
    let mec = Facts { mec_mock: true, mec_poll_error: Some("kube 401".into()), ..Default::default() };
    let (status, reasons) = of(module("mec"), State::On, false, &mec);
    assert_eq!((status, reasons[0].code, reasons[0].detail.as_str(), reasons[1].code), ("needs_setup", "mec_collector_failing", "kube 401", "mec_mock_mode"));
    let restart = Facts { mec_needs_restart: true, ..Default::default() };
    assert_eq!(of(module("mec"), State::On, false, &restart).1[0].code, "restart_required");
    let service = Facts { service_mode: true, rack_configured: true, recording_enabled: true, dictation_url: true, api_tokens_disabled: true, ..Default::default() };
    assert_eq!(of(module("preview"), State::On, false, &service).0, "needs_setup", "refused outright in service mode");
    let (status, reasons) = of(module("host"), State::On, false, &service);
    assert!(status == "running" && reasons.iter().all(|r| r.code == "service_mode_unavailable") && reasons.iter().any(|r| r.detail == "crontabs"), "{reasons:?}");
    assert_eq!(of(module("public-api"), State::On, false, &service).0, "needs_setup");
    let (status, reasons): (_, Vec<Value>) = { let (s, r) = of(module("rack"), State::Off, true, &ready); (s, r.iter().map(|r| json!(r)).collect()) };
    assert_eq!((status, &reasons[0]), ("off", &json!({"code": "locked", "detail": "modules_off"})));
}
