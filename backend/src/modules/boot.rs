//! Startup: read the module states (or refuse to start), and decide whether
//! MEC connects at all.

use std::sync::atomic::{AtomicBool, Ordering};

use crate::mec::services::bootstrap::{self, ServiceMode};
use crate::mec::services::ServiceBundle;

use super::state::{self, Store};

/// MEC was off when the server started, so its connections were never made.
static MEC_SKIPPED: AtomicBool = AtomicBool::new(false);

pub(crate) fn mec_skipped() -> bool {
    MEC_SKIPPED.load(Ordering::Relaxed)
}

fn invalid(error: impl std::fmt::Display) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, error.to_string())
}

/// Seeds a brand-new data directory, then loads the states every later
/// check reads. A file that cannot be read stops the server here.
pub(crate) fn load(fresh: bool) -> std::io::Result<()> {
    let dir = nabiman_server::data_dir();
    let locked = state::locked_in(&crate::install_config::values::env).map_err(invalid)?;
    if state::seed(&dir, fresh)? {
        log_info!("modules", "new install: module defaults written", path = dir.join(state::FILE).display());
    }
    let store = Store::load(&dir, locked).inspect_err(|e| log_error!("modules", e))?;
    let off: Vec<&str> = super::MODULES.iter().map(|m| m.id).filter(|id| store.state(id) == state::State::Off).collect();
    log_info!("modules", format!("Modules off: {}", if off.is_empty() { "none".into() } else { off.join(", ") }));
    state::install(store);
    Ok(())
}

/// MEC's outside connections: made as before when the module is on; when it
/// is off nothing is contacted, and turning it on later needs a restart.
pub(crate) async fn mec_services(mode: ServiceMode) -> ServiceBundle {
    if super::is_on("mec") {
        return bootstrap::bootstrap(mode).await;
    }
    MEC_SKIPPED.store(true, Ordering::Relaxed);
    log_info!("mec", "MEC module is off: its connections are not made (turning it on takes effect after a restart)");
    bootstrap::disabled()
}

/// Whether MEC's background work should run now: the module is on, and it
/// was on at startup (otherwise there is nothing connected to ask).
pub(crate) fn mec_live() -> bool {
    live(super::is_on("mec"), mec_skipped())
}

pub(crate) fn live(on: bool, skipped_at_boot: bool) -> bool {
    on && !skipped_at_boot
}
