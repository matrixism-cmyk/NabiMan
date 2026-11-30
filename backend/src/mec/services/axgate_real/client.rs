use super::session::AxgateSession;
use crate::mec::services::axgate_service::{AxgateHealth, AxgateService, SyncResult};
use crate::mec::services::{ServiceError, ServiceResult};
use crate::models::mec::{CreateNatRuleRequest, NatRule, PublicIp, SecurityPolicy};
use async_trait::async_trait;
use chrono::Utc;
use std::sync::Mutex;
use std::time::Duration;

pub struct AxgateRealConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub timeout_secs: u64,
    pub host_key_sha256: String,
    pub legacy_until: Option<String>,
    /// `NABIMAN_MEC_AXGATE_READ_ONLY`: only ever look at the firewall. Nothing
    /// that changes its configuration is sent, whatever the account may do.
    pub read_only: bool,
}

/// How the read-only switch is written: `1`, `true`, `yes`, `on` (any case).
pub fn read_only_value(value: Option<&str>) -> bool {
    matches!(
        value.map(|v| v.trim().to_ascii_lowercase()).as_deref(),
        Some("1" | "true" | "yes" | "on")
    )
}

/// The refusal every change gets on a read-only connection.
pub fn read_only_refusal() -> ServiceError {
    ServiceError::ForbiddenUpstream {
        source: "axgate".into(),
        message: "AXGATE is connected read-only (NABIMAN_MEC_AXGATE_READ_ONLY); no change was sent"
            .into(),
    }
}

