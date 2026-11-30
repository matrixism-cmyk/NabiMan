use super::util::ok_response;
use crate::lock_safe::LockExt;
use crate::mec::services::ServiceError;
use crate::mec::MecState;
use actix_web::{web, HttpResponse};
use serde::Serialize;

#[derive(Serialize)]
pub struct HealthSummary {
    pub kubernetes: KubeEntry,
    /// `null` for the three outside systems when only Kubernetes was asked
    /// (`?scope=kubernetes`).
    pub rancher: Option<HealthEntry>,
    pub axgate: Option<AxgateEntry>,
    pub harbor: Option<HealthEntry>,
    /// The AXGATE connection is set to only look (`NABIMAN_MEC_AXGATE_READ_ONLY`).
    /// Here as well as in `axgate.read_only`, so it is known under
    /// `?scope=kubernetes`, without a login to the firewall.
    pub axgate_read_only: bool,
    pub mode: String,
    /// The shared dashboard poller: whether it is failing, and the last error.
    pub dashboard_poll: crate::observability::damp::Status,
}

#[derive(Serialize)]
pub struct HealthEntry {
    pub connected: bool,
    pub endpoint: String,
    pub latency_ms: Option<u64>,
    pub error: Option<String>,
    /// Why it is not connected: `not_configured` | `unreachable` | `forbidden`.
    /// `null` while connected.
    pub reason: Option<String>,
}

#[derive(Serialize)]
pub struct AxgateEntry {
    #[serde(flatten)]
    pub entry: HealthEntry,
    /// Changes to the firewall are refused by this install's own setting.
    pub read_only: bool,
}

#[derive(Serialize)]
pub struct KubeEntry {
    #[serde(flatten)]
    pub entry: HealthEntry,
    /// May this connection change the cluster? `false` for a read-only
    /// account, `null` when it could not be asked (or nothing is connected).
    pub can_write: Option<bool>,
}

/// `?scope=kubernetes` asks the cluster alone. Every MEC page reads that to
/// learn whether the connection is read-only, and must not open an SSH session
/// to the firewall (or call Rancher and Harbor) each time it does.
#[derive(Debug, Default, serde::Deserialize)]
pub struct Scope {
    #[serde(default)]
    pub scope: Option<String>,
}

pub async fn summary(state: web::Data<MecState>, query: web::Query<Scope>) -> HttpResponse {
    let services = &state.services;
    let (kube, others) = if query.scope.as_deref() == Some("kubernetes") {
        (services.kube.health_check().await, None)
    } else {
        let (kube, rancher, axgate, harbor) = tokio::join!(
            services.kube.health_check(),
            services.rancher.health_check(),
            services.axgate.health_check(),
            services.harbor.health_check(),
        );
        (kube, Some((rancher, axgate, harbor)))
    };
    let (rancher, axgate, harbor) = match others {
        Some((rancher, axgate, harbor)) => (
            Some(
                rancher
                    .map(|h| connected_entry(h.connected, h.endpoint, h.latency_ms, h.error))
                    .unwrap_or_else(|e| error_entry("rancher", &e)),
            ),
            Some(AxgateEntry {
                entry: axgate
                    .map(|h| connected_entry(h.connected, h.endpoint, h.latency_ms, h.error))
                    .unwrap_or_else(|e| error_entry("axgate", &e)),
                read_only: services.axgate.read_only(),
            }),
            Some(
                harbor
                    .map(|h| connected_entry(h.connected, h.endpoint, h.latency_ms, h.error))
                    .unwrap_or_else(|e| error_entry("harbor", &e)),
            ),
        ),
        None => (None, None, None),
    };

    let kubernetes = kube
        .map(|h| connected_entry(h.connected, h.endpoint, h.latency_ms, h.error))
        .unwrap_or_else(|e| error_entry("kubernetes", &e));
    // Asked only of a cluster that answers; remembered for a few minutes.
    let can_write = if kubernetes.connected {
        let kube = state.services.kube.clone();
        state
            .write_access
            .get(|| async move { kube.can_write().await })
            .await
    } else {
        None
    };

    let summary = HealthSummary {
        kubernetes: KubeEntry {
            entry: kubernetes,
            can_write,
        },
        rancher,
        axgate,
        harbor,
        axgate_read_only: services.axgate.read_only(),
        mode: std::env::var("NABIMAN_MEC_MODE").unwrap_or_else(|_| "auto".into()),
        dashboard_poll: state.dashboard_poll.lock_safe().status(),
    };

    ok_response(summary)
}

fn connected_entry(
    connected: bool,
    endpoint: String,
    latency_ms: Option<u64>,
    error: Option<String>,
) -> HealthEntry {
    HealthEntry {
        reason: (!connected).then(|| "unreachable".to_string()),
        connected,
        endpoint,
        latency_ms,
        error,
    }
}

fn error_entry(system: &str, err: &ServiceError) -> HealthEntry {
    HealthEntry {
        connected: false,
        endpoint: "-".into(),
        latency_ms: None,
        error: Some(err.to_string()),
        reason: Some(
            err.outage_of(system)
                .map_or_else(|| "unreachable".into(), |p| p.reason),
        ),
    }
}

#[cfg(test)]
#[path = "health_tests.rs"]
mod tests;
