//! The MEC dashboard's counts. Kubernetes is the one source it cannot do
//! without; what AXGATE would add is left empty when AXGATE is not connected,
//! and the answer says so in `unavailable`.

use super::dashboard::or_missing;
use super::util::{from_service_error, ok_response};
use crate::mec::services::{ServiceResult, UnavailablePart};
use crate::mec::MecState;
use crate::models::mec::{NodeStatus, PublicIpStatus, TenantStatus};
use actix_web::{web, HttpResponse};
use serde::Serialize;

pub async fn summary(state: web::Data<MecState>) -> HttpResponse {
    match build_summary(&state).await {
        Ok(s) => ok_response(s),
        Err(e) => from_service_error(e),
    }
}

#[derive(Serialize)]
pub struct DashboardSummary {
    pub tenants: TenantStats,
    pub nodes: NodeStats,
    pub gpu: GpuStats,
    pub network: NetworkStats,
    pub firewall: FirewallStats,
    /// The systems whose numbers are missing (`null`) above, and why.
    pub unavailable: Vec<UnavailablePart>,
}

#[derive(Serialize)]
pub struct TenantStats {
    pub active: u32,
    pub total: u32,
}

#[derive(Serialize)]
pub struct NodeStats {
    pub ready: u32,
    pub total: u32,
}

#[derive(Serialize)]
pub struct GpuStats {
    pub total_slots: u32,
    pub allocated_slots: u32,
    pub available_slots: u32,
}

#[derive(Serialize)]
pub struct NetworkStats {
    pub lb_services: u32,
    /// From AXGATE; `null` when it is not connected.
    pub public_ips_assigned: Option<u32>,
}

/// From AXGATE; both `null` when it is not connected.
#[derive(Serialize)]
pub struct FirewallStats {
    pub nat_rules: Option<u32>,
    pub security_policies: Option<u32>,
}

/// AXGATE's three counts, or none of them: one failed read leaves all three
/// out rather than showing a half-read firewall.
async fn firewall_counts(state: &MecState) -> ServiceResult<Option<(u32, u32, u32)>> {
    let axgate = &state.services.axgate;
    let ips = axgate.list_public_ips().await?;
    let nat = axgate.list_nat_rules().await?;
    let policies = axgate.list_security_policies().await?;
    let assigned = ips
        .iter()
        .filter(|p| {
            matches!(
                p.status,
                PublicIpStatus::Assigned | PublicIpStatus::SystemReserved
            )
        })
        .count() as u32;
    Ok(Some((assigned, nat.len() as u32, policies.len() as u32)))
}

pub(super) async fn build_summary(state: &MecState) -> ServiceResult<DashboardSummary> {
    // Kubernetes not answering is an error for the whole summary.
    let nodes = state.services.kube.list_nodes().await?;
    let lb = state.services.kube.list_lb_services(None).await?;

    let ready = nodes
        .iter()
        .filter(|n| matches!(n.status, NodeStatus::Ready))
        .count() as u32;
    let gpu_slots: u32 = nodes
        .iter()
        .filter_map(|n| n.gpu_info.as_ref().map(|g| g.total_slots))
        .sum();
    let allocated_slots: u32 = nodes
        .iter()
        .filter(|n| n.current_tenant.is_some())
        .filter_map(|n| n.gpu_info.as_ref().map(|g| g.total_slots))
        .sum();

    let mut unavailable = Vec::new();
    let firewall = or_missing(firewall_counts(state).await, "axgate", &mut unavailable);

    let tenants = state.tenants.list().unwrap_or_default();
    let active = tenants
        .iter()
        .filter(|t| matches!(t.status, TenantStatus::Active))
        .count() as u32;

    Ok(DashboardSummary {
        tenants: TenantStats {
            active,
            total: tenants.len() as u32,
        },
        nodes: NodeStats {
            ready,
            total: nodes.len() as u32,
        },
        gpu: GpuStats {
            total_slots: gpu_slots,
            allocated_slots,
            available_slots: gpu_slots.saturating_sub(allocated_slots),
        },
        network: NetworkStats {
            lb_services: lb.len() as u32,
            public_ips_assigned: firewall.map(|f| f.0),
        },
        firewall: FirewallStats {
            nat_rules: firewall.map(|f| f.1),
            security_policies: firewall.map(|f| f.2),
        },
        unavailable,
    })
}
