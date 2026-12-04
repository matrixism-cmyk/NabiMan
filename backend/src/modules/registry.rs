//! The one table of modules: what each is made of. Everything else here
//! (the API, the gate, the status, the generated route document) reads it.
//!
//! A route belongs to a module when its route-access pattern matches one of
//! the module's rules; a route no rule matches is core. The tests require
//! that no route matches two modules and that every rule matches a route.

use std::collections::HashMap;
use std::sync::OnceLock;

/// What a fresh install starts a module as (an upgrade keeps everything on).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fresh {
    On,
    Off,
}

/// Which route-access patterns are a module's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Rule {
    /// This pattern exactly, as `route_access` lists it.
    Exact(&'static str),
    /// This pattern and everything below it (`/api/rack` covers `/api/rack/layout`).
    Under(&'static str),
}

impl Rule {
    pub(crate) fn matches(self, pattern: &str) -> bool {
        match self {
            Rule::Exact(p) => pattern == p,
            Rule::Under(p) => pattern == p || pattern.strip_prefix(p).is_some_and(|rest| rest.starts_with('/')),
        }
    }
}

pub(crate) struct Module {
    pub id: &'static str,
    /// The name's key in the web app's translations.
    pub name: &'static str,
    pub routes: &'static [Rule],
    /// Menu tabs, as `frontend/src/nav.ts` keys them.
    pub tabs: &'static [&'static str],
    /// Add-on programs it uses, by `external_tools` name.
    pub addons: &'static [&'static str],
    /// The add-ons it cannot do without.
    pub needs: &'static [&'static str],
    /// Its settings, by settings-file key.
    pub settings: &'static [&'static str],
    /// The licence plan feature that must include it (`license_plan`).
    pub feature: Option<&'static str>,
    pub fresh: Fresh,
    /// Whether "let each user choose" may be set for it.
    pub optional_allowed: bool,
}

use Rule::{Exact as E, Under as U};

const HOST_TABS: &[&str] = &[
    "processes", "disks", "swap", "network", "traffic", "dns", "mail", "containers", "services", "packages", "updates",
    "database", "vhost", "config", "firewall", "ipblock", "accounts", "ssl", "sessions", "logs", "cron", "files",
];
const MEC_TABS: &[&str] = &[
    "mecNoc", "mecDashboard", "mecLive", "mecHealth", "mecDiscovery", "mecTenants", "mecUsers", "mecNodes", "mecGpu",
    "mecFirewall", "mecIngress", "mecStorage", "mecJobs", "mecAudit", "mecSettings",
];

