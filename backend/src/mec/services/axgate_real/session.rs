use super::client::{upstream, AxgateRealConfig};
use super::host_trust::HostTrust;
use crate::mec::services::ServiceResult;
use russh::client::{self, Config, Handle, Handler};
use russh::keys::Algorithm;
use russh::{kex, Channel, ChannelMsg, Preferred};
use std::borrow::Cow;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::{timeout, Instant};

/// Legacy algorithms require a host-specific, unexpired exception.
fn legacy_preferred() -> Preferred {
    let mut kex_list = Preferred::DEFAULT.kex.to_vec();
    for name in [kex::DH_G14_SHA1, kex::DH_G1_SHA1] {
        if !kex_list.contains(&name) {
            kex_list.push(name);
        }
    }
    let mut key_list = Preferred::DEFAULT.key.to_vec();
    if !key_list.contains(&Algorithm::Rsa { hash: None }) {
        key_list.push(Algorithm::Rsa { hash: None });
    }
    Preferred {
        kex: Cow::Owned(kex_list),
        key: Cow::Owned(key_list),
        cipher: Preferred::DEFAULT.cipher.clone(),
        mac: Preferred::DEFAULT.mac.clone(),
        compression: Preferred::DEFAULT.compression.clone(),
        ..Preferred::DEFAULT
    }
}

pub struct AxgateSession {
    handle: Handle<SshClient>,
    password: String,
    read_only: bool,
}

/// On a read-only connection the only lines ever sent are `show …` and
/// `terminal length 0`. Anything else — `configure terminal`, `write memory`,
/// a rule — is refused here, whoever asked, before a channel is opened.
pub(super) fn refuse_changes(read_only: bool, commands: &[&str]) -> ServiceResult<()> {
    let looks = |c: &str| {
        let c = c.trim();
        c == "terminal length 0" || c == "show" || c.starts_with("show ")
    };
    // One line is one command: a second one smuggled in after a newline is not a `show`.
    if read_only && !commands.iter().all(|c| looks(c) && !c.contains(['\n', '\r', ';', '|'])) {
        return Err(super::client::read_only_refusal());
    }
    Ok(())
}

struct SshClient {
    trust: HostTrust,
    rejected: Arc<Mutex<Option<String>>>,
}

impl Handler for SshClient {
    type Error = russh::Error;
    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let russh::keys::PublicKeyOrCertificate::PublicKey {
            key: server_public_key,
            ..
        } = server_public_key
        else {
            *self.rejected.lock().unwrap() = Some("AXGate host certificates require a separately configured CA policy; raw host key pin expected".into());
            return Ok(false);
        };
        let trusted = self.trust.matches(server_public_key);
        if !trusted {
            *self.rejected.lock().unwrap() = Some(format!(
                "AXGate SSH host key mismatch; received {}; independently verify rotation before changing the trusted key",
                server_public_key.fingerprint(russh::keys::HashAlg::Sha256)));
        }
        Ok(trusted)
    }
}

impl AxgateSession {
    pub async fn connect(cfg: &AxgateRealConfig) -> ServiceResult<Self> {
        // Validate before opening the socket or sending any credentials.
        let trust = HostTrust::parse(
            &cfg.host_key_sha256,
            cfg.legacy_until.as_deref(),
            chrono::Utc::now(),
        )?;
        let timeout_dur = Duration::from_secs(cfg.timeout_secs);
        let config = Arc::new(Config {
            preferred: if trust.legacy {
                legacy_preferred()
            } else {
                Preferred::DEFAULT
            },
            ..Default::default()
        });
        let rejected = Arc::new(Mutex::new(None));
        let handler = SshClient {
            trust,
            rejected: rejected.clone(),
        };
        let mut handle = timeout(
            timeout_dur,
            client::connect(config, (cfg.host.as_str(), cfg.port), handler),
        )
        .await
        .map_err(|_| upstream("AXGate connect timeout"))?
        .map_err(|err| {
            let reason = rejected.lock().unwrap().clone();
            upstream(reason.unwrap_or_else(|| err.to_string()))
        })?;

        let ok = timeout(
            timeout_dur,
            handle.authenticate_password(&cfg.username, &cfg.password),
        )
        .await
        .map_err(|_| upstream("auth timeout"))?
        .map_err(upstream)?;
        if !ok.success() {
            return Err(upstream("authentication failed"));
        }
        Ok(Self {
            handle,
            password: cfg.password.clone(),
            read_only: cfg.read_only,
        })
    }

    /// AXGATE CLI flow (verified 2026-04-21):
    ///  1. SSH auth succeeds → server immediately emits `Password: ` prompt
    ///  2. Client must send CLI password (same value). There is NO `enable`
    ///     step — the session is already privileged after this second auth.
    ///  3. Send `terminal length 0`, then `show running-config`.
    ///
    /// **Important**: sending anything other than the password at step 2
    /// triggers AXGATE's lockout (`% You are blocked for 600 seconds!`).
    pub async fn fetch_running_config(&mut self) -> ServiceResult<String> {
        self.run_commands(&["show running-config"]).await
    }

