use super::super::dashboard_summary::summary;
use super::*;
use crate::mec::services::axgate_service::{AxgateHealth, AxgateService, SyncResult};
use crate::mec::services::unavailable::UnavailableService;
use crate::mec::services::{
    AxgateMock, HarborMock, KubeMock, RancherMock, ServiceError, ServiceResult,
};
use crate::models::mec::{CreateNatRuleRequest, NatRule, PublicIp, SecurityPolicy, VpnSession};
use async_trait::async_trait;
use std::sync::Arc;

/// An AXGATE that is configured but does not answer.
struct DownAxgate;

fn down<T>() -> ServiceResult<T> {
    Err(ServiceError::upstream("axgate", "ssh: connection timed out"))
}

#[async_trait]
impl AxgateService for DownAxgate {
    async fn list_public_ips(&self) -> ServiceResult<Vec<PublicIp>> {
        down()
    }
    async fn list_nat_rules(&self) -> ServiceResult<Vec<NatRule>> {
        down()
    }
    async fn add_nat_rule(&self, _req: &CreateNatRuleRequest) -> ServiceResult<NatRule> {
        down()
    }
    async fn delete_nat_rule(&self, _id: &str) -> ServiceResult<()> {
        down()
    }
    async fn toggle_nat_rule(&self, _id: &str, _enabled: bool) -> ServiceResult<()> {
        down()
    }
    async fn list_security_policies(&self) -> ServiceResult<Vec<SecurityPolicy>> {
        down()
    }
    async fn sync_running_config(&self) -> ServiceResult<SyncResult> {
        down()
    }
    async fn health_check(&self) -> ServiceResult<AxgateHealth> {
        down()
    }
    async fn list_vpn_sessions(&self) -> ServiceResult<Vec<VpnSession>> {
        down()
    }
}

fn not_configured(system: &'static str) -> UnavailableService {
    UnavailableService::new(system, "configure it")
}

/// The demo cluster with every outside system connected; tests take one away.
fn bundle() -> ServiceBundle {
    ServiceBundle {
        kube: Arc::new(KubeMock::new()),
        rancher: Arc::new(RancherMock::new()),
        axgate: Arc::new(AxgateMock::new()),
        harbor: Arc::new(HarborMock::new()),
    }
}

fn state(services: ServiceBundle) -> web::Data<MecState> {
    let db = crate::mec::db::open_in_memory().expect("in-memory db");
    web::Data::new(MecState::new(db, services))
}

