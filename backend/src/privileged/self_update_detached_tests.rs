//! The detached start, for real: a stand-in script started by a process
//! whose whole process group is then killed, as supervisor's
//! `stopasgroup`/`killasgroup` would, must still run to its end.
use super::*;
use std::time::Instant;

const DIR_VAR: &str = "NABIMAN_TEST_DETACH_DIR";

fn wait_for(what: &str, mut ready: impl FnMut() -> bool) {
    let started = Instant::now();
    while !ready() {
        assert!(started.elapsed() < Duration::from_secs(20), "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// (process group, session) of `pid`, from /proc/<pid>/stat.
fn group_and_session(pid: u32) -> Option<(i32, i32)> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let mut fields = stat.rsplit_once(')')?.1.split_whitespace();
    Some((fields.nth(2)?.parse().ok()?, fields.next()?.parse().ok()?))
}

/// The "server": run by the test below as a process of its own. It starts
/// the stand-in detached, says so, and waits to be killed.
#[test]
fn stand_in_server() {
    let Ok(dir) = std::env::var(DIR_VAR) else { return };
    let dir = PathBuf::from(dir);
    let step = Step { program: dir.join("updater.sh"), args: vec!["--conf".into(), dir.join("update.conf").display().to_string(), "--version".into(), "v1.0.1".into()] };
    let pid = spawn_detached(&step, &dir.join("state/update.log")).unwrap();
    fs::write(dir.join("spawned"), pid.to_string()).unwrap();
    std::thread::sleep(Duration::from_secs(60));
}

#[test]
fn the_updater_outlives_the_killed_process_group_of_the_server_that_started_it() {
    let dir = std::env::temp_dir().join(format!("nabiman-detached-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    // What it was given, where it runs, then (after the server is gone) that it finished.
    fs::write(dir.join("updater.sh"), "#!/bin/sh\necho \"args: $*\"\necho \"env: $(env | sort | tr '\\n' ' ')\"\necho started > \"$(dirname \"$0\")/started\"\nwhile [ ! -e \"$(dirname \"$0\")/go\" ]; do sleep 0.05; done\necho finished\necho finished > \"$(dirname \"$0\")/finished\"\n").unwrap();
    fs::set_permissions(dir.join("updater.sh"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();

    let mut server = Command::new(std::env::current_exe().unwrap());
    server.args(["--exact", "privileged::self_update::detached_tests::stand_in_server", "--nocapture"]).env(DIR_VAR, &dir)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).process_group(0);
    let mut server = server.spawn().unwrap();
    let server_group = server.id() as i32;
    wait_for("the stand-in to start", || dir.join("spawned").exists() && dir.join("started").exists());
    let updater: u32 = fs::read_to_string(dir.join("spawned")).unwrap().parse().unwrap();

    // A session and a process group of its own, not the server's.
    assert_eq!(group_and_session(server.id()).map(|(group, _)| group), Some(server_group));
    assert_eq!(group_and_session(updater), Some((updater as i32, updater as i32)));

    // supervisor's stopasgroup, then killasgroup: the whole group of the server.
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        unsafe { libc::killpg(server_group, signal) };
    }
    assert!(!server.wait().unwrap().success());
    assert!(group_and_session(updater).is_some(), "the updater is still there after its starter's group was killed");
    fs::write(dir.join("go"), "").unwrap();
    wait_for("the stand-in to finish", || dir.join("finished").exists());

    let log = fs::read_to_string(dir.join("state/update.log")).unwrap();
    assert!(log.starts_with("=== 20") && log.lines().next().unwrap().ends_with(&format!("updater.sh --conf {} --version v1.0.1", dir.join("update.conf").display())), "{log}");
    assert!(log.contains(&format!("args: --conf {} --version v1.0.1\n", dir.join("update.conf").display())), "{log}");
    assert!(log.contains("LC_ALL=C ") && log.contains(" PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin ") && log.ends_with("finished\n"), "{log}");
    assert!(!log.contains(DIR_VAR) && !log.contains("CARGO") && !log.contains("HOME="), "nothing of the caller's environment: {log}");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn only_files_nobody_else_can_change_are_trusted() {
    let dir = std::env::temp_dir().join(format!("nabiman-trusted-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("nabiman-update");
    let mode = |mode: u32| fs::set_permissions(&file, std::os::unix::fs::PermissionsExt::from_mode(mode)).unwrap();
    assert!(!trusted_file(&file, false), "missing");
    fs::write(&file, "#!/bin/sh\n").unwrap();
    mode(0o644);
    assert!(trusted_file(&file, false) && !trusted_file(&file, true), "not executable");
    mode(0o755);
    assert!(trusted_file(&file, true));
    for open in [0o775, 0o757, 0o777] {
        mode(open);
        assert!(!trusted_file(&file, true), "{open:o}");
    }
    assert!(!trusted_file(&dir, false), "a directory");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_start_that_cannot_happen_is_reported_and_a_big_log_is_set_aside() {
    let dir = std::env::temp_dir().join(format!("nabiman-detached-log-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let log = dir.join("update.log");
    fs::write(&log, vec![b'x'; LOG_MAX as usize + 1]).unwrap();
    let missing = Step { program: dir.join("no-such-updater"), args: vec![] };
    assert!(spawn_detached(&missing, &log).is_err());
    assert_eq!(fs::metadata(dir.join("update.log.1")).unwrap().len(), LOG_MAX + 1);
    assert!(fs::read_to_string(&log).unwrap().starts_with("=== 20"), "a new log, with the header of the run that could not start");
    fs::remove_dir_all(&dir).unwrap();
}
