use crate::mec::services::ServiceError;
use crate::models::mec::{MecError, MecListResponse, MecResponse};
use actix_web::{HttpRequest, HttpResponse};
use serde::Serialize;

pub fn ok_response<T: Serialize>(data: T) -> HttpResponse {
    HttpResponse::Ok().json(MecResponse::ok(data))
}

pub fn list_response<T: Serialize>(data: Vec<T>) -> HttpResponse {
    HttpResponse::Ok().json(MecListResponse::new(data))
}

pub fn created<T: Serialize>(data: T) -> HttpResponse {
    HttpResponse::Created().json(MecResponse::ok(data))
}

#[allow(dead_code)]
pub fn accepted<T: Serialize>(data: T) -> HttpResponse {
    HttpResponse::Accepted().json(MecResponse::ok(data))
}

pub fn no_content() -> HttpResponse {
    HttpResponse::NoContent().finish()
}

pub fn from_service_error(err: ServiceError) -> HttpResponse {
    let outage = err
        .outage()
        .map(|(system, reason)| (system.to_string(), reason.to_string()));
    respond(err, outage)
}

/// For an endpoint that is only about one outside system (Rancher users, the
/// AXGATE firewall, Harbor projects): the same answer, and when that system is
/// away the body always says which system and why, so the page can tell
/// "not connected" from a real fault.
pub fn from_system_error(system: &str, err: ServiceError) -> HttpResponse {
    let outage = err.outage_of(system).map(|p| (p.system, p.reason));
    respond(err, outage)
}

fn respond(err: ServiceError, outage: Option<(String, String)>) -> HttpResponse {
    let mut details = serde_json::json!({ "kind": err.code() });
    if let Some((system, reason)) = outage {
        details["system"] = system.into();
        details["reason"] = reason.into();
    }
    let e = MecError::with_details(err.code(), &err.to_string(), details);
    let body = MecResponse::<serde_json::Value>::error(e);
    let status = err.http_status();
    let builder = match status {
        400 => HttpResponse::BadRequest(),
        401 => HttpResponse::Unauthorized(),
        403 => HttpResponse::Forbidden(),
        404 => HttpResponse::NotFound(),
        409 => HttpResponse::Conflict(),
        422 => HttpResponse::UnprocessableEntity(),
        502 => HttpResponse::BadGateway(),
        503 => HttpResponse::ServiceUnavailable(),
        _ => HttpResponse::InternalServerError(),
    };
    let mut b = builder;
    b.json(body)
}

pub fn current_user(req: &HttpRequest) -> Result<String, HttpResponse> {
    crate::auth::extract_username(req).ok_or_else(|| {
        from_service_error(ServiceError::Unauthorized(
            "Verified principal required".into(),
        ))
    })
}

pub fn source_ip(req: &HttpRequest) -> Option<String> {
    req.connection_info()
        .realip_remote_addr()
        .map(|s| s.to_string())
}

pub fn user_agent(req: &HttpRequest) -> Option<String> {
    req.headers()
        .get("User-Agent")
        .and_then(|v| v.to_str().ok())
        .map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_mapping_status() {
        let r = from_service_error(ServiceError::NotFound("x".into()));
        assert_eq!(r.status(), 404);
    }

    async fn body_of(r: HttpResponse) -> serde_json::Value {
        let bytes = actix_web::body::to_bytes(r.into_body()).await.unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[actix_web::test]
    async fn an_unconfigured_system_answers_503_with_system_and_reason() {
        let r = from_service_error(ServiceError::NotConfigured {
            system: "rancher".into(),
            message: "configure URL and token".into(),
        });
        assert_eq!(r.status(), 503);
        let body = body_of(r).await;
        assert_eq!(body["error"]["code"], "UNAVAILABLE");
        assert_eq!(body["error"]["details"]["system"], "rancher");
        assert_eq!(body["error"]["details"]["reason"], "not_configured");
        assert_eq!(
            body["error"]["message"],
            "unavailable: rancher: configure URL and token"
        );
    }

    #[actix_web::test]
    async fn a_single_system_endpoint_names_its_system_when_it_cannot_be_reached() {
        let r = from_system_error(
            "harbor",
            ServiceError::Unavailable("harbor http: connection refused".into()),
        );
        assert_eq!(r.status(), 503);
        let body = body_of(r).await;
        assert_eq!(body["error"]["details"]["system"], "harbor");
        assert_eq!(body["error"]["details"]["reason"], "unreachable");

        let r = from_system_error("axgate", ServiceError::upstream("axgate", "ssh closed"));
        assert_eq!(r.status(), 502);
        let body = body_of(r).await;
        assert_eq!(body["error"]["code"], "UPSTREAM_ERROR");
        assert_eq!(body["error"]["details"]["system"], "axgate");
        assert_eq!(body["error"]["details"]["reason"], "unreachable");
    }

    #[actix_web::test]
    async fn an_ordinary_error_gets_no_system() {
        let r = from_system_error("harbor", ServiceError::NotFound("project x".into()));
        assert_eq!(r.status(), 404);
        assert!(body_of(r).await["error"]["details"].get("system").is_none());
    }

    #[actix_web::test]
    async fn an_upstream_403_is_forbidden_upstream() {
        let r = from_service_error(ServiceError::ForbiddenUpstream {
            source: "kubernetes".into(),
            message: "namespaces is forbidden".into(),
        });
        assert_eq!(r.status(), 403);
        let body = body_of(r).await;
        assert_eq!(body["error"]["code"], "FORBIDDEN_UPSTREAM");
        assert_eq!(body["error"]["details"]["system"], "kubernetes");
        assert_eq!(body["error"]["details"]["reason"], "forbidden");
    }

    #[test]
    fn error_mapping_conflict() {
        let r = from_service_error(ServiceError::Conflict("x".into()));
        assert_eq!(r.status(), 409);
    }
}
