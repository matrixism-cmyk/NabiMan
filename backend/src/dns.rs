use crate::models::ApiResponse;
use actix_web::{web, HttpResponse};
use serde::Serialize;
use std::time::Instant;

use crate::bounded_command::{deadline, OutputWithin};

#[derive(Serialize)]
pub struct DnsStatus {
    pub service: DnsServiceInfo,
    pub health: DnsHealthCheck,
    pub records: DnsRecordStats,
    pub users: DnsUserStats,
    pub metrics: Option<DnsMetrics>,
    pub recent_changes: Vec<DnsRecentChange>,
}

#[derive(Serialize)]
pub struct DnsServiceInfo {
    pub running: bool,
    pub pid: String,
    pub memory: String,
    pub uptime: String,
}

#[derive(Serialize)]
pub struct DnsHealthCheck {
    pub ok: bool,
    /// Whether a name to check is set (`NABIMAN_DNS_CHECK_DOMAIN`).
    pub configured: bool,
    pub response: String,
    pub response_ms: u64,
}

#[derive(Serialize)]
pub struct DnsRecordStats {
    pub total: u64,
    pub active: u64,
    pub domains: u64,
}

#[derive(Serialize)]
pub struct DnsUserStats {
    pub total: u64,
    pub active: u64,
    pub pending: u64,
    pub disabled: u64,
}

#[derive(Serialize)]
pub struct DnsMetrics {
    pub queries_total: String,
    pub cache_hits: String,
    pub cache_misses: String,
    pub cache_hit_ratio: String,
    pub responses_nxdomain: String,
    pub rate_limited: String,
    pub acl_denied: String,
}

#[derive(Serialize)]
pub struct DnsRecentChange {
    pub name: String,
    pub rtype: String,
    pub updated_at: String,
}

fn service_info() -> DnsServiceInfo {
    let running = std::process::Command::new("systemctl")
        .args(["is-active", "nabidns-auth"])
        .output_within(deadline::QUICK)
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "active")
        .unwrap_or(false);

    let show = std::process::Command::new("systemctl")
        .args([
            "show",
            "nabidns-auth",
            "-p",
            "MainPID,MemoryCurrent,ActiveEnterTimestamp",
        ])
        .output_within(deadline::QUICK)
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    let mut pid = String::new();
    let mut memory = String::new();
    let mut uptime = String::new();
    for line in show.lines() {
        if let Some(v) = line.strip_prefix("MainPID=") {
            pid = v.to_string();
        } else if let Some(v) = line.strip_prefix("MemoryCurrent=") {
            let bytes: u64 = v.parse().unwrap_or(0);
            memory = format_bytes(bytes);
        } else if let Some(v) = line.strip_prefix("ActiveEnterTimestamp=") {
            uptime = v.trim().to_string();
        }
    }
    DnsServiceInfo {
        running,
        pid,
        memory,
        uptime,
    }
}

fn format_bytes(b: u64) -> String {
    if b < 1024 {
        return format!("{} B", b);
    }
    if b < 1048576 {
        return format!("{:.1} KB", b as f64 / 1024.0);
    }
    if b < 1073741824 {
        return format!("{:.1} MB", b as f64 / 1048576.0);
    }
    format!("{:.1} GB", b as f64 / 1073741824.0)
}

/// Asks the local DNS server for `NABIMAN_DNS_CHECK_DOMAIN` and, when
/// `NABIMAN_DNS_CHECK_EXPECT` is set, whether the answer holds that address.
/// Nothing set: no check (`configured: false`).
fn health_check() -> DnsHealthCheck {
    let Some((domain, expect)) = crate::install_config::settings::dns_check() else {
        return DnsHealthCheck { ok: false, configured: false, response: String::new(), response_ms: 0 };
    };
    let start = Instant::now();
    let output = std::process::Command::new("dig")
        .args(["@127.0.0.1", &domain, "A", "+short", "+time=3"])
        .output_within(deadline::PROBE);
    let elapsed = start.elapsed().as_millis() as u64;
    match output {
        Ok(o) => {
            let resp = String::from_utf8_lossy(&o.stdout).trim().to_string();
            DnsHealthCheck { ok: answered(&resp, expect.as_deref()), configured: true, response: resp, response_ms: elapsed }
        }
        Err(e) => DnsHealthCheck { ok: false, configured: true, response: e.to_string(), response_ms: elapsed },
    }
}

/// Whether dig's `+short` answer is good: holds `expect`, or, with none, any address.
fn answered(resp: &str, expect: Option<&str>) -> bool {
    match expect {
        Some(want) => resp.lines().any(|l| l.trim() == want),
        None => resp.lines().any(|l| l.trim().parse::<std::net::IpAddr>().is_ok()),
    }
}

/// Statistics from the nabidns database; see `dns_db` for how it signs in.
fn mysql_query(sql: &str) -> String {
    crate::dns_db::query(sql)
}

