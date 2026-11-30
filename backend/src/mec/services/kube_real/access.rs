//! What this connection is allowed to do, asked of the cluster itself.

use super::client::upstream_err;
use crate::mec::services::{ServiceError, ServiceResult};
use k8s_openapi::api::authorization::v1::{
    ResourceAttributes, SelfSubjectAccessReview, SelfSubjectAccessReviewSpec,
};
use kube::api::PostParams;
use kube::{Api, Client};

/// The question: may I create a namespace? Creating one is the first step of
/// every tenant, and an account that may only read is refused it.
pub(super) fn review() -> SelfSubjectAccessReview {
    SelfSubjectAccessReview {
        spec: SelfSubjectAccessReviewSpec {
            resource_attributes: Some(ResourceAttributes {
                verb: Some("create".into()),
                resource: Some("namespaces".into()),
                ..Default::default()
            }),
            ..Default::default()
        },
        ..Default::default()
    }
}

/// The cluster's answer. A review that comes back without a status answered
/// nothing, and is an error rather than a "no".
pub(super) fn verdict(answer: &SelfSubjectAccessReview) -> ServiceResult<bool> {
    answer
        .status
        .as_ref()
        .map(|s| s.allowed)
        .ok_or_else(|| ServiceError::Upstream {
            source: "kubernetes".into(),
            message: "access review returned no status".into(),
        })
}

/// A `SelfSubjectAccessReview` is a question, not a change: the cluster stores
/// nothing, and every signed-in account may ask about itself.
pub(super) async fn can_create_namespaces(client: &Client) -> ServiceResult<bool> {
    let api: Api<SelfSubjectAccessReview> = Api::all(client.clone());
    let answer = api
        .create(&PostParams::default(), &review())
        .await
        .map_err(upstream_err)?;
    verdict(&answer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use k8s_openapi::api::authorization::v1::SubjectAccessReviewStatus;

    #[test]
    fn asks_only_whether_a_namespace_may_be_created() {
        let v = serde_json::to_value(review()).unwrap();
        assert_eq!(v["kind"], "SelfSubjectAccessReview");
        assert_eq!(v["apiVersion"], "authorization.k8s.io/v1");
        assert_eq!(
            v["spec"]["resourceAttributes"],
            serde_json::json!({ "verb": "create", "resource": "namespaces" })
        );
    }

    #[test]
    fn reads_allowed_and_denied_and_refuses_to_guess() {
        let with = |allowed| SelfSubjectAccessReview {
            status: Some(SubjectAccessReviewStatus {
                allowed,
                ..Default::default()
            }),
            ..review()
        };
        assert!(verdict(&with(true)).unwrap());
        assert!(!verdict(&with(false)).unwrap());
        assert!(verdict(&review()).is_err());
    }
}
