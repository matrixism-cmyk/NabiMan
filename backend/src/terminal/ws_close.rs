//! Ending a bridge's WebSocket once.
//!
//! A bridge closes its socket from a timer: the access check every few
//! milliseconds, the session limit. When the worker thread was busy for
//! longer than the timer's period (a slow request on the same thread, a held
//! lock), actix runs the timer's closure once for every period it missed, in
//! the same poll, and the actor stops only after that. A plain
//! `ctx.close(..); ctx.stop();` then puts the Close frame on the wire twice.
//! A browser treats any frame after a Close as a protocol error and reports
//! 1006 (connection lost) instead of the code it was sent: the terminal
//! retried instead of saying that access was revoked, and the
//! account-deletion smoke saw 1006 where it requires 1008 (CI, 2026-12-04).

use actix::{Actor, ActorContext};
use actix_web_actors::ws;

/// Whether this socket was already closed from our side.
pub(crate) fn ended<A>(ctx: &ws::WebsocketContext<A>) -> bool
where
    A: Actor<Context = ws::WebsocketContext<A>>,
{
    ctx.state().stopping()
}

/// Sends the Close frame and stops the actor. Does nothing when that has
/// already happened, so nothing follows the Close frame.
pub(crate) fn close_once<A>(ctx: &mut ws::WebsocketContext<A>, reason: Option<ws::CloseReason>)
where
    A: Actor<Context = ws::WebsocketContext<A>>,
{
    if ended(ctx) {
        return;
    }
    ctx.close(reason);
    ctx.stop();
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix::{AsyncContext, StreamHandler};
    use actix_web::{error::PayloadError, web::Bytes};
    use futures::StreamExt;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    type End = fn(&mut ws::WebsocketContext<Timed>);

    /// A bridge reduced to its access timer.
    struct Timed {
        revoked: Arc<AtomicBool>,
        end: End,
    }
    impl Actor for Timed {
        type Context = ws::WebsocketContext<Self>;
        fn started(&mut self, ctx: &mut Self::Context) {
            ctx.run_interval(Duration::from_millis(30), |act, ctx| {
                if act.revoked.load(Ordering::SeqCst) {
                    (act.end)(ctx);
                }
            });
        }
    }
    impl StreamHandler<Result<ws::Message, ws::ProtocolError>> for Timed {
        fn handle(&mut self, _: Result<ws::Message, ws::ProtocolError>, _: &mut Self::Context) {}
    }

    fn policy() -> Option<ws::CloseReason> {
        Some(ws::CloseReason { code: ws::CloseCode::Policy, description: Some("revoked".into()) })
    }

    /// What the browser is sent, as (opcode, payload), when access is revoked
    /// while the worker thread is busy for several timer periods.
    async fn sent_after_a_stall(end: End) -> Vec<(u8, Vec<u8>)> {
        let revoked = Arc::new(AtomicBool::new(false));
        let actor = Timed { revoked: revoked.clone(), end };
        let mut out = Box::pin(ws::WebsocketContext::create(actor, futures::stream::pending::<Result<Bytes, PayloadError>>()));
        // Starts the actor and its timer.
        assert!(futures::poll!(out.next()).is_pending());
        revoked.store(true, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(200));
        let mut bytes = Vec::new();
        let all = async {
            while let Some(chunk) = out.next().await {
                bytes.extend_from_slice(&chunk.unwrap());
            }
        };
        tokio::time::timeout(Duration::from_secs(10), all).await.expect("the socket ends");
        // Server frames are unmasked, and these are short.
        let mut frames = Vec::new();
        let mut rest = &bytes[..];
        while rest.len() >= 2 {
            let len = (rest[1] & 0x7f) as usize;
            assert!(len < 126 && rest.len() >= 2 + len);
            frames.push((rest[0] & 0x0f, rest[2..2 + len].to_vec()));
            rest = &rest[2 + len..];
        }
        frames
    }

    #[actix_web::test]
    async fn a_timer_that_catches_up_after_a_stall_sends_one_close_frame() {
        let frames = sent_after_a_stall(|ctx| close_once(ctx, policy())).await;
        assert_eq!(frames.len(), 1, "exactly one frame: {frames:?}");
        assert_eq!(frames[0].0, 8, "a Close frame");
        assert_eq!(&frames[0].1[..2], &1008u16.to_be_bytes()[..], "with the policy code");
    }

    /// Why `close_once` exists. If this stops failing the way it does (actix
    /// no longer repeats a late timer), the test above no longer proves
    /// anything and should be rewritten.
    #[actix_web::test]
    async fn the_plain_pair_repeats_the_close_frame() {
        let frames = sent_after_a_stall(|ctx| {
            ctx.close(policy());
            ctx.stop();
        })
        .await;
        assert!(frames.len() > 1 && frames.iter().all(|f| f.0 == 8), "{frames:?}");
    }
}
