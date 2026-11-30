use super::*;
use crate::mec::services::unavailable::UnavailableService;
use crate::mec::services::{AxgateMock, HarborMock, ServiceBundle, ServiceResult};
use std::sync::Arc;

fn state(services: ServiceBundle) -> web::Data<MecState> {
    let db = crate::mec::db::open_in_memory().expect("in-memory db");
    web::Data::new(MecState::new(db, services))
}

async fn answer(state: web::Data<MecState>) -> serde_json::Value {
    answer_for(state, None).await
}

async fn answer_for(state: web::Data<MecState>, scope: Option<&str>) -> serde_json::Value {
    let scope = web::Query(Scope {
        scope: scope.map(String::from),
    });
    let r = summary(state, scope).await;
    assert_eq!(r.status(), 200);
    let bytes = actix_web::body::to_bytes(r.into_body()).await.unwrap();
    serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["data"].take()
}

#[actix_web::test]
async fn a_connection_that_may_write_says_so() {
    let d = answer(state(ServiceBundle::mocks())).await;
    assert_eq!(d["kubernetes"]["connected"], true);
    assert_eq!(d["kubernetes"]["can_write"], true);
    assert!(d["kubernetes"]["reason"].is_null());
    // Only the Kubernetes part carries it.
    assert!(d["rancher"].get("can_write").is_none());
}

#[actix_web::test]
async fn a_read_only_answer_is_shown_from_memory_without_asking_again() {
    let state = state(ServiceBundle::mocks());
    // The cluster said no a moment ago; the demo cluster would now say yes.
    let denied: ServiceResult<bool> = Ok(false);
    assert_eq!(state.write_access.get(|| async { denied }).await, Some(false));
    let d = answer(state).await;
    assert_eq!(d["kubernetes"]["connected"], true);
    assert_eq!(d["kubernetes"]["can_write"], false);
}

#[actix_web::test]
async fn unconfigured_systems_say_not_configured_and_write_access_is_unknown() {
    let d = answer(state(ServiceBundle {
        kube: Arc::new(UnavailableService::new("kubernetes", "check kubeconfig")),
        rancher: Arc::new(UnavailableService::new("rancher", "configure URL and token")),
        axgate: Arc::new(AxgateMock::new()),
        harbor: Arc::new(HarborMock::new()),
    }))
    .await;
    assert_eq!(d["kubernetes"]["connected"], false);
    assert_eq!(d["kubernetes"]["reason"], "not_configured");
    assert!(d["kubernetes"]["can_write"].is_null());
    assert_eq!(d["rancher"]["connected"], false);
    assert_eq!(d["rancher"]["reason"], "not_configured");
    assert_eq!(d["rancher"]["error"], "unavailable: rancher: configure URL and token");
    assert_eq!(d["axgate"]["connected"], true);
    assert!(d["axgate"]["reason"].is_null());
}

#[actix_web::test]
async fn asked_about_kubernetes_alone_the_outside_systems_are_left_alone() {
    let d = answer_for(state(ServiceBundle::mocks()), Some("kubernetes")).await;
    assert_eq!(d["kubernetes"]["connected"], true);
    assert_eq!(d["kubernetes"]["can_write"], true);
    assert!(d["rancher"].is_null());
    assert!(d["axgate"].is_null());
    assert!(d["harbor"].is_null());
    // Any other scope is the full summary.
    let d = answer_for(state(ServiceBundle::mocks()), Some("all")).await;
    assert_eq!(d["axgate"]["connected"], true);
}

#[actix_web::test]
async fn a_read_only_firewall_says_so_with_and_without_asking_it() {
    use crate::mec::services::axgate_real::{AxgateReal, AxgateRealConfig};
    let services = || ServiceBundle {
        // Nothing listens here and no host key is trusted: it is never reached.
        axgate: Arc::new(AxgateReal::new(AxgateRealConfig {
            host: "127.0.0.1".into(),
            port: 1,
            username: "test".into(),
            password: "test".into(),
            timeout_secs: 1,
            host_key_sha256: String::new(),
            legacy_until: None,
            read_only: true,
        })),
        ..ServiceBundle::mocks()
    };
    let d = answer_for(state(services()), Some("kubernetes")).await;
    assert!(d["axgate"].is_null());
    assert_eq!(d["axgate_read_only"], true);
    let d = answer(state(services())).await;
    assert_eq!(d["axgate"]["read_only"], true);
    assert_eq!(d["axgate"]["connected"], false);
    assert_eq!(d["axgate_read_only"], true);
    // An ordinary connection, and one that is not set up, are not read-only.
    let d = answer(state(ServiceBundle::mocks())).await;
    assert_eq!(d["axgate"]["read_only"], false);
    assert_eq!(d["axgate_read_only"], false);
}