impl AxgateRealConfig {
    pub fn from_env() -> Option<Self> {
        let host = std::env::var("NABIMAN_MEC_AXGATE_HOST").ok()?;
        let username = std::env::var("NABIMAN_MEC_AXGATE_USER").ok()?;
        let password = std::env::var("NABIMAN_MEC_AXGATE_PASSWORD").ok()?;
        let port = std::env::var("NABIMAN_MEC_AXGATE_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(2222);
        let timeout_secs = std::env::var("NABIMAN_MEC_AXGATE_TIMEOUT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(30);
        Some(Self {
            host,
            port,
            username,
            password,
            timeout_secs,
            host_key_sha256: std::env::var("NABIMAN_MEC_AXGATE_HOST_KEY_SHA256")
                .unwrap_or_default(),
            legacy_until: std::env::var("NABIMAN_MEC_AXGATE_LEGACY_UNTIL").ok(),
            read_only: read_only_value(
                std::env::var("NABIMAN_MEC_AXGATE_READ_ONLY").ok().as_deref(),
            ),
        })
    }
}

pub struct AxgateReal {
    config: AxgateRealConfig,
    cache: Mutex<AxgateCache>,
}

#[derive(Default)]
struct AxgateCache {
    running_config: Option<String>,
    cached_at: Option<std::time::Instant>,
}

const CACHE_TTL: Duration = Duration::from_secs(300);

impl AxgateReal {
    pub fn new(config: AxgateRealConfig) -> Self {
        Self {
            config,
            cache: Mutex::new(AxgateCache::default()),
        }
    }

    pub(super) async fn fetch_config(&self) -> ServiceResult<String> {
        super::host_trust::HostTrust::parse(
            &self.config.host_key_sha256,
            self.config.legacy_until.as_deref(),
            Utc::now(),
        )?;
        let now = std::time::Instant::now();
        if let Some(config) = self.cached_config(now) {
            return Ok(config);
        }
        let cfg = AxgateSession::connect(&self.config)
            .await?
            .fetch_running_config()
            .await?;
        self.cache.lock().unwrap().running_config = Some(cfg.clone());
        self.cache.lock().unwrap().cached_at = Some(now);
        Ok(cfg)
    }

    fn cached_config(&self, now: std::time::Instant) -> Option<String> {
        let cache = self.cache.lock().unwrap();
        cache
            .cached_at
            .filter(|t| now.duration_since(*t) < CACHE_TTL)
            .and(cache.running_config.clone())
    }

    fn invalidate_cache(&self) {
        let mut cache = self.cache.lock().unwrap();
        cache.running_config = None;
        cache.cached_at = None;
    }

    pub(super) fn config(&self) -> &AxgateRealConfig {
        &self.config
    }

    /// Before any change: refused here, before an SSH session is opened.
    fn writable(&self) -> ServiceResult<()> {
        if self.config.read_only {
            return Err(read_only_refusal());
        }
        Ok(())
    }
}

#[async_trait]
impl AxgateService for AxgateReal {
    async fn list_public_ips(&self) -> ServiceResult<Vec<PublicIp>> {
        let cfg = self.fetch_config().await?;
        let cleaned = super::preprocess::clean(&cfg);
        Ok(super::parser::parse_public_ips(&cleaned))
    }

    async fn list_nat_rules(&self) -> ServiceResult<Vec<NatRule>> {
        let cfg = self.fetch_config().await?;
        let cleaned = super::preprocess::clean(&cfg);
        let rules = super::parser::parse_nat_rules(&cleaned);
        if std::env::var("NABIMAN_MEC_AXGATE_DEBUG").is_ok() {
            log_info!("mec.axgate", "config parsed", raw_len = cfg.len(), cleaned_len = cleaned.len(), rules = rules.len());
        }
        if std::env::var("NABIMAN_MEC_AXGATE_DUMP_CONFIG").is_ok() {
            let path = "/tmp/axgate-running-config.txt";
            let _ = std::fs::write(path, &cleaned);
            log_info!("mec.axgate", "cleaned config written", path = path);
        }
        Ok(rules)
    }

    async fn add_nat_rule(&self, req: &CreateNatRuleRequest) -> ServiceResult<NatRule> {
        self.writable()?;
        let rule = super::ops::add_nat_rule(self, req).await?;
        self.invalidate_cache();
        Ok(rule)
    }

    async fn delete_nat_rule(&self, id: &str) -> ServiceResult<()> {
        self.writable()?;
        super::ops::delete_nat_rule(self, id).await?;
        self.invalidate_cache();
        Ok(())
    }

    async fn toggle_nat_rule(&self, id: &str, enabled: bool) -> ServiceResult<()> {
        self.writable()?;
        super::ops::toggle_nat_rule(self, id, enabled).await?;
        self.invalidate_cache();
        Ok(())
    }

    async fn list_security_policies(&self) -> ServiceResult<Vec<SecurityPolicy>> {
        let cfg = self.fetch_config().await?;
        let cleaned = super::preprocess::clean(&cfg);
        Ok(super::parser::parse_security_policies(&cleaned))
    }

    async fn sync_running_config(&self) -> ServiceResult<SyncResult> {
        self.invalidate_cache();
        let cfg = self.fetch_config().await?;
        let cleaned = super::preprocess::clean(&cfg);
        Ok(SyncResult {
            nat_rules_count: super::parser::parse_nat_rules(&cleaned).len(),
            security_policies_count: super::parser::parse_security_policies(&cleaned).len(),
            public_ips_count: super::parser::parse_public_ips(&cleaned).len(),
            synced_at: Utc::now(),
        })
    }

    fn read_only(&self) -> bool {
        self.config.read_only
    }

    async fn health_check(&self) -> ServiceResult<AxgateHealth> {
        let start = std::time::Instant::now();
        match AxgateSession::connect(&self.config).await {
            Ok(_) => Ok(AxgateHealth {
                connected: true,
                endpoint: format!("{}:{}", self.config.host, self.config.port),
                latency_ms: Some(start.elapsed().as_millis() as u64),
                error: None,
            }),
            Err(e) => Ok(AxgateHealth {
                connected: false,
                endpoint: format!("{}:{}", self.config.host, self.config.port),
                latency_ms: None,
                error: Some(e.to_string()),
            }),
        }
    }

    async fn list_vpn_sessions(&self) -> ServiceResult<Vec<crate::models::mec::VpnSession>> {
        // Opt-in only: querying SSL-VPN state runs extra AXGATE CLI commands,
        // which risk the 600s lockout. Default is dark (empty → honest
        // placeholder). The parser is provisional until validated against a
        // live capture, so unparseable output degrades to an empty list.
        if std::env::var("NABIMAN_MEC_AXGATE_VPN").is_err() {
            return Ok(vec![]);
        }
        let output = AxgateSession::connect(&self.config)
            .await?
            .run_commands(&["show sslvpn tunnel"])
            .await?;
        Ok(super::parser::parse_vpn_sessions(&output))
    }
}

pub(super) fn upstream<E: std::fmt::Display>(e: E) -> ServiceError {
    ServiceError::Upstream {
        source: "axgate".into(),
        message: e.to_string(),
    }
}

#[cfg(test)]
#[path = "client_tests.rs"]
mod trust_cache_tests;
