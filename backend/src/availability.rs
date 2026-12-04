//! "Is this installed and up?" for the page-load probes
//! (`GET /api/{containers,mail,database,dns}/available`).
//!
//! Every page load asks all of them, so each probe runs its command off the
//! HTTP worker, for at most `deadline::AVAILABILITY`, one run at a time
//! however many pages ask, and keeps the answer for `FRESH`. A command that
//! does not answer in time reads as "not available", and says so.
use crate::bounded_command::{deadline, OutputOffThread};
use crate::lock_safe::LockExt;
use crate::models::ApiResponse;
use actix_web::HttpResponse;
use futures::future::{BoxFuture, FutureExt, Shared};
use std::{
    process::Command,
    sync::Mutex,
    time::{Duration, Instant},
};

/// How long an answer is given again without asking the host.
pub(crate) const FRESH: Duration = Duration::from_secs(30);

/// Longer than any look can run (a few commands of `deadline::AVAILABILITY`
/// each, plus the time to stop them).
const ABANDONED: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Found {
    Yes,
    No,
    /// The command was stopped at its deadline; nothing is known.
    NoAnswer,
}

type Look = Shared<BoxFuture<'static, Found>>;

pub(crate) struct Probe {
    name: &'static str,
    state: Mutex<State>,
}

struct State {
    last: Option<(Instant, Found)>,
    /// The look in flight and when it began, shared by everyone who asks meanwhile.
    running: Option<(Instant, Look)>,
}

impl Probe {
    pub(crate) const fn new(name: &'static str) -> Self {
        Self { name, state: Mutex::new(State { last: None, running: None }) }
    }

    /// The kept answer while fresh; otherwise the answer of the one look in
    /// flight, started with `look` if there is none.
    pub(crate) async fn ask(&self, fresh: Duration, look: impl FnOnce() -> BoxFuture<'static, Found>) -> Found {
        let running = {
            let mut state = self.state.lock_safe();
            if let Some((at, found)) = state.last {
                if at.elapsed() < fresh {
                    return found;
                }
            }
            // A look nobody waited for to its end (every asker went away) has
            // an old answer by now: it is not handed out as a new one.
            if state.running.as_ref().is_some_and(|(began, _)| began.elapsed() >= ABANDONED) {
                state.running = None;
            }
            state.running.get_or_insert_with(|| (Instant::now(), look().shared())).1.clone()
        };
        let found = running.clone().await;
        let mut state = self.state.lock_safe();
        if state.running.as_ref().is_some_and(|(_, r)| r.ptr_eq(&running)) {
            state.running = None;
            state.last = Some((Instant::now(), found));
            if found == Found::NoAnswer {
                log_warn!("availability", "probe got no answer in time; reported as not available", probe = self.name, deadline_s = deadline::AVAILABILITY.as_secs());
            }
        }
        found
    }

    /// The answer in the shape the pages read: `data` is the boolean, and
    /// `message` says when it is "no" only because nothing answered.
    pub(crate) async fn respond(&self, look: impl FnOnce() -> BoxFuture<'static, Found>) -> HttpResponse {
        let found = self.ask(FRESH, look).await;
        let mut answer = ApiResponse::ok(found == Found::Yes);
        if found == Found::NoAnswer {
            answer.message = format!("{} did not answer within {}s; reported as not available", self.name, deadline::AVAILABILITY.as_secs());
        }
        HttpResponse::Ok().json(answer)
    }
}

/// `Yes` as soon as one command exits successfully; each runs on the blocking
/// pool and is stopped (its whole process group) at `deadline::AVAILABILITY`.
pub(crate) fn any_succeeds(commands: Vec<Command>) -> BoxFuture<'static, Found> {
    any_succeeds_within(commands, deadline::AVAILABILITY)
}

pub(crate) fn any_succeeds_within(commands: Vec<Command>, each: Duration) -> BoxFuture<'static, Found> {
    async move {
        let mut found = Found::No;
        for mut command in commands {
            match command.output_off_thread(each).await {
                Ok(out) if out.status.success() => return Found::Yes,
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => found = Found::NoAnswer,
                _ => (),
            }
        }
        found
    }
    .boxed()
}

#[cfg(test)]
#[path = "availability_tests.rs"]
mod tests;