pub(crate) const MODULES: &[Module] = &[
    Module {
        id: "mec", name: "module.mec", routes: &[U("/api/mec")], tabs: MEC_TABS, addons: &[], needs: &[],
        settings: &["mec_mode", "mec_kubeconfig", "mec_rancher_url", "mec_harbor_url", "mec_axgate_host"],
        feature: Some("mec"), fresh: Fresh::Off, optional_allowed: true,
    },
    Module {
        id: "rack", name: "module.rack", routes: &[U("/api/rack")], tabs: &["mecRack"], addons: &[], needs: &[],
        settings: &["rack_layout_file", "rack_prometheus_url"], feature: None, fresh: Fresh::Off, optional_allowed: true,
    },
    Module {
        id: "console", name: "module.console",
        routes: &[E("/api/remote/console"), E("/api/remote/console-creds"), U("/api/remote/consoles"), E("/api/remote/rdp"), E("/api/cshare/{token}"), E("/api/cshare/{token}/ws")],
        tabs: &[], addons: &["guacd"], needs: &["guacd"], settings: &["guacd_addr"], feature: None, fresh: Fresh::On, optional_allowed: true,
    },
    Module {
        id: "preview", name: "module.preview", routes: &[E("/api/preview/office")], tabs: &[], addons: &["soffice", "rhwp"], needs: &["soffice"],
        settings: &["soffice", "rhwp", "preview_fonts"], feature: None, fresh: Fresh::On, optional_allowed: true,
    },
    Module {
        id: "voice", name: "module.voice",
        routes: &[U("/api/terminal/dictation"), U("/api/terminal/claude"), E("/api/share/{token}/dictation"), E("/api/cshare/{token}/dictation")],
        tabs: &["claudeChat", "claudeSettings"], addons: &["claude"], needs: &["claude"], settings: &["dictation_url", "claude"],
        feature: None, fresh: Fresh::On, optional_allowed: true,
    },
    Module {
        id: "recording", name: "module.recording", routes: &[U("/api/terminal/recording"), U("/api/terminal/recordings")], tabs: &[], addons: &[], needs: &[],
        settings: &[], feature: Some("recording"), fresh: Fresh::On, optional_allowed: false,
    },
    Module {
        id: "serial", name: "module.serial",
        routes: &[E("/api/remote/serial"), E("/api/terminal/serial"), E("/api/terminal/sessions/{id}/serial")],
        tabs: &[], addons: &["socat"], needs: &["socat"], settings: &["serial_group"], feature: None, fresh: Fresh::On, optional_allowed: true,
    },
    Module {
        id: "claude", name: "module.claude",
        routes: &[
            E("/api/terminal/claude-events"), E("/api/terminal/claude-lead"), E("/api/terminal/claude-remote"), E("/api/terminal/topology"),
            E("/api/terminal/sessions/{id}/claude"), E("/api/terminal/sessions/{id}/status"), E("/api/terminal/sessions/{id}/close"), E("/api/orchestration/guide"),
        ],
        tabs: &[], addons: &[], needs: &[], settings: &["claude_socket"], feature: Some("orchestration"), fresh: Fresh::On, optional_allowed: true,
    },
    Module {
        id: "public-api", name: "module.publicApi", routes: &[U("/api/apikeys"), E("/api/openapi.json")], tabs: &[], addons: &[], needs: &[],
        settings: &["api_tokens_disabled"], feature: None, fresh: Fresh::On, optional_allowed: false,
    },
    Module {
        id: "alerts", name: "module.alerts", routes: &[U("/api/alerts")], tabs: &["alertrules"], addons: &[], needs: &[],
        settings: &[], feature: None, fresh: Fresh::On, optional_allowed: true,
    },
    Module {
        id: "host", name: "module.host",
        routes: &[
            U("/api/accounts"), U("/api/config"), U("/api/containers"), U("/api/cron"), U("/api/database"), U("/api/disks"), U("/api/dns"),
            U("/api/files"), U("/api/firewall"), U("/api/ipblock"), U("/api/logs"), U("/api/mail"), U("/api/network"), U("/api/packages"),
            U("/api/processes"), U("/api/services"), U("/api/sessions"), U("/api/ssl"), U("/api/swap"), U("/api/traffic"), U("/api/updates"), U("/api/vhost"),
        ],
        tabs: HOST_TABS, addons: &[], needs: &[], settings: &["letsencrypt_email", "dns_check_domain", "dns_check_expect"],
        feature: None, fresh: Fresh::On, optional_allowed: false,
    },
];

/// Routes that need a second module besides the one that owns them: a
/// console share's dictation is the voice module's, inside a console share.
pub(crate) const ALSO: &[(&str, &str)] = &[("/api/cshare/{token}/dictation", "console")];

pub(crate) fn find(id: &str) -> Option<&'static Module> {
    MODULES.iter().find(|m| m.id == id)
}

/// Every module whose rules match this route-access pattern (one, or none: core).
pub(crate) fn owners(pattern: &str) -> Vec<&'static Module> {
    MODULES.iter().filter(|m| m.routes.iter().any(|rule| rule.matches(pattern))).collect()
}

/// Route-access pattern → the module it belongs to, compiled once. A pattern
/// that is not here is core.
fn route_map() -> &'static HashMap<&'static str, &'static Module> {
    static MAP: OnceLock<HashMap<&'static str, &'static Module>> = OnceLock::new();
    MAP.get_or_init(|| crate::route_access::all().filter_map(|route| owners(route.pattern).first().map(|m| (route.pattern, *m))).collect())
}

/// The module a listed route pattern belongs to; `None` is core.
pub(crate) fn of_pattern(pattern: &str) -> Option<&'static Module> {
    route_map().get(pattern).copied()
}

/// The module that serves `path`, as the router would match it; `None` is
/// core (or no route at all).
pub(crate) fn of_path(path: &str) -> Option<(&'static Module, &'static str)> {
    let pattern = crate::route_access::lookup(path)?.pattern;
    of_pattern(pattern).map(|m| (m, pattern))
}
