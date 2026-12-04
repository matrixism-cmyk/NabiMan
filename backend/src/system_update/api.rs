//! The routes of `system_update` (see the module's description).

use actix_web::{http::StatusCode, web, HttpRequest, HttpResponse};
use nabiman_server::privileged::{
    client::Client,
    protocol::{Operation, Outcome, State},
    system_ops::{self, valid_release_version},
};
use serde::Deserialize;

use super::progress;
use super::{shared, Updates};
use crate::lock_safe::LockExt;
use crate::models::ApiResponse;

type Shared = web::Data<Updates>;

fn answer<T: serde::Serialize>(status: StatusCode, body: ApiResponse<T>) -> HttpResponse {
    HttpResponse::build(status).insert_header(("Cache-Control", "no-store")).json(body)
}

fn refused(status: StatusCode, message: &str) -> HttpResponse {
    answer(status, ApiResponse::<()>::error(message))
}

async fn status_of(updates: Shared) -> HttpResponse {
    match web::block(move || { updates.reconcile(); updates.status() }).await {
        Ok(status) => answer(StatusCode::OK, ApiResponse::ok(status)),
        Err(_) => refused(StatusCode::INTERNAL_SERVER_ERROR, "Cannot read the update state"),
    }
}

async fn get_status(updates: Shared) -> HttpResponse {
    status_of(updates).await
}