fn record_stats() -> DnsRecordStats {
    let total: u64 = mysql_query("SELECT COUNT(*) FROM dns_records")
        .parse()
        .unwrap_or(0);
    let active: u64 = mysql_query("SELECT COUNT(*) FROM dns_records WHERE active=1")
        .parse()
        .unwrap_or(0);
    let domains: u64 = mysql_query("SELECT COUNT(DISTINCT name) FROM dns_records")
        .parse()
        .unwrap_or(0);
    DnsRecordStats {
        total,
        active,
        domains,
    }
}

fn user_stats() -> DnsUserStats {
    let total: u64 = mysql_query("SELECT COUNT(*) FROM nabidns_users")
        .parse()
        .unwrap_or(0);
    let active: u64 = mysql_query("SELECT COUNT(*) FROM nabidns_users WHERE status='active'")
        .parse()
        .unwrap_or(0);
    let pending: u64 = mysql_query("SELECT COUNT(*) FROM nabidns_users WHERE status='pending'")
        .parse()
        .unwrap_or(0);
    let disabled: u64 = mysql_query("SELECT COUNT(*) FROM nabidns_users WHERE status='disabled'")
        .parse()
        .unwrap_or(0);
    DnsUserStats {
        total,
        active,
        pending,
        disabled,
    }
}

fn read_metrics() -> Option<DnsMetrics> {
    let sock = "/run/nabidns/metrics.sock";
    if !std::path::Path::new(sock).exists() {
        return None;
    }
    let output = std::process::Command::new("socat")
        .args(["-", &format!("UNIX-CONNECT:{}", sock)])
        .output_within(deadline::QUICK)
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut m = DnsMetrics {
        queries_total: "0".into(),
        cache_hits: "0".into(),
        cache_misses: "0".into(),
        cache_hit_ratio: "0".into(),
        responses_nxdomain: "0".into(),
        rate_limited: "0".into(),
        acl_denied: "0".into(),
    };
    for line in text.lines() {
        let parts: Vec<&str> = line.splitn(2, '=').collect();
        if parts.len() != 2 {
            continue;
        }
        let (k, v) = (parts[0].trim(), parts[1].trim().to_string());
        match k {
            "queries_total" => m.queries_total = v,
            "cache_hits" => m.cache_hits = v,
            "cache_misses" => m.cache_misses = v,
            "cache_hit_ratio" => m.cache_hit_ratio = v,
            "responses_nxdomain" => m.responses_nxdomain = v,
            "rate_limited" => m.rate_limited = v,
            "acl_denied" => m.acl_denied = v,
            _ => {}
        }
    }
    Some(m)
}

fn recent_changes() -> Vec<DnsRecentChange> {
    let output = mysql_query(
        "SELECT name, rtype, updated_at FROM dns_records ORDER BY updated_at DESC LIMIT 10",
    );
    output
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 3 {
                let rtype_str = match parts[1] {
                    "1" => "A",
                    "2" => "NS",
                    "5" => "CNAME",
                    "6" => "SOA",
                    "15" => "MX",
                    "16" => "TXT",
                    "28" => "AAAA",
                    "33" => "SRV",
                    other => other,
                };
                Some(DnsRecentChange {
                    name: parts[0].to_string(),
                    rtype: rtype_str.to_string(),
                    updated_at: parts[2].to_string(),
                })
            } else {
                None
            }
        })
        .collect()
}

async fn dns_status() -> HttpResponse {
    // A dozen tool runs in a row: on the blocking pool, each bounded.
    let status = web::block(|| DnsStatus {
        service: service_info(),
        health: health_check(),
        records: record_stats(),
        users: user_stats(),
        metrics: read_metrics(),
        recent_changes: recent_changes(),
    });
    match status.await {
        Ok(status) => HttpResponse::Ok().json(ApiResponse::ok(status)),
        Err(_) => HttpResponse::Ok().json(ApiResponse::<()>::error("DNS status stopped unexpectedly")),
    }
}

static DNS: crate::availability::Probe = crate::availability::Probe::new("DNS service check");

/// Asked by every page load: see `availability`.
async fn dns_available() -> HttpResponse {
    DNS.respond(|| {
        let mut active = std::process::Command::new("systemctl");
        active.args(["is-active", "nabidns-auth"]);
        crate::availability::any_succeeds(vec![active])
    })
    .await
}

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/api/dns")
            .route("/available", web::get().to(dns_available))
            .route("/status", web::get().to(dns_status)),
    );
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_check_wants_the_expected_address_or_any() {
        assert!(super::answered("192.0.2.1\n", Some("192.0.2.1")));
        assert!(!super::answered("192.0.2.2\n", Some("192.0.2.1")));
        assert!(super::answered("cname.example.\n192.0.2.9", None));
        assert!(!super::answered("", None) && !super::answered(";; connection timed out", None));
        if std::env::var_os("NABIMAN_DNS_CHECK_DOMAIN").is_none() {
            let h = super::health_check();
            assert!(!h.configured && !h.ok, "no name set: no check");
        }
    }
}
