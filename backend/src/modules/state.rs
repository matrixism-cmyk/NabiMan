//! Which modules are on: `modules.json` in the data directory, and each
//! user's own choices in `module_prefs.json`.
//!
//! A module that is not in the file is on, and so is every module when there
//! is no file: an upgrade shows what it showed before. A file that cannot be
//! read as this format stops the server from starting, rather than quietly
//! turning everything back on. The settings file can lock modules off
//! (`modules_off`), which no API call can undo.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use serde::{Deserialize, Serialize};

use super::registry::{self, Fresh, MODULES};

pub(crate) const FILE: &str = "modules.json";
pub(crate) const PREFS_FILE: &str = "module_prefs.json";
const VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum State {
    Off,
    On,
    /// On for the server; each user chooses whether to see it.
    Optional,
}

impl State {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            State::Off => "off",
            State::On => "on",
            State::Optional => "optional",
        }
    }
    pub(crate) fn parse(text: &str) -> Option<State> {
        [State::Off, State::On, State::Optional].into_iter().find(|s| s.as_str() == text)
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Entry {
    pub state: State,
    /// For `optional`: what a user who has not chosen gets.
    #[serde(default = "yes")]
    pub default_on: bool,
}

fn yes() -> bool {
    true
}

pub(crate) const ON: Entry = Entry { state: State::On, default_on: true };

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ModulesFile {
    version: u32,
    #[serde(default)]
    modules: BTreeMap<String, Entry>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct PrefsFile {
    version: u32,
    /// User id → module id → shown or hidden.
    #[serde(default)]
    users: BTreeMap<String, BTreeMap<String, bool>>,
}

/// Everything known about the modules' states, as one value.
#[derive(Default, Clone, Debug)]
pub(crate) struct Store {
    /// Where it is kept; `None` keeps it in memory only (before startup, tests).
    pub dir: Option<PathBuf>,
    pub modules: BTreeMap<String, Entry>,
    pub prefs: BTreeMap<String, BTreeMap<String, bool>>,
    /// Locked off by the settings file.
    pub locked: BTreeSet<String>,
}

fn invalid(path: &Path, why: impl std::fmt::Display) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("{} cannot be used ({why}). Fix or remove the file (without it every module is on); NabiMan does not start with module settings it cannot read.", path.display()),
    )
}

fn read<T: serde::de::DeserializeOwned + Default>(path: &Path, version_of: impl Fn(&T) -> u32) -> io::Result<T> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(T::default()),
        Err(e) => return Err(io::Error::new(e.kind(), format!("Cannot read {}: {e}", path.display()))),
    };
    let file: T = serde_json::from_slice(&bytes).map_err(|e| invalid(path, e))?;
    match version_of(&file) {
        VERSION => Ok(file),
        other => Err(invalid(path, format!("version {other}, this server reads version {VERSION}"))),
    }
}

/// The ids named in `modules_off`; one that is not a module is an error.
pub(crate) fn locked_in(get: crate::install_config::values::Lookup) -> Result<BTreeSet<String>, String> {
    let ids = crate::install_config::values::list_in(get, "NABIMAN_MODULES_OFF");
    match ids.iter().find(|id| registry::find(id).is_none()) {
        Some(unknown) => Err(format!("modules_off names {unknown:?}, which is not a module ({})", MODULES.iter().map(|m| m.id).collect::<Vec<_>>().join(", "))),
        None => Ok(ids.into_iter().collect()),
    }
}

impl Store {
    /// What `dir` holds. No file: every module on, no choices.
    pub(crate) fn load(dir: &Path, locked: BTreeSet<String>) -> io::Result<Store> {
        let modules = read::<ModulesFile>(&dir.join(FILE), |f| f.version)?.modules;
        let prefs = read::<PrefsFile>(&dir.join(PREFS_FILE), |f| f.version)?.users;
        Ok(Store { dir: Some(dir.to_path_buf()), modules, prefs, locked })
    }

    /// As saved (the lock aside); a module not in the file is on.
    pub(crate) fn saved(&self, id: &str) -> Entry {
        self.modules.get(id).copied().unwrap_or(ON)
    }

    pub(crate) fn is_locked(&self, id: &str) -> bool {
        self.locked.contains(id)
    }

    /// What holds now: a locked module is off whatever was saved.
    pub(crate) fn state(&self, id: &str) -> State {
        if self.is_locked(id) { State::Off } else { self.saved(id).state }
    }

    pub(crate) fn choice(&self, user_id: &str, id: &str) -> Option<bool> {
        self.prefs.get(user_id).and_then(|choices| choices.get(id)).copied()
    }

