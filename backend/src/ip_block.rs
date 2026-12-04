#[path = "ip_block_parsers.rs"]
mod parsers;
use parsers::*;

use crate::models::ApiResponse;
use actix_web::{web, HttpResponse};
use crate::bounded_command::{deadline, OutputOffThread};
use serde::{Deserialize, Serialize};
use std::net::{Ipv4Addr, Ipv6Addr};

#[derive(Serialize, Clone)]
pub struct JailInfo {
    pub name: String,
    pub enabled: bool,
    pub banned_count: u32,
    pub filter: String,
    pub max_retry: u32,
    pub ban_time: String,
    pub find_time: String,
}

#[derive(Serialize, Clone)]
pub struct IpBlockStatus {
    pub backend: String,
    pub active: bool,
    pub jails: Vec<JailInfo>,
}

#[derive(Serialize, Clone)]
pub struct BannedIp {
    pub ip: String,
    pub jail: String,
    pub ban_time: String,
    pub expires: String,
}

#[derive(Serialize, Clone)]
pub struct BlockLogEntry {
    pub timestamp: String,
    pub action: String,
    pub ip: String,
    pub jail: String,
}

#[derive(Deserialize)]
pub struct UnbanRequest {
    pub ip: String,
    pub jail: Option<String>,
}

#[derive(Deserialize)]
pub struct BanRequest {
    pub ip: String,
    pub jail: Option<String>,
    pub duration: Option<u64>,
}

enum Backend {
    Fail2ban,
    Iptables,
    Nftables,
    None,
}

async fn cmd_exists(cmd: &str) -> bool {
    std::process::Command::new("which")
        .arg(cmd)
        .output_off_thread(deadline::QUICK)
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
}

async fn detect() -> Backend {
    if cmd_exists("fail2ban-client").await {
        Backend::Fail2ban
    } else if cmd_exists("iptables").await {
        Backend::Iptables
    } else if cmd_exists("nft").await {
        Backend::Nftables
    } else {
        Backend::None
    }
}

async fn run(cmd: &str, args: &[&str]) -> Result<String, String> {
    let o = std::process::Command::new(cmd)
        .args(args)
        .output_off_thread(deadline::PROBE)
        .await
        .map_err(|e| format!("Failed to run {}: {}", cmd, e))?;
    if o.status.success() {
        Ok(String::from_utf8_lossy(&o.stdout).to_string())
    } else {
        let e = String::from_utf8_lossy(&o.stderr).trim().to_string();
        Err(if e.is_empty() {
            String::from_utf8_lossy(&o.stdout).trim().to_string()
        } else {
            e
        })
    }
}

fn validate_ip(ip: &str) -> bool {
    let t = ip.trim();
    if t.is_empty() || t.len() > 45 {
        return false;
    }
    if t.chars()
        .any(|c| !c.is_ascii_hexdigit() && c != '.' && c != ':')
    {
        return false;
    }
    t.parse::<Ipv4Addr>().is_ok() || t.parse::<Ipv6Addr>().is_ok()
}

fn validate_jail(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
}

async fn get_status() -> HttpResponse {
    match detect().await {
        Backend::Fail2ban => {
            let names = match f2b_jails().await {
                Ok(names) => names,
                Err(e) => return HttpResponse::Ok().json(ApiResponse::<IpBlockStatus>::error(&e)),
            };
            let mut jails = Vec::new();
            for n in &names {
                if let Ok(o) = run("fail2ban-client", &["status", n]).await {
                    jails.push(parse_jail_status(n, &o).await);
                }
            }
            HttpResponse::Ok().json(ApiResponse::ok(IpBlockStatus {
                backend: "fail2ban".into(),
                active: true,
                jails,
            }))
        }
        Backend::Iptables => {
            let n =
                parse_iptables_banned(&run("iptables", &["-L", "INPUT", "-n"]).await.unwrap_or_default())
                    .len();
            HttpResponse::Ok().json(ApiResponse::ok(IpBlockStatus {
                backend: "iptables".into(),
                active: true,
                jails: vec![mk_jail("iptables", n as u32)],
            }))
        }
        Backend::Nftables => HttpResponse::Ok().json(ApiResponse::ok(IpBlockStatus {
            backend: "nftables".into(),
            active: true,
            jails: vec![mk_jail("nftables", 0)],
        })),
        Backend::None => HttpResponse::Ok().json(ApiResponse::<IpBlockStatus>::error(
            "No IP blocking backend found",
        )),
    }
}

