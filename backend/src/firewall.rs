use crate::models::{
    ApiResponse, FirewallAddRuleRequest, FirewallDeleteRuleRequest, FirewallRule, FirewallStatus,
};
use actix_web::{web, HttpRequest, HttpResponse};
use crate::bounded_command::{deadline, OutputOffThread};
use nabiman_server::privileged::client::Client;

async fn run_cmd(cmd: &str, args: &[&str]) -> Result<String, String> {
    let output = std::process::Command::new(cmd)
        .args(args)
        .output_off_thread(deadline::SERVICE)
        .await
        .map_err(|e| format!("Failed to run {}: {}", cmd, e))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

enum FwBackend {
    Ufw,
    Firewalld,
    Iptables,
    None,
}

async fn detect_backend() -> FwBackend {
    if std::process::Command::new("ufw")
        .arg("version")
        .output_off_thread(deadline::QUICK)
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        FwBackend::Ufw
    } else if std::process::Command::new("firewall-cmd")
        .arg("--version")
        .output_off_thread(deadline::QUICK)
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        FwBackend::Firewalld
    } else if std::process::Command::new("iptables")
        .arg("-V")
        .output_off_thread(deadline::QUICK)
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        FwBackend::Iptables
    } else {
        FwBackend::None
    }
}

pub(crate) fn parse_ufw_rules(output: &str) -> Vec<FirewallRule> {
    let mut rules = Vec::new();
    let mut num = 1u32;
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("Status:")
            || trimmed.starts_with("To")
            || trimmed.starts_with("--")
            || trimmed.starts_with("Logging:")
            || trimmed.starts_with("Default:")
        {
            continue;
        }
        // Typical: 22/tcp ALLOW Anywhere
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 3 {
            let port_proto = parts[0];
            let action = parts[1].to_string();
            let source = parts[2..].join(" ");
            let (port, protocol) = if port_proto.contains('/') {
                let pp: Vec<&str> = port_proto.split('/').collect();
                (pp[0].to_string(), pp.get(1).unwrap_or(&"any").to_string())
            } else {
                (port_proto.to_string(), "any".to_string())
            };
            rules.push(FirewallRule {
                number: num,
                action,
                protocol,
                port,
                source,
                destination: "Anywhere".to_string(),
            });
            num += 1;
        }
    }
    rules
}

pub(crate) fn parse_iptables_rules(output: &str) -> Vec<FirewallRule> {
    let mut rules = Vec::new();
    let mut num = 1u32;
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("Chain")
            || trimmed.starts_with("target")
            || trimmed.starts_with("num")
        {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 4 {
            let action = parts.first().unwrap_or(&"").to_string();
            let protocol = parts.get(1).unwrap_or(&"").to_string();
            let source = parts.get(3).unwrap_or(&"").to_string();
            let destination = parts.get(4).unwrap_or(&"").to_string();
            let port = if let Some(dpt) = parts.iter().find(|p| p.starts_with("dpt:")) {
                dpt.trim_start_matches("dpt:").to_string()
            } else {
                "*".to_string()
            };
            rules.push(FirewallRule {
                number: num,
                action,
                protocol,
                port,
                source,
                destination,
            });
            num += 1;
        }
    }
    rules
}

/// The open ports in `firewall-cmd --list-all`, as rules.
pub(crate) fn parse_firewalld_ports(ports_output: &str) -> Vec<FirewallRule> {
    let mut rules = Vec::new();
    let mut num = 1u32;
    for line in ports_output.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("ports:") {
            let ports_str = trimmed.trim_start_matches("ports:").trim();
            for port_entry in ports_str.split_whitespace() {
                let (port, proto) = if port_entry.contains('/') {
                    let pp: Vec<&str> = port_entry.split('/').collect();
                    (pp[0].to_string(), pp.get(1).unwrap_or(&"tcp").to_string())
                } else {
                    (port_entry.to_string(), "tcp".to_string())
                };
                rules.push(FirewallRule {
                    number: num,
                    action: "ALLOW".to_string(),
                    protocol: proto,
                    port,
                    source: "any".to_string(),
                    destination: "any".to_string(),
                });
                num += 1;
            }
        }
    }
    rules
}