    fn write(&self, name: &str, json: serde_json::Result<Vec<u8>>) -> io::Result<()> {
        let Some(dir) = &self.dir else { return Ok(()) };
        crate::private_storage::write(&dir.join(name), &json.map_err(io::Error::other)?)
    }

    fn write_modules(&self) -> io::Result<()> {
        self.write(FILE, serde_json::to_vec_pretty(&ModulesFile { version: VERSION, modules: self.modules.clone() }))
    }

    fn write_prefs(&self) -> io::Result<()> {
        self.write(PREFS_FILE, serde_json::to_vec_pretty(&PrefsFile { version: VERSION, users: self.prefs.clone() }))
    }
}

/// A brand-new data directory starts with the fresh-install defaults; one
/// that already has the file, or is not new (an upgrade), is left alone.
pub(crate) fn seed(dir: &Path, fresh: bool) -> io::Result<bool> {
    if !fresh || dir.join(FILE).exists() {
        return Ok(false);
    }
    let modules = MODULES.iter().map(|m| (m.id.to_string(), Entry { state: if m.fresh == Fresh::On { State::On } else { State::Off }, default_on: true })).collect();
    Store { dir: Some(dir.to_path_buf()), modules, ..Default::default() }.write_modules()?;
    Ok(true)
}

static GLOBAL: RwLock<Option<Store>> = RwLock::new(None);

#[cfg(test)]
thread_local! { static TEST: std::cell::RefCell<Option<Store>> = const { std::cell::RefCell::new(None) }; }

/// Reads the store in use: the server's, or nothing loaded (every module on).
pub(crate) fn with<T>(f: impl FnOnce(&Store) -> T) -> T {
    #[cfg(test)]
    if TEST.with(|t| t.borrow().is_some()) {
        return TEST.with(|t| f(t.borrow().as_ref().expect("checked just above")));
    }
    let guard = GLOBAL.read().unwrap_or_else(|e| e.into_inner());
    match guard.as_ref() {
        Some(store) => f(store),
        None => f(&Store::default()),
    }
}

/// Changes the store and saves the file `save` writes; the change is kept
/// only when the file was written.
fn change<T>(edit: impl FnOnce(&mut Store) -> T, save: impl FnOnce(&Store) -> io::Result<()>) -> io::Result<T> {
    let apply = |slot: &mut Option<Store>| {
        let mut next = slot.clone().unwrap_or_default();
        let out = edit(&mut next);
        save(&next)?;
        *slot = Some(next);
        Ok(out)
    };
    #[cfg(test)]
    if TEST.with(|t| t.borrow().is_some()) {
        return TEST.with(|t| apply(&mut t.borrow_mut()));
    }
    apply(&mut GLOBAL.write().unwrap_or_else(|e| e.into_inner()))
}

/// At startup: the store every later read uses.
pub(crate) fn install(store: Store) {
    *GLOBAL.write().unwrap_or_else(|e| e.into_inner()) = Some(store);
}

/// Sets one module's state; the entry it had before.
pub(crate) fn set(id: &str, entry: Entry) -> io::Result<Entry> {
    change(|store| store.modules.insert(id.to_string(), entry).unwrap_or(ON), Store::write_modules)
}

/// Sets (`Some`) or clears (`None`) a user's choices; what they were before.
pub(crate) fn choose(user_id: &str, choices: &BTreeMap<String, Option<bool>>) -> io::Result<BTreeMap<String, bool>> {
    change(
        |store| {
            let before = store.prefs.get(user_id).cloned().unwrap_or_default();
            let mine = store.prefs.entry(user_id.to_string()).or_default();
            for (id, choice) in choices {
                match choice {
                    Some(shown) => mine.insert(id.clone(), *shown),
                    None => mine.remove(id),
                };
            }
            if mine.is_empty() {
                store.prefs.remove(user_id);
            }
            before
        },
        Store::write_prefs,
    )
}

/// A deleted user's choices go with the user.
pub(crate) fn forget_user(user_id: &str) {
    if with(|store| store.prefs.contains_key(user_id)) {
        if let Err(e) = change(|store| store.prefs.remove(user_id), Store::write_prefs) {
            log_error!("modules", "cannot remove a deleted user's module choices", error = e);
        }
    }
}

/// For a test: this thread reads and changes `store` until the guard drops.
#[cfg(test)]
pub(crate) struct TestStore;
#[cfg(test)]
impl Drop for TestStore {
    fn drop(&mut self) {
        TEST.with(|t| *t.borrow_mut() = None);
    }
}
#[cfg(test)]
pub(crate) fn test_store(store: Store) -> TestStore {
    TEST.with(|t| *t.borrow_mut() = Some(store));
    TestStore
}
