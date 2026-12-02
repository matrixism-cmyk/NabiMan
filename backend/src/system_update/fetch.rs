//! Fetches the release index and its signature. The request says nothing
//! about this install: a GET with the product name and version as its
//! User-Agent, no cookie, no token, no query. https only (plain http to this
//! machine when a loopback mirror is configured, which tests use), a bounded
//! number of redirects, a deadline and a size limit.

use std::time::Duration;

#[derive(Debug, PartialEq)]
pub(crate) enum FetchError {
    /// 404: nothing published there (a release from before the index existed).
    NotFound,
    Http(u16),
    TooLarge,
    Network(String),
}

impl FetchError {
    pub(crate) fn message(&self, what: &str) -> String {
        match self {
            Self::NotFound => format!("{what} is not published (404)"),
            Self::Http(code) => format!("the release server answered {code} for {what}"),
            Self::TooLarge => format!("{what} is larger than it can be; not read"),
            Self::Network(why) => format!("cannot reach the release server for {what}: {why}"),
        }
    }
}

pub(crate) fn client(url: &str) -> Result<reqwest::Client, String> {
    let https = url.starts_with("https://");
    reqwest::Client::builder()
        .user_agent(concat!("NabiMan/", env!("CARGO_PKG_VERSION")))
        .https_only(https)
        .redirect(reqwest::redirect::Policy::limited(5))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

/// The body at `url`, at most `max` bytes of it.
pub(crate) async fn get(client: &reqwest::Client, url: &str, max: usize) -> Result<Vec<u8>, FetchError> {
    // The cause without the URL's query or any credentials (there are none, but errors print URLs).
    let network = |e: reqwest::Error| FetchError::Network(e.without_url().to_string());
    let mut response = client.get(url).send().await.map_err(network)?;
    match response.status().as_u16() {
        200 => {}
        404 => return Err(FetchError::NotFound),
        code => return Err(FetchError::Http(code)),
    }
    if response.content_length().is_some_and(|n| n > max as u64) {
        return Err(FetchError::TooLarge);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if body.len() + chunk.len() > max {
            return Err(FetchError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}
