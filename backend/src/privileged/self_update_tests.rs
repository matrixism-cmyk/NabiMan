//! NabiMan's own update through the helper: one version argument from a
//! strict allow-list, a fixed argv, its own approval in the system policy.
use super::protocol::Operation;
use super::system_ops::{self, plan, valid_release_version, SystemPolicy, Tools, UpdaterStart, UPDATE_UNIT};
use std::path::PathBuf;

fn tools() -> Tools {
    Tools { firewall: None, packages: None, updater: Some(UpdaterStart::Systemd { run: PathBuf::from("/usr/bin/systemd-run"), updater: PathBuf::from("/usr/local/bin/nabiman-update") }) }
}
fn update(version: &str) -> Operation {
    Operation::SelfUpdate { version: version.into() }
}
fn argv(operation: &Operation) -> Vec<String> {
    let plan = plan(operation, &tools()).unwrap();
    assert_eq!((plan.steps.len(), plan.backend, &plan.detach), (1, "nabiman-update", &None));
    std::iter::once(plan.steps[0].program.display().to_string()).chain(plan.steps[0].args.clone()).collect()
}

#[test]
fn only_a_release_tag_is_a_version() {
    for ok in ["v1.0.1", "v0.9.0", "v10.20.30", "v1.0.9999"] {
        assert!(valid_release_version(ok), "{ok}");
    }
    for bad in [
        "", "v", "latest", "1.0.1", "v1.0", "v1.0.1.2", "v01.0.0", "v1.0.12345", "v1.0.1-rc1", "v1.0.1+build", "V1.0.1",
        "v1.0.1 --insecure-skip-verify", "--insecure-skip-verify", "--base-url=http://evil.example", "v1.0.1;reboot",
        "v1.0.1\n--rollback", "../v1.0.1", "v1.0.1/..", "v1.0.x", "v１.0.1", "v-1.0.1", "v1..1",
    ] {
        assert!(!valid_release_version(bad), "{bad:?}");
        assert!(!system_ops::validate(&update(bad)), "{bad:?}");
        assert!(plan(&update(bad), &tools()).is_err(), "{bad:?}");
    }
}

