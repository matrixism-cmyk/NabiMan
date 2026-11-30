use super::*;
use super::*;

#[tokio::test]
async fn expired_legacy_exception_cannot_serve_cached_configuration() {
    let key = russh::keys::PrivateKey::random(&mut rand10::rng(), russh::keys::Algorithm::Ed25519).unwrap();
    let service = AxgateReal::new(AxgateRealConfig {
        host: "127.0.0.1".into(),
        port: 1,
        username: "test".into(),
        password: "test".into(),
        timeout_secs: 1,
        host_key_sha256: key.public_key().fingerprint(russh::keys::HashAlg::Sha256).to_string(),
        legacy_until: Some((Utc::now() - chrono::Duration::seconds(1)).to_rfc3339()),
        read_only: false,
    });
    *service.cache.lock().unwrap() = AxgateCache {
        running_config: Some("previous configuration".into()),
        cached_at: Some(std::time::Instant::now()),
    };
    let err = service.fetch_config().await.unwrap_err();
    assert!(err.to_string().contains("expired"));
}

/// A firewall that is set up read-only, at an address nothing listens on and
/// with no trusted host key: any attempt to connect fails with its own error.
fn read_only_service() -> AxgateReal {
    AxgateReal::new(AxgateRealConfig {
        host: "127.0.0.1".into(),
        port: 1,
        username: "test".into(),
        password: "test".into(),
        timeout_secs: 1,
        host_key_sha256: String::new(),
        legacy_until: None,
        read_only: true,
    })
}

fn nat_request() -> CreateNatRuleRequest {
    serde_json::from_value(serde_json::json!({
        "public_ip": "192.0.2.20",
        "private_ip": "10.0.0.20",
        "protocol": "tcp",
        "ports": [443],
        "label": "test",
    }))
    .unwrap()
}

fn assert_refused<T: std::fmt::Debug>(result: ServiceResult<T>) {
    let err = result.unwrap_err();
    // Not the host-key or connect error an SSH attempt would have produced.
    assert!(
        matches!(&err, ServiceError::ForbiddenUpstream { source, .. } if source == "axgate"),
        "{err}"
    );
    assert_eq!(err.code(), "FORBIDDEN_UPSTREAM");
    assert_eq!(err.http_status(), 403);
    assert_eq!(err.outage(), Some(("axgate", "forbidden")));
    assert!(err.to_string().contains("NABIMAN_MEC_AXGATE_READ_ONLY"));
}

#[tokio::test]
async fn a_read_only_firewall_refuses_every_change_before_connecting() {
    let service = read_only_service();
    assert!(service.read_only());
    assert_refused(service.add_nat_rule(&nat_request()).await);
    assert_refused(service.delete_nat_rule("nat-10").await);
    assert_refused(service.toggle_nat_rule("nat-10", false).await);
    assert_refused(service.toggle_nat_rule("nat-10", true).await);
}

#[tokio::test]
async fn reading_is_not_refused_by_the_switch() {
    // It goes on to connect, and fails on the untrusted host key instead.
    let err = read_only_service().list_nat_rules().await.unwrap_err();
    assert!(!matches!(err, ServiceError::ForbiddenUpstream { .. }), "{err}");
    let err = read_only_service().sync_running_config().await.unwrap_err();
    assert!(!matches!(err, ServiceError::ForbiddenUpstream { .. }), "{err}");
}

#[test]
fn the_switch_is_on_only_for_a_clear_yes() {
    for on in ["1", "true", "TRUE", "yes", "on", " true "] {
        assert!(read_only_value(Some(on)), "{on}");
    }
    for off in ["", "0", "false", "no", "off", "readonly"] {
        assert!(!read_only_value(Some(off)), "{off}");
    }
    assert!(!read_only_value(None));
}
