//! Reading the updater's files, and joining them with what the API was asked.
use super::*;

fn stamp(offset_secs: i64) -> String {
    (chrono::Utc::now() + chrono::Duration::seconds(offset_secs)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}
fn run(action: &str, stage: &str, started: i64, pid: Option<u32>) -> RunState {
    RunState {
        schema: 1, action: action.into(), stage: stage.into(), from: Some("v1.0.0".into()), to: Some("v1.0.1".into()), started_at: stamp(started),
        updated_at: stamp(started + 20), error: None, pid, snapshot: None, stages: vec![StageAt { stage: "download".into(), at: stamp(started) }],
    }
}
fn asked(action: &str, at: i64) -> Request {
    Request { requested_at: stamp(at), ..Request::new(action, "admin", "v1.0.0", Some("v1.0.1")) }
}
const DEAD: Option<u32> = Some(u32::MAX - 7);

#[test]
fn the_state_file_is_read_as_the_updater_writes_it_and_junk_is_ignored() {
    let dir = std::env::temp_dir().join(format!("nabiman-update-state-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    assert!(read_state(&dir).is_none() && read_history(&dir).is_empty());
    // Exactly what packaging/nabiman-update writes (scripts/test-nabiman-update.py checks the writer).
    let written = r#"{"schema":1,"action":"update","stage":"restart","from":"v1.0.0","to":"v1.0.1","started_at":"2026-12-02T09:00:00Z","updated_at":"2026-12-02T09:00:41Z","error":null,"pid":4242,"snapshot":"/var/lib/nabiman-update/snapshots/pre-v1.0.1","stages":[{"stage":"download","at":"2026-12-02T09:00:00Z"},{"stage":"restart","at":"2026-12-02T09:00:41Z"}]}"#;
    std::fs::write(dir.join("state.json"), written).unwrap();
    let state = read_state(&dir).unwrap();
    assert_eq!((state.stage.as_str(), state.to.as_deref(), state.stages.len(), state.finished()), ("restart", Some("v1.0.1"), 2, false));
    for junk in ["", "{", r#"{"schema":2,"action":"update","stage":"done","started_at":"2026-12-02T09:00:00Z","updated_at":"x"}"#,
        r#"{"schema":1,"action":"shell","stage":"done","started_at":"2026-12-02T09:00:00Z","updated_at":"x"}"#,
        r#"{"schema":1,"action":"update","stage":"teleport","started_at":"2026-12-02T09:00:00Z","updated_at":"x"}"#] {
        std::fs::write(dir.join("state.json"), junk).unwrap();
        assert!(read_state(&dir).is_none(), "{junk}");
    }
    let done = written.replace(r#""stage":"restart""#, r#""stage":"done""#);
    let failed = written.replace(r#""stage":"restart""#, r#""stage":"rolled_back""#).replace("null", r#""v1.0.1 did not come up healthy""#);
    std::fs::write(dir.join("history.jsonl"), format!("{done}\nnot json\n{failed}\n")).unwrap();
    let history = read_history(&dir);
    assert_eq!(history.iter().map(|h| h.stage.as_str()).collect::<Vec<_>>(), ["rolled_back", "done"], "newest first");
    assert_eq!(history[0].error.as_deref(), Some("v1.0.1 did not come up healthy"));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_run_is_running_only_while_its_process_exists() {
    let mine = Some(std::process::id());
    assert!(run("update", "switch", 0, mine).running());
    assert!(!run("update", "switch", 0, DEAD).running() && !run("update", "switch", 0, None).running());
    assert!(!run("update", "done", 0, mine).running() && run("update", "done", 0, mine).finished());
}

#[test]
fn a_request_is_shown_from_the_click_until_its_run_ends() {
    let mine = Some(std::process::id());
    let requests = [asked("update", 0)];
    // Just asked: nothing from the updater yet.
    let (progress, _) = view(&requests, None);
    let progress = progress.unwrap();
    assert_eq!((progress.stage.as_str(), progress.running, progress.requested_by.as_deref()), ("requested", true, Some("admin")));
    // An older finished run in the state file does not answer a new request.
    let old = run("update", "done", -3600, DEAD);
    let (progress, last) = view(&requests, Some(&old));
    assert_eq!((progress.unwrap().stage.as_str(), last.unwrap().stage.as_str()), ("requested", "done"));
    // The updater is at work.
    let (progress, last) = view(&requests, Some(&run("update", "health", 2, mine)));
    let progress = progress.unwrap();
    assert_eq!((progress.stage.as_str(), progress.running, progress.requested_by.as_deref(), last), ("health", true, Some("admin"), None));
    // Ended (and the API restarted in between: `requests` came from the file).
    let mut settled = requests.to_vec();
    let finished = settle(&mut settled, Some(&run("update", "done", 2, DEAD)), &[], chrono::Utc::now());
    assert_eq!((finished.len(), settled[0].result.as_deref()), (1, Some("done")));
    let (progress, last) = view(&settled, Some(&run("update", "done", 2, DEAD)));
    assert_eq!((progress, last.unwrap().stage.as_str()), (None, "done"));
    // A run nobody asked the API for (the command line) shows too, without a name.
    let (progress, _) = view(&[], Some(&run("rollback", "restart", 0, mine)));
    assert_eq!(progress.unwrap().requested_by, None);
}

#[test]
fn requests_settle_once_with_how_the_run_ended() {
    let now = chrono::Utc::now();
    let mut requests = vec![asked("update", 0)];
    assert!(settle(&mut requests, None, &[], now).is_empty(), "within the grace time");
    assert!(settle(&mut requests, Some(&run("update", "backup", 1, Some(std::process::id()))), &[], now).is_empty(), "running");
    // Rolled back by itself, with the reason.
    let mut rolled = run("update", "rolled_back", 1, DEAD);
    rolled.error = Some("v1.0.1 did not come up healthy within 60s".into());
    let finished = settle(&mut requests, Some(&rolled), &[], now);
    assert_eq!((finished[0].result.as_deref(), finished[0].error.as_deref()), (Some("rolled_back"), rolled.error.as_deref()));
    assert!(settle(&mut requests, Some(&rolled), &[], now).is_empty(), "only once");
    // Found in the history when the state file has moved on to a later run.
    let mut requests = vec![asked("update", -600)];
    let finished = settle(&mut requests, Some(&run("rollback", "done", -100, DEAD)), &[run("update", "done", -598, DEAD)], now);
    assert_eq!(finished[0].result.as_deref(), Some("done"));
    // Killed in the middle, and never started.
    let mut requests = vec![asked("rollback", 0)];
    let finished = settle(&mut requests, Some(&run("rollback", "restart", 1, DEAD)), &[], now);
    assert_eq!((finished[0].result.as_deref(), finished[0].error.as_deref()), (Some("failed"), Some("the updater stopped during restart")));
    let mut requests = vec![asked("update", -300)];
    let finished = settle(&mut requests, None, &[], now);
    assert_eq!(finished[0].result.as_deref(), Some("not_started"));
    // Another action's run does not answer it.
    let mut requests = vec![asked("update", 0)];
    assert!(settle(&mut requests, Some(&run("rollback", "done", 1, DEAD)), &[], now).is_empty());
}

#[test]
fn history_joins_runs_with_who_asked_and_survives_a_restart() {
    let dir = std::env::temp_dir().join(format!("nabiman-update-requests-{}", uuid::Uuid::new_v4()));
    let mut requests = vec![asked("update", -600), asked("update", -300)];
    requests[1].result = Some("not_started".into());
    write_requests(&dir, &requests).unwrap();
    let loaded = read_requests(&dir);
    assert_eq!(loaded, requests);
    let runs = [run("rollback", "done", -100, DEAD), run("update", "done", -598, DEAD)];
    let list = history(&loaded, &runs);
    assert_eq!(list.iter().map(|e| (e.action.as_str(), e.result.as_str(), e.actor.as_deref())).collect::<Vec<_>>(),
        [("rollback", "done", None), ("update", "not_started", Some("admin")), ("update", "done", Some("admin"))]);
    assert!(read_requests(&dir.join("missing")).is_empty());
    std::fs::remove_dir_all(dir).unwrap();
}