#[test]
fn the_request_carries_a_version_and_nothing_else() {
    assert!(serde_json::from_str::<Operation>(r#"{"kind":"self_update","version":"v1.0.1"}"#).is_ok());
    assert!(serde_json::from_str::<Operation>(r#"{"kind":"self_rollback"}"#).is_ok());
    for text in [
        r#"{"kind":"self_update"}"#,
        r#"{"kind":"self_update","version":"v1.0.1","base_url":"https://mirror.example"}"#,
        r#"{"kind":"self_update","version":"v1.0.1","args":["--insecure-skip-verify"]}"#,
        r#"{"kind":"self_update","version":"v1.0.1","archive":"/tmp/x.tar.gz"}"#,
        r#"{"kind":"self_update","version":["v1.0.1"]}"#,
        r#"{"kind":"self_rollback","version":"v0.1.0"}"#,
        r#"{"kind":"self_rollback","keep":1}"#,
    ] {
        assert!(serde_json::from_str::<Operation>(text).is_err(), "{text}");
    }
}

#[test]
fn the_command_is_fixed_but_for_the_version() {
    assert_eq!(
        argv(&update("v1.0.1")),
        ["/usr/bin/systemd-run", "--unit=nabiman-self-update", "--collect", "--quiet", "--no-ask-password", "--description=NabiMan update",
            "--", "/usr/local/bin/nabiman-update", "--version", "v1.0.1"]
    );
    assert_eq!(
        argv(&Operation::SelfRollback {}),
        ["/usr/bin/systemd-run", "--unit=nabiman-self-update", "--collect", "--quiet", "--no-ask-password", "--description=NabiMan update",
            "--", "/usr/local/bin/nabiman-update", "--rollback"]
    );
    assert_eq!(UPDATE_UNIT, "nabiman-self-update");
    // Nowhere to run it: not a packaged install, or no systemd.
    let none = Tools { firewall: None, packages: None, updater: None };
    assert!(plan(&update("v1.0.1"), &none).unwrap_err().contains("nabiman-update"));
    assert!(plan(&Operation::SelfRollback {}, &none).is_err());
}

#[test]
fn the_root_api_and_the_helper_build_the_same_command() {
    // Root mode calls self_update_plan; the helper's dispatcher calls plan. One builder.
    for operation in [update("v1.0.1"), Operation::SelfRollback {}] {
        assert_eq!(system_ops::self_update_plan(&operation, &tools()), plan(&operation, &tools()), "{operation:?}");
    }
    // The same strict version, and nothing but the two update operations.
    assert!(system_ops::self_update_plan(&update("v1.0.1 --base-url=http://evil.example"), &tools()).is_err());
    assert!(system_ops::self_update_plan(&update("latest"), &tools()).is_err());
    assert!(system_ops::self_update_plan(&Operation::PackageRefresh {}, &tools()).is_err());
    assert!(system_ops::self_update_plan(&Operation::FirewallStatus {}, &tools()).is_err());
    let none = Tools { firewall: None, packages: None, updater: None };
    assert!(system_ops::self_update_plan(&update("v1.0.1"), &none).is_err());
}

#[test]
fn it_needs_its_own_approval_from_the_api_uid() {
    let approved: SystemPolicy = serde_json::from_str(r#"{"api_uid":990,"self_update":true}"#).unwrap();
    assert!(approved.permits(990, &update("v1.0.1")) && approved.permits(990, &Operation::SelfRollback {}));
    assert!(!approved.permits(991, &update("v1.0.1")), "another uid");
    assert!(!approved.permits(990, &update("v1.0.1 --allow-downgrade")), "bad argument");
    assert!(!approved.permits(990, &Operation::FirewallStatus {}), "one family does not approve another");
    // A policy written before this operation existed, and no policy at all: refused.
    let older: SystemPolicy = serde_json::from_str(r#"{"api_uid":990,"firewall":true,"package_upgrade":true}"#).unwrap();
    assert!(!older.self_update && !older.permits(990, &update("v1.0.1")) && !older.permits(990, &Operation::SelfRollback {}));
    assert!(!SystemPolicy::none(990).permits(990, &Operation::SelfRollback {}));
    assert!(system_ops::is_system(&update("v1.0.1")) && system_ops::is_system(&Operation::SelfRollback {}));
}

fn detached() -> Tools {
    Tools { firewall: None, packages: None, updater: Some(UpdaterStart::Detached {
        updater: PathBuf::from("/opt/nabiman/releases/current/packaging/nabiman-update"), conf: PathBuf::from("/opt/nabiman/update.conf"), log: PathBuf::from("/opt/nabiman/update-state/update.log"),
    }) }
}

#[test]
fn without_systemd_the_same_builder_names_the_installed_updater_and_its_conf() {
    let argv = |operation: &Operation| {
        let plan = system_ops::self_update_plan(operation, &detached()).unwrap();
        assert_eq!((plan.steps.len(), plan.backend, plan.detach.as_deref()), (1, "nabiman-update", Some(std::path::Path::new("/opt/nabiman/update-state/update.log"))));
        std::iter::once(plan.steps[0].program.display().to_string()).chain(plan.steps[0].args.clone()).collect::<Vec<_>>()
    };
    assert_eq!(argv(&update("v1.0.1")), ["/opt/nabiman/releases/current/packaging/nabiman-update", "--conf", "/opt/nabiman/update.conf", "--version", "v1.0.1"]);
    assert_eq!(argv(&Operation::SelfRollback {}), ["/opt/nabiman/releases/current/packaging/nabiman-update", "--conf", "/opt/nabiman/update.conf", "--rollback"]);
    // The version rule and the list of operations do not depend on how it is started.
    for bad in ["latest", "v1.0.1 --insecure-skip-verify", "--conf=/tmp/x", "v1.0.1\n--rollback", "dev-abc"] {
        assert!(system_ops::self_update_plan(&update(bad), &detached()).is_err(), "{bad:?}");
    }
    assert!(system_ops::self_update_plan(&Operation::PackageRefresh {}, &detached()).is_err());
    assert_eq!(plan(&update("v1.0.1"), &detached()), system_ops::self_update_plan(&update("v1.0.1"), &detached()));
}
