//! `GET /api/modules` (anyone signed in), `PUT /api/modules/{id}` (super
//! administrators), `PUT /api/modules/mine` (one's own choices).

use std::collections::BTreeMap;

use actix_web::{web, HttpRequest, HttpResponse};
use serde::Deserialize;
use serde_json::{json, Value};

use super::registry::{self, Module, MODULES};
use super::state::{self, Entry, State, Store};
use super::status::{self, Facts};
use crate::models::{ApiResponse, NabimanUser};
use crate::users::UserStore;

/// One module as `user` sees it. Administrators also get why, and the settings.
fn row(module: &Module, store: &Store, user: &NabimanUser, facts: &Facts) -> Value {
    let admin = user.super_admin();
    let (state, entry) = (store.state(module.id), store.saved(module.id));
    let mine = store.choice(&user.id, module.id).filter(|_| state == State::Optional);
    let visible = match state {
        State::Off => false,
        State::On => true,
        State::Optional => mine.unwrap_or(entry.default_on),
    };
    let (status, reasons) = status::of(module, state, store.is_locked(module.id), facts);
    let mut includes = json!({ "tabs": module.tabs, "addons": module.addons });
    let mut row = json!({
        "id": module.id,
        "name": module.name,
        "state": state.as_str(),
        "default_on": entry.default_on,
        "mine": mine,
        "visible": visible,
        "status": status,
        "version": "core",
        "restart_required": module.id == "mec" && state != State::Off && facts.mec_needs_restart,
        "locked": store.is_locked(module.id),
        "optional_allowed": module.optional_allowed,
    });
    if admin {
        includes["settings"] = json!(module.settings);
        row["reasons"] = json!(reasons);
    }
    row["includes"] = includes;
    row
}

/// The list as `user` gets it: a module that is off is shown to administrators only.
fn listing(user: &NabimanUser, mec: Option<&crate::mec::MecState>) -> Value {
    let facts = Facts::gather(mec);
    state::with(|store| {
        let rows: Vec<Value> = MODULES
            .iter()
            .filter(|m| user.super_admin() || store.state(m.id) != State::Off)
            .map(|m| row(m, store, user, &facts))
            .collect();
        json!({ "modules": rows })
    })
}

fn ok(user: &NabimanUser, mec: Option<&crate::mec::MecState>) -> HttpResponse {
    HttpResponse::Ok().insert_header(("Cache-Control", "no-store")).json(ApiResponse::ok(listing(user, mec)))
}

fn refusal(mut status: actix_web::HttpResponseBuilder, code: &str, module: &str, message: &str) -> HttpResponse {
    status.json(json!({ "success": false, "message": message, "data": { "code": code, "module": module } }))
}

fn bad(message: &str) -> HttpResponse {
    HttpResponse::BadRequest().json(ApiResponse::<()>::error(message))
}

type Mec = Option<web::Data<crate::mec::MecState>>;

async fn list(req: HttpRequest, users: web::Data<UserStore>, mec: Mec) -> HttpResponse {
    match crate::membership::actor(&req, &users) {
        Ok(user) => ok(&user, mec.as_deref().map(|m| &**m)),
        Err(response) => response,
    }
}

#[derive(Deserialize)]
struct Change {
    state: String,
    #[serde(default)]
    default_on: Option<bool>,
}

/// Why `module` may not be put in `next`, if it may not.
pub(super) fn objection(module: &Module, store: &Store, next: State, entitled: bool) -> Option<(&'static str, String)> {
    if next == State::Off {
        return None;
    }
    if store.is_locked(module.id) {
        return Some(("MODULE_LOCKED", format!("The {} module is locked off by this server's settings (modules_off)", module.id)));
    }
    if next == State::Optional && !module.optional_allowed {
        return Some(("MODULE_OPTIONAL_NOT_ALLOWED", format!("The {} module can only be on or off", module.id)));
    }
    // A plan that leaves it out cannot switch it on; what is already on stays.
    if store.saved(module.id).state == State::Off && !entitled {
        return Some(("MODULE_NOT_IN_PLAN", format!("This licence's plan does not include the {} module", module.id)));
    }
    None
}

async fn put(req: HttpRequest, path: web::Path<String>, body: web::Json<Change>, users: web::Data<UserStore>, mec: Mec) -> HttpResponse {
    let user = match crate::membership::actor(&req, &users) {
        Ok(user) if user.super_admin() => user,
        Ok(_) => return HttpResponse::Forbidden().json(ApiResponse::<()>::error("Only a super administrator can change modules")),
        Err(response) => return response,
    };
    let Some(module) = registry::find(&path) else { return bad("Unknown module") };
    let Some(next) = State::parse(&body.state) else { return bad("state is off, on or optional") };
    let entitled = module.feature.is_none_or(crate::license::plan::entitled);
    if let Some((code, message)) = state::with(|store| objection(module, store, next, entitled)) {
        return refusal(HttpResponse::Conflict(), code, module.id, &message);
    }
    let before = state::with(|store| store.saved(module.id));
    let entry = Entry { state: next, default_on: body.default_on.unwrap_or(before.default_on) };
    if let Err(e) = state::set(module.id, entry) {
        return HttpResponse::InternalServerError().json(ApiResponse::<()>::error(&format!("Cannot save the module settings: {e}")));
    }
    let shown = |on: bool| on.to_string();
    crate::audit_change::note(
        &req,
        crate::audit_change::Change::new("module", module.id, "update")
            .field("state", Some(before.state.as_str()), Some(next.as_str()))
            .field("default_on", Some(&shown(before.default_on)), Some(&shown(entry.default_on))),
    );
    log_info!("modules", "module state changed", module = module.id, state = next.as_str(), by = user.username);
    ok(&user, mec.as_deref().map(|m| &**m))
}

#[derive(Deserialize)]
struct Mine {
    choices: BTreeMap<String, Option<bool>>,
}

async fn put_mine(req: HttpRequest, body: web::Json<Mine>, users: web::Data<UserStore>, mec: Mec) -> HttpResponse {
    let user = match crate::membership::actor(&req, &users) {
        Ok(user) => user,
        Err(response) => return response,
    };
    let not_optional = state::with(|store| {
        body.choices.keys().find(|id| registry::find(id).is_none() || store.state(id) != State::Optional).cloned()
    });
    if let Some(id) = not_optional {
        return bad(&format!("{id:?} is not a module left to each user's choice"));
    }
    let before = match state::choose(&user.id, &body.choices) {
        Ok(before) => before,
        Err(e) => return HttpResponse::InternalServerError().json(ApiResponse::<()>::error(&format!("Cannot save your choices: {e}"))),
    };
    let shown = |choice: Option<bool>| choice.map(|on| on.to_string());
    let mut change = crate::audit_change::Change::new("module_choice", &user.id, "update");
    for (id, choice) in &body.choices {
        change = change.field(id, shown(before.get(id).copied()).as_deref(), shown(*choice).as_deref());
    }
    crate::audit_change::note(&req, change);
    ok(&user, mec.as_deref().map(|m| &**m))
}

pub(crate) fn config(cfg: &mut web::ServiceConfig) {
    // `mine` before `{id}`: the first route that matches serves the request.
    cfg.route("/api/modules", web::get().to(list))
        .route("/api/modules/mine", web::put().to(put_mine))
        .route("/api/modules/{id}", web::put().to(put));
}
