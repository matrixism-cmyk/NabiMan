use super::*;
use actix_web::{test, web, App};
use std::sync::atomic::{AtomicUsize, Ordering};

fn sh(script: &str) -> Command {
    let mut c = Command::new("/bin/sh");
    c.args(["-c", script]);
    c
}

fn alive(pid: i32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}

#[actix_web::test]
async fn the_first_success_is_yes_and_a_missing_tool_is_no() {
    assert_eq!(any_succeeds(vec![sh("exit 1"), sh("exit 0")]).await, Found::Yes);
    assert_eq!(any_succeeds(vec![sh("exit 1")]).await, Found::No);
    assert_eq!(any_succeeds(vec![Command::new("/nonexistent/nabiman-no-such-tool")]).await, Found::No);
    assert_eq!(any_succeeds(vec![]).await, Found::No);
}

#[actix_web::test]
async fn a_command_past_its_deadline_is_no_answer_and_is_stopped_and_reaped() {
    let dir = std::env::temp_dir().join(format!("nabiman-availability-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let pidfile = dir.join("pids");
    // Like `docker info` waiting on its daemon, with a child of its own.
    let script = format!("sleep 600 & echo $$ $! > {}; wait", pidfile.display());
    let started = Instant::now();
    let found = any_succeeds_within(vec![sh(&script)], Duration::from_millis(300)).await;
    assert_eq!(found, Found::NoAnswer);
    assert!(started.elapsed() < Duration::from_secs(5), "took {:?}", started.elapsed());
    let pids: Vec<i32> = std::fs::read_to_string(&pidfile).unwrap().split_whitespace().map(|p| p.parse().unwrap()).collect();
    assert_eq!(pids.len(), 2);
    // The command itself was waited for before the answer came back: its pid
    // is gone, not a zombie (which `kill -0` would still find).
    assert!(!alive(pids[0]), "the command was reaped");
    let gone = Instant::now();
    while alive(pids[1]) && gone.elapsed() < Duration::from_secs(2) {
        actix_web::rt::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(!alive(pids[1]), "its child was stopped too");
    // A later success still wins over an earlier silence.
    assert_eq!(any_succeeds_within(vec![sh("sleep 600"), sh("exit 0")], Duration::from_millis(200)).await, Found::Yes);
    let _ = std::fs::remove_dir_all(dir);
}

#[actix_web::test]
async fn everyone_who_asks_meanwhile_shares_one_look_and_the_answer_is_kept() {
    let probe = Probe::new("test");
    let looks = AtomicUsize::new(0);
    let look = || {
        looks.fetch_add(1, Ordering::SeqCst);
        any_succeeds(vec![sh("sleep 0.4")])
    };
    let fresh = Duration::from_secs(60);
    let (a, b, c) = futures::join!(probe.ask(fresh, look), probe.ask(fresh, look), probe.ask(fresh, look));
    assert_eq!((a, b, c), (Found::Yes, Found::Yes, Found::Yes));
    assert_eq!(looks.load(Ordering::SeqCst), 1, "one command for three askers");
    // Fresh: answered from what is kept, without a command.
    let started = Instant::now();
    assert_eq!(probe.ask(fresh, look).await, Found::Yes);
    assert_eq!(looks.load(Ordering::SeqCst), 1);
    assert!(started.elapsed() < Duration::from_millis(200));
    // No longer fresh: the host is asked again, and the new answer replaces the old.
    assert_eq!(probe.ask(Duration::ZERO, || any_succeeds(vec![sh("exit 1")])).await, Found::No);
    assert_eq!(probe.ask(fresh, look).await, Found::No);
    assert_eq!(looks.load(Ordering::SeqCst), 1);
}

#[actix_web::test]
async fn an_asker_who_leaves_does_not_strand_the_others() {
    let probe = Probe::new("test");
    let look = || any_succeeds(vec![sh("sleep 0.3")]);
    let fresh = Duration::from_secs(60);
    // The first asker gives up at once (its connection closed).
    assert!(actix_web::rt::time::timeout(Duration::from_millis(20), probe.ask(fresh, look)).await.is_err());
    // The next one joins the look already in flight and gets its answer.
    let never = || -> BoxFuture<'static, Found> { panic!("a second look was started") };
    assert_eq!(probe.ask(fresh, never).await, Found::Yes);
    assert_eq!(probe.ask(fresh, never).await, Found::Yes, "and it is kept");
}

static SLOW: Probe = Probe::new("slow tool");

/// The bug this module answers: a slow `docker info` held the HTTP worker, so
/// every other request of that worker waited with it.
#[actix_web::test]
async fn a_slow_probe_answers_at_its_deadline_and_the_worker_serves_others_meanwhile() {
    let app = test::init_service(
        App::new()
            .route("/available", web::get().to(|| async { SLOW.respond(|| any_succeeds(vec![sh("sleep 600")])).await }))
            .route("/fast", web::get().to(|| async { "ok" })),
    )
    .await;
    let started = Instant::now();
    let slow = async {
        let body: serde_json::Value = test::call_and_read_body_json(&app, test::TestRequest::get().uri("/available").to_request()).await;
        (body, started.elapsed())
    };
    let fast = async {
        // Asked while the probe's command is running, on the same (only) thread.
        actix_web::rt::time::sleep(Duration::from_millis(200)).await;
        let mut took = Vec::new();
        for _ in 0..5 {
            let asked = Instant::now();
            let body = test::call_and_read_body(&app, test::TestRequest::get().uri("/fast").to_request()).await;
            assert_eq!(body, "ok");
            took.push(asked.elapsed());
        }
        (took, started.elapsed())
    };
    let ((body, slow_took), (fast_took, fast_done)) = futures::join!(slow, fast);
    assert!(fast_done < Duration::from_secs(2), "other requests were answered while the probe ran: {fast_done:?}");
    assert!(fast_took.iter().all(|t| *t < Duration::from_millis(500)), "{fast_took:?}");
    let limit = deadline::AVAILABILITY;
    assert!(slow_took >= limit && slow_took < limit + Duration::from_secs(4), "answered at the deadline: {slow_took:?}");
    assert_eq!(body["success"], true);
    assert_eq!(body["data"], false);
    assert!(body["message"].as_str().unwrap().contains("did not answer within 3s"), "{body}");
    // The silence is kept too: the next page load is answered at once, without another command.
    let asked = Instant::now();
    let again: serde_json::Value = test::call_and_read_body_json(&app, test::TestRequest::get().uri("/available").to_request()).await;
    assert_eq!(again["data"], false);
    assert!(asked.elapsed() < Duration::from_millis(500));
}
