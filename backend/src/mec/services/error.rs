use std::fmt;

#[derive(Debug, Clone)]
pub enum ServiceError {
    NotFound(String),
    Forbidden(String),
    Conflict(String),
    Upstream {
        source: String,
        message: String,
    },
    #[allow(dead_code)]
    Unauthorized(String),
    InvalidInput(String),
    Unavailable(String),
    /// An outside system this install has no (usable) connection settings for.
    /// Answers like `Unavailable`, and also says which system it is.
    NotConfigured {
        system: String,
        message: String,
    },
    /// The outside system refused the request for lack of rights (HTTP 403) —
    /// for example a cluster that NabiMan may only read.
    ForbiddenUpstream {
        source: String,
        message: String,
    },
    Internal(String),
}

pub type ServiceResult<T> = Result<T, ServiceError>;

impl fmt::Display for ServiceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Forbidden(s) => write!(f, "forbidden: {}", s),
            Self::NotFound(s) => write!(f, "not found: {}", s),
            Self::Conflict(s) => write!(f, "conflict: {}", s),
            Self::Upstream { source, message } => {
                write!(f, "upstream {} error: {}", source, message)
            }
            Self::Unauthorized(s) => write!(f, "unauthorized: {}", s),
            Self::InvalidInput(s) => write!(f, "invalid input: {}", s),
            Self::Unavailable(s) => write!(f, "unavailable: {}", s),
            Self::NotConfigured { system, message } => {
                write!(f, "unavailable: {}: {}", system, message)
            }
            Self::ForbiddenUpstream { source, message } => {
                write!(f, "{} refused the request: {}", source, message)
            }
            Self::Internal(s) => write!(f, "internal: {}", s),
        }
    }
}

impl std::error::Error for ServiceError {}

impl ServiceError {
    pub fn http_status(&self) -> u16 {
        match self {
            Self::Forbidden(_) => 403,
            Self::NotFound(_) => 404,
            Self::Conflict(_) => 409,
            Self::Unauthorized(_) => 401,
            Self::InvalidInput(_) => 400,
            Self::Unavailable(_) | Self::NotConfigured { .. } => 503,
            Self::ForbiddenUpstream { .. } => 403,
            Self::Upstream { .. } => 502,
            Self::Internal(_) => 500,
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Forbidden(_) => "FORBIDDEN",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Conflict(_) => "CONFLICT",
            Self::Upstream { .. } => "UPSTREAM_ERROR",
            Self::Unauthorized(_) => "UNAUTHORIZED",
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::Unavailable(_) | Self::NotConfigured { .. } => "UNAVAILABLE",
            Self::ForbiddenUpstream { .. } => "FORBIDDEN_UPSTREAM",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }

    /// Which outside system failed and why, when the error itself says so:
    /// `not_configured`, `unreachable` (it did not answer, or answered with an
    /// error) or `forbidden`.
    pub fn outage(&self) -> Option<(&str, &'static str)> {
        match self {
            Self::NotConfigured { system, .. } => Some((system, "not_configured")),
            Self::Upstream { source, .. } => Some((source, "unreachable")),
            Self::ForbiddenUpstream { source, .. } => Some((source, "forbidden")),
            _ => None,
        }
    }

    /// The same, for a caller that knows which system it was asking: a failure
    /// to reach it at all (`Unavailable`) is `unreachable` too. `None` for
    /// errors that are not about the system being away (not found, bad input…).
    pub fn outage_of(&self, system: &str) -> Option<UnavailablePart> {
        let (system, reason) = match (self.outage(), self) {
            (Some((own, reason)), _) => (own.to_string(), reason),
            (None, Self::Unavailable(_)) => (system.to_string(), "unreachable"),
            _ => return None,
        };
        Some(UnavailablePart {
            system,
            reason: reason.to_string(),
            message: self.to_string(),
        })
    }

    #[allow(dead_code)]
    pub fn upstream(source: &str, message: impl Into<String>) -> Self {
        Self::Upstream {
            source: source.to_string(),
            message: message.into(),
        }
    }
}

/// One part of an answer that is missing because the system it comes from is
/// not connected: the answer carries a list of these beside what it does have.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct UnavailablePart {
    pub system: String,
    /// `not_configured` | `unreachable` | `forbidden`
    pub reason: String,
    pub message: String,
}

impl From<rusqlite::Error> for ServiceError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Internal(format!("sqlite: {}", e))
    }
}

impl From<serde_json::Error> for ServiceError {
    fn from(e: serde_json::Error) -> Self {
        Self::Internal(format!("json: {}", e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_status_mapping() {
        assert_eq!(ServiceError::NotFound("x".into()).http_status(), 404);
        assert_eq!(ServiceError::Conflict("x".into()).http_status(), 409);
        assert_eq!(ServiceError::Internal("x".into()).http_status(), 500);
        assert_eq!(
            ServiceError::Upstream {
                source: "k8s".into(),
                message: "m".into()
            }
            .http_status(),
            502
        );
    }

    #[test]
    fn an_unconfigured_system_is_still_a_503_and_names_itself() {
        let e = ServiceError::NotConfigured {
            system: "rancher".into(),
            message: "configure URL and token".into(),
        };
        assert_eq!(e.http_status(), 503);
        assert_eq!(e.code(), "UNAVAILABLE");
        assert_eq!(e.to_string(), "unavailable: rancher: configure URL and token");
        assert_eq!(e.outage(), Some(("rancher", "not_configured")));
    }

    #[test]
    fn an_upstream_refusal_has_its_own_code() {
        let e = ServiceError::ForbiddenUpstream {
            source: "kubernetes".into(),
            message: "namespaces is forbidden".into(),
        };
        assert_eq!(e.http_status(), 403);
        assert_eq!(e.code(), "FORBIDDEN_UPSTREAM");
        assert_eq!(e.outage(), Some(("kubernetes", "forbidden")));
    }

    #[test]
    fn outage_of_fills_in_the_system_the_caller_asked() {
        let down = ServiceError::Unavailable("harbor http: timed out".into());
        let part = down.outage_of("harbor").unwrap();
        assert_eq!((part.system.as_str(), part.reason.as_str()), ("harbor", "unreachable"));
        let err = ServiceError::upstream("axgate", "ssh closed");
        assert_eq!(err.outage_of("axgate").unwrap().reason, "unreachable");
        assert!(ServiceError::NotFound("x".into()).outage_of("harbor").is_none());
        assert!(ServiceError::InvalidInput("x".into()).outage_of("harbor").is_none());
    }

    #[test]
    fn code_mapping() {
        assert_eq!(ServiceError::NotFound("x".into()).code(), "NOT_FOUND");
    }
}