/// Looks now; the answer is the whole state, with how this check ended.
async fn check(updates: Shared) -> HttpResponse {
    updates.check_now().await;
    status_of(updates).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ApplyRequest {
    component: String,
    version: String,
}

/// Root mode: the API is root, so it runs the very command the helper would
/// (`self_update_plan`: the same builder, the same checks on the version).
/// A managed layout: the API's own account owns the versions and starts the
/// layout's updater, detached (`privileged::self_update`).
pub(super) async fn launch_as_root(operation: Operation, start: Option<system_ops::UpdaterStart>) -> Result<Outcome, HttpResponse> {
    let tools = system_ops::Tools { firewall: None, packages: None, updater: start };
    let ran = web::block(move || system_ops::self_update_plan(&operation, &tools).map(|plan| system_ops::execute(&plan))).await;
    match ran {
        Ok(Ok(outcome)) => Ok(outcome),
        Ok(Err(why)) => Err(refused(StatusCode::CONFLICT, &format!("The updater cannot be started here: {why}"))),
        Err(_) => Err(refused(StatusCode::INTERNAL_SERVER_ERROR, "The updater could not be started")),
    }
}

/// Starts `operation` (through the helper in service mode, directly as root
/// otherwise) and records who asked. `Err` is the answer when nothing was started.
async fn start(req: &HttpRequest, updates: &Shared, client: &web::Data<Client>, action: &'static str, to: Option<String>, operation: Operation) -> Result<(), HttpResponse> {
    let actor = crate::auth::extract_username(req).ok_or_else(|| HttpResponse::Unauthorized().finish())?;
    let outcome = if updates.service_mode {
        crate::system_helper::call(req, client, operation).await?
    } else if updates.is_root || updates.mode() == super::install_mode::InstallMode::Managed {
        launch_as_root(operation, updates.start.clone()).await?
    } else {
        return Err(refused(StatusCode::CONFLICT, "Cannot start the updater: the API is not root and has no privileged helper"));
    };
    if outcome.state != State::CommandSucceeded {
        let why = outcome.output.trim();
        // systemd refuses a second unit of the same name: another run is active.
        let busy = why.contains("already exists") || why.contains("already loaded");
        return Err(refused(if busy { StatusCode::CONFLICT } else { StatusCode::BAD_GATEWAY },
            &if busy { "An update is already running".to_string() } else { format!("The updater could not be started: {}", if why.is_empty() { "the command was not run" } else { why }) }));
    }
    let from = updates.installed.tag();
    crate::audit_change::note(req, crate::audit_change::Change::new("system_update", "core", action).field("version", Some(&from), to.as_deref()));
    let request = progress::Request::new(if action == "rollback" { "rollback" } else { "update" }, &actor, &from, to.as_deref());
    let recorder = updates.clone();
    let _ = web::block(move || {
        let _one = recorder.requests.lock_safe();
        let mut requests = progress::read_requests(&recorder.store.dir);
        requests.push(request);
        progress::write_requests(&recorder.store.dir, &requests)
    }).await;
    Ok(())
}

async fn apply(req: HttpRequest, updates: Shared, client: web::Data<Client>, body: web::Json<ApplyRequest>) -> HttpResponse {
    if body.component != "core" {
        return refused(StatusCode::BAD_REQUEST, "Only the core component can be updated");
    }
    if !valid_release_version(&body.version) {
        return refused(StatusCode::BAD_REQUEST, "version must be a release tag like v1.0.1");
    }
    let checker = updates.clone();
    let Ok(status) = web::block(move || { checker.reconcile(); checker.status() }).await else {
        return refused(StatusCode::INTERNAL_SERVER_ERROR, "Cannot read the update state");
    };
    if let Some(first) = status.apply.blockers.first() {
        return answer(StatusCode::CONFLICT, ApiResponse { success: false, data: Some(serde_json::json!({ "blockers": status.apply.blockers })), message: format!("Cannot update: {}", first.detail) });
    }
    // Only the version the verified index names; never one the client chose.
    if updates.offered().map(|v| v.tag()).as_deref() != Some(body.version.as_str()) {
        return refused(StatusCode::CONFLICT, "That is not the verified latest release: check for updates and try again");
    }
    if let Err(response) = start(&req, &updates, &client, "apply", Some(body.version.clone()), Operation::SelfUpdate { version: body.version.clone() }).await {
        return response;
    }
    status_of(updates).await.customize_status(StatusCode::ACCEPTED)
}

async fn rollback(req: HttpRequest, updates: Shared, client: web::Data<Client>) -> HttpResponse {
    let checker = updates.clone();
    let Ok(status) = web::block(move || { checker.reconcile(); checker.status() }).await else {
        return refused(StatusCode::INTERNAL_SERVER_ERROR, "Cannot read the update state");
    };
    if let Some(first) = status.rollback.blockers.first() {
        return answer(StatusCode::CONFLICT, ApiResponse { success: false, data: Some(serde_json::json!({ "blockers": status.rollback.blockers })), message: format!("Cannot roll back: {}", first.detail) });
    }
    if let Err(response) = start(&req, &updates, &client, "rollback", status.rollback.to.clone(), Operation::SelfRollback {}).await {
        return response;
    }
    status_of(updates).await.customize_status(StatusCode::ACCEPTED)
}

async fn history(updates: Shared) -> HttpResponse {
    let entries = web::block(move || {
        updates.reconcile();
        progress::history(&progress::read_requests(&updates.store.dir), &progress::read_history(&updates.state_dir()))
    }).await.unwrap_or_default();
    answer(StatusCode::OK, ApiResponse::ok(serde_json::json!({ "entries": entries })))
}

trait WithStatus {
    fn customize_status(self, status: StatusCode) -> HttpResponse;
}
impl WithStatus for HttpResponse {
    fn customize_status(mut self, status: StatusCode) -> HttpResponse {
        if self.status() == StatusCode::OK {
            *self.status_mut() = status;
        }
        self
    }
}

pub(super) fn routes(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/api/system/update")
            .route("", web::get().to(get_status))
            .route("/check", web::post().to(check))
            .route("/apply", web::post().to(apply))
            .route("/rollback", web::post().to(rollback))
            .route("/history", web::get().to(history)),
    );
}

pub(crate) fn config(cfg: &mut web::ServiceConfig) {
    cfg.app_data(web::Data::from(shared()));
    routes(cfg);
}