async fn answer(services: ServiceBundle) -> (u16, serde_json::Value) {
    let r = summary(state(services)).await;
    let status = r.status().as_u16();
    let bytes = actix_web::body::to_bytes(r.into_body()).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[actix_web::test]
async fn everything_connected_has_every_number_and_nothing_missing() {
    let (status, body) = answer(bundle()).await;
    assert_eq!(status, 200);
    let d = &body["data"];
    assert!(d["nodes"]["total"].as_u64().unwrap() > 0);
    assert!(d["firewall"]["nat_rules"].is_u64());
    assert!(d["firewall"]["security_policies"].is_u64());
    assert!(d["network"]["public_ips_assigned"].is_u64());
    assert_eq!(d["unavailable"], serde_json::json!([]));
}

#[actix_web::test]
async fn axgate_not_configured_leaves_its_numbers_null_and_says_why() {
    let (status, body) = answer(ServiceBundle {
        axgate: Arc::new(not_configured("axgate")),
        ..bundle()
    })
    .await;
    assert_eq!(status, 200);
    let d = &body["data"];
    // Everything Kubernetes answers for is there.
    assert!(d["nodes"]["total"].as_u64().unwrap() > 0);
    assert!(d["gpu"]["total_slots"].is_u64());
    assert!(d["network"]["lb_services"].is_u64());
    assert!(d["tenants"]["total"].is_u64());
    // AXGATE's are null, not zero.
    assert!(d["firewall"]["nat_rules"].is_null());
    assert!(d["firewall"]["security_policies"].is_null());
    assert!(d["network"]["public_ips_assigned"].is_null());
    assert_eq!(
        d["unavailable"],
        serde_json::json!([{
            "system": "axgate",
            "reason": "not_configured",
            "message": "unavailable: axgate: configure it",
        }])
    );
}

#[actix_web::test]
async fn axgate_erroring_is_unreachable_and_listed_once() {
    let (status, body) = answer(ServiceBundle {
        axgate: Arc::new(DownAxgate),
        ..bundle()
    })
    .await;
    assert_eq!(status, 200);
    let missing = body["data"]["unavailable"].as_array().unwrap();
    assert_eq!(missing.len(), 1);
    assert_eq!(missing[0]["system"], "axgate");
    assert_eq!(missing[0]["reason"], "unreachable");
    assert!(missing[0]["message"].as_str().unwrap().contains("timed out"));
    assert!(body["data"]["firewall"]["nat_rules"].is_null());
}

#[actix_web::test]
async fn rancher_and_harbor_missing_do_not_touch_the_summary() {
    let (status, body) = answer(ServiceBundle {
        rancher: Arc::new(not_configured("rancher")),
        harbor: Arc::new(not_configured("harbor")),
        ..bundle()
    })
    .await;
    assert_eq!(status, 200);
    assert_eq!(body["data"]["unavailable"], serde_json::json!([]));
    assert!(body["data"]["firewall"]["nat_rules"].is_u64());
}

#[actix_web::test]
async fn kubernetes_down_is_an_error_that_names_kubernetes() {
    let (status, body) = answer(ServiceBundle {
        kube: Arc::new(not_configured("kubernetes")),
        ..bundle()
    })
    .await;
    assert_eq!(status, 503);
    assert!(body["data"].is_null());
    assert_eq!(body["error"]["code"], "UNAVAILABLE");
    assert_eq!(body["error"]["details"]["system"], "kubernetes");
    assert_eq!(body["error"]["details"]["reason"], "not_configured");
}

#[actix_web::test]
async fn the_live_snapshot_survives_axgate_and_lists_it() {
    let snap = build_live(&ServiceBundle {
        axgate: Arc::new(not_configured("axgate")),
        ..bundle()
    })
    .await
    .unwrap();
    assert!(!snap.nodes.is_empty());
    assert!(snap.vpn_sessions.is_empty());
    assert_eq!(snap.unavailable.len(), 1);
    assert_eq!(snap.unavailable[0].system, "axgate");
    assert_eq!(snap.unavailable[0].reason, "not_configured");
    // With everything connected nothing is listed.
    assert!(build_live(&bundle()).await.unwrap().unavailable.is_empty());
    // Without Kubernetes there is no snapshot at all.
    let down = build_live(&ServiceBundle {
        kube: Arc::new(not_configured("kubernetes")),
        ..bundle()
    })
    .await;
    assert!(matches!(down, Err(ServiceError::NotConfigured { .. })));
}

#[test]
fn a_missing_part_is_empty_and_named_by_the_caller_once() {
    let mut missing = Vec::new();
    let refused: ServiceResult<Vec<u32>> = Err(ServiceError::ForbiddenUpstream {
        source: "kubernetes".into(),
        message: "nodes.metrics.k8s.io is forbidden".into(),
    });
    assert!(or_missing(refused, METRICS, &mut missing).is_empty());
    let gone: ServiceResult<Vec<u32>> = Err(ServiceError::upstream("kubernetes", "404"));
    assert!(or_missing(gone, METRICS, &mut missing).is_empty());
    assert_eq!(missing.len(), 1);
    assert_eq!(missing[0].system, "metrics-server");
    assert_eq!(missing[0].reason, "forbidden");
    // A part that answered is passed through and adds nothing.
    assert_eq!(or_missing(Ok(vec![7u32]), "axgate", &mut missing), vec![7]);
    assert_eq!(missing.len(), 1);
}