async fn get_status(req: HttpRequest, client: web::Data<Client>) -> HttpResponse {
    if crate::run_mode::is_service() {
        return crate::system_helper::firewall_status(req, client).await;
    }
    match detect_backend().await {
        FwBackend::Ufw => {
            let active = run_cmd("ufw", &["status"]).await
                .map(|o| o.contains("Status: active"))
                .unwrap_or(false);
            let rules_output = run_cmd("ufw", &["status"]).await.unwrap_or_default();
            let rules = parse_ufw_rules(&rules_output);
            HttpResponse::Ok().json(ApiResponse::ok(FirewallStatus {
                backend: "ufw".to_string(),
                active,
                rules,
            }))
        }
        FwBackend::Firewalld => {
            let active = run_cmd("firewall-cmd", &["--state"]).await
                .map(|o| o.trim() == "running")
                .unwrap_or(false);
            let ports_output = run_cmd("firewall-cmd", &["--list-all"]).await.unwrap_or_default();
            let rules = parse_firewalld_ports(&ports_output);
            HttpResponse::Ok().json(ApiResponse::ok(FirewallStatus {
                backend: "firewalld".to_string(),
                active,
                rules,
            }))
        }
        FwBackend::Iptables => {
            let rules_output =
                run_cmd("iptables", &["-L", "INPUT", "-n", "--line-numbers"]).await.unwrap_or_default();
            let rules = parse_iptables_rules(&rules_output);
            HttpResponse::Ok().json(ApiResponse::ok(FirewallStatus {
                backend: "iptables".to_string(),
                active: true,
                rules,
            }))
        }
        FwBackend::None => HttpResponse::Ok().json(ApiResponse::<FirewallStatus>::error(
            "No firewall backend found",
        )),
    }
}

fn validate_port(port: &str) -> bool {
    if port.contains(':') {
        let parts: Vec<&str> = port.split(':').collect();
        parts.len() == 2 && parts.iter().all(|p| p.parse::<u16>().is_ok())
    } else {
        port.parse::<u16>().is_ok()
    }
}

/// `firewall-cmd` arguments for a deny of `port` (`22`, `8000:8100`) over
/// `protocol` (validated: tcp, udp, any): firewalld writes ranges with `-`.
fn firewalld_deny_args(port: &str, protocol: &str) -> Vec<String> {
    use nabiman_server::privileged::system_ops::{firewalld_drop_args, Protocol};
    let protocol = match protocol {
        "tcp" => Protocol::Tcp,
        "udp" => Protocol::Udp,
        _ => Protocol::Any,
    };
    firewalld_drop_args(&port.replace(':', "-"), protocol)
}

fn validate_protocol(proto: &str) -> bool {
    matches!(proto, "tcp" | "udp" | "any")
}