async fn get_banned() -> HttpResponse {
    match detect().await {
        Backend::Fail2ban => {
            let names = match f2b_jails().await {
                Ok(n) => n,
                Err(e) => return HttpResponse::Ok().json(ApiResponse::<Vec<BannedIp>>::error(&e)),
            };
            let mut banned: Vec<BannedIp> = Vec::new();
            for j in &names {
                if let Ok(o) = run("fail2ban-client", &["status", j]).await {
                    banned.extend(parse_banned_f2b(j, &o));
                }
            }
            HttpResponse::Ok().json(ApiResponse::ok(banned))
        }
        Backend::Iptables => {
            let banned =
                parse_iptables_banned(&run("iptables", &["-L", "INPUT", "-n"]).await.unwrap_or_default());
            HttpResponse::Ok().json(ApiResponse::ok(banned))
        }
        Backend::Nftables => {
            let output = run("nft", &["list", "ruleset"]).await.unwrap_or_default();
            let banned: Vec<BannedIp> = output
                .lines()
                .filter_map(|l| {
                    let t = l.trim();
                    if (t.contains("drop") || t.contains("reject")) && t.contains("ip saddr") {
                        let after = &t[t.find("ip saddr")? + 9..];
                        let ip = after.split_whitespace().next()?;
                        Some(BannedIp {
                            ip: ip.into(),
                            jail: "nftables".into(),
                            ban_time: String::new(),
                            expires: String::new(),
                        })
                    } else {
                        None
                    }
                })
                .collect();
            HttpResponse::Ok().json(ApiResponse::ok(banned))
        }
        Backend::None => {
            HttpResponse::Ok().json(ApiResponse::<Vec<BannedIp>>::error("No backend found"))
        }
    }
}

async fn unban_ip(body: web::Json<UnbanRequest>) -> HttpResponse {
    let ip = body.ip.trim();
    if !validate_ip(ip) {
        return HttpResponse::Ok().json(ApiResponse::<String>::error("Invalid IP address"));
    }
    match detect().await {
        Backend::Fail2ban => match &body.jail {
            Some(j) if !validate_jail(j) => {
                return HttpResponse::Ok().json(ApiResponse::<String>::error("Invalid jail name"))
            }
            Some(j) => match run("fail2ban-client", &["set", j, "unbanip", ip]).await {
                Ok(_) => {
                    HttpResponse::Ok().json(ApiResponse::ok(format!("Unbanned {} from {}", ip, j)))
                }
                Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
            },
            None => {
                let jails = f2b_jails().await.unwrap_or_default();
                for j in &jails {
                    let _ = run("fail2ban-client", &["set", j, "unbanip", ip]).await;
                }
                HttpResponse::Ok().json(ApiResponse::ok(format!("Unbanned {} from all jails", ip)))
            }
        },
        Backend::Iptables => match run("iptables", &["-D", "INPUT", "-s", ip, "-j", "DROP"]).await {
            Ok(_) => {
                HttpResponse::Ok().json(ApiResponse::ok(format!("Unbanned {} via iptables", ip)))
            }
            Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
        },
        Backend::Nftables => {
            let ruleset = run("nft", &["-a", "list", "ruleset"]).await.unwrap_or_default();
            let mut ok = false;
            for line in ruleset.lines() {
                let t = line.trim();
                if t.contains(ip) && (t.contains("drop") || t.contains("reject")) {
                    if let Some(h) = t
                        .rsplit("# handle ")
                        .next()
                        .and_then(|h| h.trim().parse::<u64>().ok())
                    {
                        let _ = run(
                            "nft",
                            &[
                                "delete",
                                "rule",
                                "inet",
                                "filter",
                                "input",
                                "handle",
                                &h.to_string(),
                            ],
                        ).await;
                        ok = true;
                    }
                }
            }
            if ok {
                HttpResponse::Ok().json(ApiResponse::ok(format!("Unbanned {} via nftables", ip)))
            } else {
                HttpResponse::Ok().json(ApiResponse::<String>::error("IP not found in nftables"))
            }
        }
        Backend::None => HttpResponse::Ok().json(ApiResponse::<String>::error("No backend found")),
    }
}

