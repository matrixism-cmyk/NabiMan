//! The gate: a request for a route of a module that is off is answered 404
//! `MODULE_DISABLED`, for everyone (super administrators too).
//!
//! It sits inside authentication, so a caller who is not signed in still
//! gets 401 and learns nothing about which modules exist; and outside MEC's
//! audit and rate-limit wrappers, so a refused MEC call is neither counted
//! nor recorded as MEC access. Public routes that belong to a module (a
//! console share link) pass authentication and are refused here.

use actix_web::body::MessageBody;
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::middleware::Next;
use actix_web::HttpResponse;

use super::registry::{self, Module};

pub(crate) const CODE: &str = "MODULE_DISABLED";

/// The module that refuses `path` now, if any: the route's own, or one it
/// also needs.
pub(crate) fn refused(path: &str) -> Option<&'static Module> {
    let (module, pattern) = registry::of_path(path)?;
    if !super::is_on(module.id) {
        return Some(module);
    }
    registry::ALSO.iter().filter(|(p, _)| *p == pattern).filter_map(|(_, id)| registry::find(id)).find(|m| !super::is_on(m.id))
}

fn message(module: &Module) -> String {
    format!("The {} module is turned off on this server", module.id)
}

/// The answer for a refused request: NabiMan's envelope, or MEC's under `/api/mec/`.
pub(crate) fn disabled(module: &Module, path: &str) -> HttpResponse {
    let mut response = HttpResponse::NotFound();
    response.insert_header(("Cache-Control", "no-store"));
    if path.starts_with("/api/mec/") {
        let error = crate::models::mec::MecError::with_details(CODE, &message(module), serde_json::json!({ "module": module.id }));
        return response.json(crate::models::mec::MecResponse::<serde_json::Value>::error(error));
    }
    response.json(serde_json::json!({
        "success": false,
        "message": message(module),
        "data": { "code": CODE, "module": module.id },
    }))
}

pub(crate) async fn gate(
    req: ServiceRequest,
    next: Next<impl MessageBody + 'static>,
) -> Result<ServiceResponse<actix_web::body::EitherBody<impl MessageBody>>, actix_web::Error> {
    if let Some(module) = refused(req.path()) {
        let response = disabled(module, req.path());
        return Ok(req.into_response(response).map_into_right_body());
    }
    next.call(req).await.map(ServiceResponse::map_into_left_body)
}