async fn add_rule(req: HttpRequest, client: web::Data<Client>, body: web::Json<FirewallAddRuleRequest>) -> HttpResponse {
    if crate::run_mode::is_service() {
        return crate::system_helper::firewall_add(req, client, &body).await;
    }
    if !validate_port(&body.port) {
        return HttpResponse::Ok().json(ApiResponse::<String>::error("Invalid port"));
    }
    if !validate_protocol(&body.protocol) {
        return HttpResponse::Ok().json(ApiResponse::<String>::error(
            "Invalid protocol (tcp/udp/any)",
        ));
    }

    let port_proto = if body.protocol == "any" {
        body.port.clone()
    } else {
        format!("{}/{}", body.port, body.protocol)
    };

    let result = match detect_backend().await {
        FwBackend::Ufw => {
            let action = if body.action == "deny" {
                "deny"
            } else {
                "allow"
            };
            run_cmd("ufw", &[action, &port_proto]).await
        }
        // `--add-port` only opens a port: a deny is a drop rich rule (as the helper does).
        FwBackend::Firewalld if body.action == "deny" => {
            let args = firewalld_deny_args(&body.port, &body.protocol);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            match run_cmd("firewall-cmd", &args).await {
                Ok(_) => run_cmd("firewall-cmd", &["--reload"]).await,
                Err(e) => Err(e),
            }
        }
        FwBackend::Firewalld => {
            match run_cmd("firewall-cmd", &["--add-port", &port_proto, "--permanent"]).await {
                Ok(_) => run_cmd("firewall-cmd", &["--reload"]).await,
                Err(e) => Err(e),
            }
        }
        FwBackend::Iptables => {
            let action_flag = if body.action == "deny" {
                "DROP"
            } else {
                "ACCEPT"
            };
            let proto = if body.protocol == "any" {
                "tcp"
            } else {
                &body.protocol
            };
            run_cmd(
                "iptables",
                &[
                    "-A",
                    "INPUT",
                    "-p",
                    proto,
                    "--dport",
                    &body.port,
                    "-j",
                    action_flag,
                ],
            ).await
        }
        FwBackend::None => Err("No firewall backend found".to_string()),
    };

    match result {
        Ok(_) => {
            let change = crate::audit_change::Change::new("firewall_rule", &port_proto, "create")
                .field("action", None, Some(&body.action))
                .field("protocol", None, Some(&body.protocol))
                .field("port", None, Some(&body.port));
            crate::audit_change::note(&req, change);
            HttpResponse::Ok().json(ApiResponse::ok(format!("Rule added: {} {}", body.action, port_proto)))
        }
        Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
    }
}

async fn delete_rule(req: HttpRequest, client: web::Data<Client>, body: web::Json<FirewallDeleteRuleRequest>) -> HttpResponse {
    if crate::run_mode::is_service() {
        return crate::system_helper::firewall_delete(req, client, &body).await;
    }
    let num_str = body.number.to_string();
    let result = match detect_backend().await {
        FwBackend::Ufw => run_cmd("ufw", &["--force", "delete", &num_str]).await,
        FwBackend::Iptables => run_cmd("iptables", &["-D", "INPUT", &num_str]).await,
        _ => Err("Delete by number only supported for ufw/iptables".to_string()),
    };

    match result {
        Ok(_) => {
            crate::audit_change::note(&req, crate::audit_change::Change::new("firewall_rule", &num_str, "delete"));
            HttpResponse::Ok().json(ApiResponse::ok(format!("Rule {} deleted", body.number)))
        }
        Err(e) => HttpResponse::Ok().json(ApiResponse::<String>::error(&e)),
    }
}

pub fn config(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/api/firewall")
            .route("/status", web::get().to(get_status))
            .route("/add", web::post().to(add_rule))
            .route("/delete", web::post().to(delete_rule)),
    );
}

#[cfg(test)]
mod firewalld_tests {
    use super::*;

    #[test]
    fn a_firewalld_deny_is_a_drop_rule_not_an_open_port() {
        assert_eq!(
            firewalld_deny_args("22", "tcp"),
            ["--permanent", r#"--add-rich-rule=rule port port="22" protocol="tcp" drop"#]
        );
        assert_eq!(
            firewalld_deny_args("8000:8100", "udp"),
            ["--permanent", r#"--add-rich-rule=rule port port="8000-8100" protocol="udp" drop"#]
        );
        let any = firewalld_deny_args("53", "any");
        assert_eq!(any.len(), 3);
        assert!(any[1].ends_with(r#"protocol="tcp" drop"#) && any[2].ends_with(r#"protocol="udp" drop"#));
        assert!(!any.iter().any(|a| a.contains("--add-port")));
        // Only validated ports reach the rule text.
        assert!(!validate_port("22\" accept") && !validate_port("1:2:3"));
    }
}