async fn ban_ip(body: web::Json<BanRequest>) -> HttpResponse {
    let ip = body.ip.trim();
    if !validate_ip(ip) {
        return HttpResponse::Ok().json(ApiResponse::<String>::error("Invalid IP address"));
    }
    match detect().await {
        Backend::Fail2ban => {
            let jail = match &body.jail {
                Some(j) if validate_jail(j) => j.clone(),
                Some(_) => {
                    return HttpResponse::Ok()
                        .json(ApiResponse::<String>::error("Invalid jail name"))
                }
                None => "sshd".to_string(),
            };
            if let Some(d) = body.duration {
                let _ = run(
                    "fail2ban-client",
                    &["set", &jail, "bantime", &d.to_string()],
                ).await;
            }
            match run("fail2ban-client", &["set", &jail, "banip", ip]).await {
                Ok(_) => HttpResponse::Ok()
                    .json(ApiResponse::ok(format!("Banned {} in jail {}", ip, jail))),
                Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
            }
        }
        Backend::Iptables => match run("iptables", &["-I", "INPUT", "-s", ip, "-j", "DROP"]).await {
            Ok(_) => {
                HttpResponse::Ok().json(ApiResponse::ok(format!("Banned {} via iptables", ip)))
            }
            Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
        },
        Backend::Nftables => match run(
            "nft",
            &[
                "add", "rule", "inet", "filter", "input", "ip", "saddr", ip, "drop",
            ],
        ).await {
            Ok(_) => {
                HttpResponse::Ok().json(ApiResponse::ok(format!("Banned {} via nftables", ip)))
            }
            Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
        },
        Backend::None => HttpResponse::Ok().json(ApiResponse::<String>::error("No backend found")),
    }
}

fn extract_jail_from_log(line: &str) -> Option<String> {
    let start = line
        .find("NOTICE")
        .or_else(|| line.find("WARNING"))
        .or_else(|| line.find("INFO"))?;
    let after = &line[start..];
    let b = after.find('[')? + 1;
    let e = after[b..].find(']')?;
    Some(after[b..b + e].to_string())
}

async fn get_log() -> HttpResponse {
    let content = match std::fs::read_to_string("/var/log/fail2ban.log") {
        Ok(c) => c,
        Err(_) => return HttpResponse::Ok().json(ApiResponse::ok(Vec::<BlockLogEntry>::new())),
    };
    let lines: Vec<&str> = content.lines().collect();
    let start = lines.len().saturating_sub(200);
    let mut entries: Vec<BlockLogEntry> = lines[start..]
        .iter()
        .filter_map(|line| {
            let t = line.trim();
            let (action, kw) = if t.contains("] Ban ") {
                ("Ban", "] Ban ")
            } else if t.contains("] Unban ") {
                ("Unban", "] Unban ")
            } else {
                return None;
            };
            let timestamp = t.get(..19)?.to_string();
            let jail = extract_jail_from_log(t).unwrap_or_default();
            let ip = t.rsplit(kw).next()?.split_whitespace().next()?.to_string();
            if ip.is_empty() {
                return None;
            }
            Some(BlockLogEntry {
                timestamp,
                action: action.into(),
                ip,
                jail,
            })
        })
        .collect();
    entries.reverse();
    HttpResponse::Ok().json(ApiResponse::ok(entries))
}

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/api/ipblock")
            .route("/status", web::get().to(get_status))
            .route("/banned", web::get().to(get_banned))
            .route("/unban", web::post().to(unban_ip))
            .route("/ban", web::post().to(ban_ip))
            .route("/log", web::get().to(get_log)),
    );
}

#[cfg(test)]
#[path = "ip_block_tests.rs"]
mod tests;