    pub async fn run_commands(&mut self, commands: &[&str]) -> ServiceResult<String> {
        refuse_changes(self.read_only, commands)?;
        let mut channel = self.handle.channel_open_session().await.map_err(upstream)?;
        channel
            .request_pty(true, "vt100", 200, 50, 0, 0, &[])
            .await
            .map_err(upstream)?;
        channel.request_shell(true).await.map_err(upstream)?;

        let idle = Duration::from_secs(6);
        let overall = Duration::from_secs(120);
        let start = Instant::now();
        let debug = std::env::var("NABIMAN_MEC_AXGATE_DEBUG").is_ok();

        // Step 1: wait for the CLI-level Password prompt.
        let greet = read_until_idle(&mut channel, idle, start, overall).await?;
        if debug {
            log_info!("mec.axgate", "greeting", text = format!("{:?}", greet.chars().take(200).collect::<String>()));
        }

        if greet.contains("blocked for") {
            return Err(upstream(format!(
                "AXGATE has rate-locked this client: {}",
                greet.trim()
            )));
        }
        if !greet.contains("Password") {
            return Err(upstream(format!(
                "unexpected AXGATE greeting (no Password prompt): {:?}",
                greet
            )));
        }

        // Step 2: CLI password (same as SSH password per handoff §2-3).
        write_line(&mut channel, &self.password).await?;
        let after_pw = read_until_idle(&mut channel, idle, start, overall).await?;
        if debug {
            log_info!("mec.axgate", "after password", text = format!("{:?}", after_pw.chars().take(200).collect::<String>()));
        }
        if after_pw.contains("blocked for") || after_pw.contains("Username:") {
            return Err(upstream(format!(
                "AXGATE CLI authentication failed: {}",
                after_pw.trim()
            )));
        }

        // Step 3: pagination off.
        write_line(&mut channel, "terminal length 0").await?;
        let _ = read_until_idle(&mut channel, idle, start, overall).await?;

        // Step 4: run commands.
        let mut combined = String::new();
        for c in commands {
            write_line(&mut channel, c).await?;
            combined.push_str(&read_until_idle(&mut channel, idle, start, overall).await?);
        }
        write_line(&mut channel, "exit").await?;
        let _ = channel.close().await;
        Ok(combined)
    }

    #[allow(dead_code)]
    pub async fn run_command(&mut self, command: &str) -> ServiceResult<String> {
        self.run_commands(&[command]).await
    }
}

async fn write_line(channel: &mut Channel<client::Msg>, line: &str) -> ServiceResult<()> {
    let mut buf = Vec::with_capacity(line.len() + 1);
    buf.extend_from_slice(line.as_bytes());
    buf.push(b'\n');
    channel.data(&buf[..]).await.map_err(upstream)?;
    Ok(())
}

/// Reads from the channel, returning once no new data arrives for `idle`,
/// or the overall `total` elapses. AXGATE shells don't expose a consistent
/// end-of-command marker, so we rely on idle timeout as the boundary.
///
/// Also auto-advances the `--More--` pagination prompt by sending SPACE,
/// in case `terminal length 0` wasn't honored.
async fn read_until_idle(
    channel: &mut Channel<client::Msg>,
    idle: Duration,
    start: Instant,
    total: Duration,
) -> ServiceResult<String> {
    let mut buf = String::new();
    loop {
        let remaining_total = total
            .checked_sub(start.elapsed())
            .unwrap_or(Duration::from_millis(0));
        if remaining_total.is_zero() {
            return Err(upstream("AXGATE session overall timeout"));
        }
        let wait = idle.min(remaining_total);
        match timeout(wait, channel.wait()).await {
            Ok(Some(ChannelMsg::Data { data })) => {
                let chunk = String::from_utf8_lossy(&data);
                buf.push_str(&chunk);
                let tail = buf.trim_end_matches(|c: char| c.is_whitespace() || c.is_control());
                if tail.ends_with("--More--") || tail.ends_with("---- More ----") {
                    // advance paginator
                    let _ = channel.data(&b" "[..]).await;
                }
            }
            Ok(Some(ChannelMsg::ExtendedData { data, .. })) => {
                buf.push_str(&String::from_utf8_lossy(&data));
            }
            Ok(Some(ChannelMsg::Eof)) | Ok(Some(ChannelMsg::Close)) | Ok(None) => {
                return Ok(buf);
            }
            Ok(Some(_)) => {}
            Err(_) => return Ok(buf), // idle timeout → command complete
        }
    }
}

#[cfg(test)]
#[path = "host_trust_tests.rs"]
mod host_trust_tests;

#[cfg(test)]
mod read_only_tests {
    use super::refuse_changes;

    #[test]
    fn a_read_only_session_sends_only_show_and_paging() {
        for ok in [
            &["show running-config"][..],
            &["show sslvpn tunnel"],
            &["terminal length 0", "show running-config"],
            &[" show running-config "],
            &[],
        ] {
            assert!(refuse_changes(true, ok).is_ok(), "{ok:?}");
        }
    }

    #[test]
    fn a_read_only_session_refuses_everything_else() {
        for bad in [
            &["configure terminal"][..],
            &["write memory"],
            &["no ip nat policy from untrust to trust 10"],
            &["show running-config", "configure terminal"],
            &["configure terminal", "ip nat policy from untrust to trust 10", "no enable", "exit", "write memory"],
            &["showme"],
            &["terminal length 0 extra"],
            &["show running-config\nconfigure terminal"],
            &["show running-config; write memory"],
            &["show running-config | write memory"],
            &["exit"],
            &[""],
        ] {
            let err = refuse_changes(true, bad).unwrap_err();
            assert_eq!(err.code(), "FORBIDDEN_UPSTREAM", "{bad:?}");
            assert_eq!(err.outage(), Some(("axgate", "forbidden")));
        }
    }

    #[test]
    fn an_ordinary_session_is_not_restricted() {
        assert!(refuse_changes(false, &["configure terminal", "write memory"]).is_ok());
    }
}
