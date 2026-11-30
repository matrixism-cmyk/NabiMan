//! Whether the cluster connection may change anything, remembered for a few
//! minutes so the health summary every MEC page reads does not ask the cluster
//! each time. Found by an access review (`KubeService::can_write`), never by
//! attempting a write.

use super::services::ServiceResult;
use crate::lock_safe::LockExt;
use std::future::Future;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// An answer holds this long: rights change rarely, and a page that still says
/// "read only" three minutes after a role was granted is no harm.
const ANSWER_FOR: Duration = Duration::from_secs(180);
/// A failed question is asked again sooner.
const UNKNOWN_FOR: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct WriteAccess {
    last: Mutex<Option<(Instant, Option<bool>)>>,
}

impl WriteAccess {
    /// `Some(true)` may write, `Some(false)` read only, `None` unknown (the
    /// question could not be asked). `probe` runs only when the last answer
    /// has aged out.
    pub async fn get<F, Fut>(&self, probe: F) -> Option<bool>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = ServiceResult<bool>>,
    {
        self.get_at(Instant::now(), probe).await
    }

    async fn get_at<F, Fut>(&self, now: Instant, probe: F) -> Option<bool>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = ServiceResult<bool>>,
    {
        if let Some((at, answer)) = *self.last.lock_safe() {
            let keep = if answer.is_some() { ANSWER_FOR } else { UNKNOWN_FOR };
            if now.saturating_duration_since(at) < keep {
                return answer;
            }
        }
        let answer = probe().await.ok();
        *self.last.lock_safe() = Some((now, answer));
        answer
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mec::services::ServiceError;
    use std::sync::atomic::{AtomicU32, Ordering};

    async fn ask(
        access: &WriteAccess,
        at: Instant,
        asked: &AtomicU32,
        answer: ServiceResult<bool>,
    ) -> Option<bool> {
        access
            .get_at(at, || async {
                asked.fetch_add(1, Ordering::SeqCst);
                answer
            })
            .await
    }

    #[tokio::test]
    async fn allowed_and_denied_are_remembered_for_a_few_minutes() {
        for verdict in [true, false] {
            let (access, asked, t0) = (WriteAccess::default(), AtomicU32::new(0), Instant::now());
            assert_eq!(ask(&access, t0, &asked, Ok(verdict)).await, Some(verdict));
            // Within the window the cluster is not asked again, whatever it would say.
            let later = t0 + Duration::from_secs(179);
            assert_eq!(ask(&access, later, &asked, Ok(!verdict)).await, Some(verdict));
            assert_eq!(asked.load(Ordering::SeqCst), 1);
            // After it, the new answer is taken.
            let after = t0 + Duration::from_secs(181);
            assert_eq!(ask(&access, after, &asked, Ok(!verdict)).await, Some(!verdict));
            assert_eq!(asked.load(Ordering::SeqCst), 2);
        }
    }

    #[tokio::test]
    async fn a_failed_probe_is_unknown_and_retried_sooner() {
        let (access, asked, t0) = (WriteAccess::default(), AtomicU32::new(0), Instant::now());
        let down = || Err(ServiceError::upstream("kubernetes", "timed out"));
        assert_eq!(ask(&access, t0, &asked, down()).await, None);
        // Remembered: a burst of page loads does not hammer a cluster that is away.
        assert_eq!(ask(&access, t0 + Duration::from_secs(29), &asked, Ok(true)).await, None);
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        // But only briefly: unknown never sticks for the full window.
        assert_eq!(
            ask(&access, t0 + Duration::from_secs(31), &asked, Ok(false)).await,
            Some(false)
        );
        assert_eq!(asked.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn an_unconfigured_cluster_is_unknown_not_read_only() {
        let kube = crate::mec::services::unavailable::UnavailableService::new("kubernetes", "x");
        let access = WriteAccess::default();
        use crate::mec::services::kube_service::KubeService;
        assert_eq!(access.get(|| kube.can_write()).await, None);
        let mock = crate::mec::services::KubeMock::new();
        assert_eq!(WriteAccess::default().get(|| mock.can_write()).await, Some(true));
    }
}
