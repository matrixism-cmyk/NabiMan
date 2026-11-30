use super::util::{from_service_error, ok_response};
use crate::mec::services::{ServiceBundle, UnavailablePart};
use crate::mec::MecState;
use crate::models::mec::{ClusterHealth, ClusterUsage, LiveSnapshot, NodeMetrics, NodeStatus};
use actix_web::{web, HttpResponse};
use std::collections::HashMap;

pub use super::dashboard_summary::summary;

pub async fn activity(state: web::Data<MecState>) -> HttpResponse {
    match state.audit_store.count_recent(10) {
        Ok(logs) => super::util::list_response(logs),
        Err(e) => from_service_error(e.into()),
    }
}

pub async fn live(state: web::Data<MecState>) -> HttpResponse {
    match build_live(&state.services).await {
        Ok(s) => ok_response(s),
        Err(e) => from_service_error(e),
    }
}

pub async fn build_live(
    services: &ServiceBundle,
) -> crate::mec::services::ServiceResult<LiveSnapshot> {
    // Node inventory (authoritative status + GPU slots) merged with metrics-server
    // usage, so NotReady/DOWN nodes — which metrics-server omits — still appear.
    let inventory = services.kube.list_nodes().await?;
    // What is missing from this snapshot because its source is not connected.
    let mut unavailable = Vec::new();
    // Usage comes from metrics-server, an add-on: without it the wall still
    // shows the nodes, pods and events the cluster itself answers for.
    let metrics = or_missing(
        services.kube.node_metrics().await,
        METRICS,
        &mut unavailable,
    );
    let pods = services.kube.pod_phase_summary().await?;
    let mut tenants = or_missing(
        services.kube.tenant_usage().await,
        METRICS,
        &mut unavailable,
    );
    tenants.truncate(12);
    let events = services.kube.list_events(25).await?;

    // Real GPU utilization%, if a dcgm-exporter is wired up (else empty → the
    // gpu_usage_percent stays None and the UI shows its honest placeholder).
    let gpu_util = crate::mec::services::gpu_dcgm::node_gpu_util().await;

    let mut by_name: HashMap<String, NodeMetrics> =
        metrics.into_iter().map(|m| (m.name.clone(), m)).collect();
    let nodes: Vec<NodeMetrics> = inventory
        .iter()
        .map(|inv| {
            let status = match inv.status {
                NodeStatus::Ready => "Ready",
                NodeStatus::NotReady => "NotReady",
                NodeStatus::Unknown => "Unknown",
            };
            let mut nm = by_name.remove(&inv.name).unwrap_or_else(|| NodeMetrics {
                name: inv.name.clone(),
                status: String::new(),
                cpu_usage_millicores: 0,
                cpu_capacity_millicores: 0,
                memory_usage_bytes: 0,
                memory_capacity_bytes: 0,
                cpu_usage_percent: 0.0,
                memory_usage_percent: 0.0,
                gpu_usage_percent: None,
            });
            nm.status = status.to_string();
            if let Some(util) = gpu_util.get(&inv.name) {
                nm.gpu_usage_percent = Some(*util);
            }
            nm
        })
        .collect();

    let health = ClusterHealth {
        nodes_total: inventory.len() as u32,
        nodes_ready: inventory
            .iter()
            .filter(|n| matches!(n.status, NodeStatus::Ready))
            .count() as u32,
        gpu_total_slots: inventory
            .iter()
            .filter_map(|n| n.gpu_info.as_ref().map(|g| g.total_slots))
            .sum(),
        gpu_allocated_slots: inventory
            .iter()
            .filter(|n| n.current_tenant.is_some())
            .filter_map(|n| n.gpu_info.as_ref().map(|g| g.total_slots))
            .sum(),
        gpu_available_slots: 0,
        kubeconfig_days: crate::mec::services::kubeconfig_expiry::days_until_expiry_from_env(),
    };
    let health = ClusterHealth {
        gpu_available_slots: health
            .gpu_total_slots
            .saturating_sub(health.gpu_allocated_slots),
        ..health
    };

    let mut cluster = ClusterUsage {
        node_count: nodes.len() as u32,
        ..Default::default()
    };
    for n in &nodes {
        cluster.cpu_used_millicores += n.cpu_usage_millicores;
        cluster.cpu_capacity_millicores += n.cpu_capacity_millicores;
        cluster.memory_used_bytes += n.memory_usage_bytes;
        cluster.memory_capacity_bytes += n.memory_capacity_bytes;
    }
    let pct = |u: u64, c: u64| {
        if c == 0 {
            0.0
        } else {
            (u as f64 / c as f64 * 100.0) as f32
        }
    };
    cluster.cpu_percent = pct(cluster.cpu_used_millicores, cluster.cpu_capacity_millicores);
    cluster.memory_percent = pct(cluster.memory_used_bytes, cluster.memory_capacity_bytes);

    // VPN sessions are best-effort: an AXGATE outage must not sink the whole
    // wall, so a failure degrades to an empty list (honest placeholder).
    let vpn_sessions = or_missing(
        services.axgate.list_vpn_sessions().await,
        "axgate",
        &mut unavailable,
    );

    Ok(LiveSnapshot {
        cluster,
        health,
        nodes,
        pods,
        tenants,
        events,
        vpn_sessions,
        unavailable,
    })
}

/// The name the snapshot gives metrics-server in its `unavailable` list.
pub const METRICS: &str = "metrics-server";

/// A part that may be missing: its value, or — when its source is away — the
/// empty value and one line in `missing` saying which system and why (once per
/// system). Kubernetes itself not answering is not a missing part: the callers
/// ask it for the node list first and fail on that.
pub fn or_missing<T: Default>(
    result: crate::mec::services::ServiceResult<T>,
    system: &str,
    missing: &mut Vec<UnavailablePart>,
) -> T {
    match result {
        Ok(v) => v,
        Err(e) => {
            if !missing.iter().any(|m| m.system == system) {
                // Named by the caller: metrics-server answers through the
                // Kubernetes API, and its absence is not Kubernetes' own.
                missing.push(UnavailablePart {
                    system: system.to_string(),
                    reason: e
                        .outage_of(system)
                        .map_or_else(|| "unreachable".into(), |p| p.reason),
                    message: e.to_string(),
                });
            }
            T::default()
        }
    }
}

#[cfg(test)]
#[path = "dashboard_tests.rs"]
mod tests;
