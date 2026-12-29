//! Parsing `openpencil://` links into what the app should open, join, or hand to sign-in.

use url::Url;

#[derive(Debug, PartialEq, Eq)]
pub struct DeepLinkOpen {
    pub file: String,
    pub node: Option<String>,
}

/// A collaboration room to open, from `openpencil://join?room=<id>`.
#[derive(Debug, PartialEq, Eq)]
pub struct DeepLinkJoin {
    pub room: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeepLink {
    Open(DeepLinkOpen),
    Join(DeepLinkJoin),
    OAuth(OAuthCallback),
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeepLinkError {
    UnknownAction(String),
    MissingFile,
    AbsolutePath,
    ParentSegment,
    BadExtension,
    BadRoom,
    BadOAuthProvider,
}

/// Room IDs are 32 lowercase base36 characters (`ROOM_ID_LENGTH` and `ROOM_ID_CHARS` in
/// `src/constants.ts`); anything else is refused before it reaches the frontend.
const ROOM_ID_LENGTH: usize = 32;

fn is_room_id(room: &str) -> bool {
    room.len() == ROOM_ID_LENGTH
        && room
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

pub fn parse_deep_link(url: &Url) -> Result<DeepLink, DeepLinkError> {
    // openpencil://<action>?…  → host is the action.
    match url.host_str().unwrap_or("") {
        "open" => parse_open_url(url).map(DeepLink::Open),
        "join" => parse_join_url(url).map(DeepLink::Join),
        "oauth" => parse_oauth_url(url)
            .map(DeepLink::OAuth)
            .ok_or(DeepLinkError::BadOAuthProvider),
        action => Err(DeepLinkError::UnknownAction(action.to_string())),
    }
}

fn parse_join_url(url: &Url) -> Result<DeepLinkJoin, DeepLinkError> {
    let room = url
        .query_pairs()
        .find(|(key, _)| key == "room")
        .map(|(_, value)| value.into_owned())
        .filter(|room| is_room_id(room))
        .ok_or(DeepLinkError::BadRoom)?;
    Ok(DeepLinkJoin { room })
}

/// An OAuth redirect relayed by the web app's callback page: `openpencil://oauth/<provider>?…`.
/// The query goes to the webview untouched; the attempt that started sign-in checks its state.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct OAuthCallback {
    pub provider: String,
    pub query: String,
}

pub fn parse_oauth_url(url: &Url) -> Option<OAuthCallback> {
    if url.host_str() != Some("oauth") {
        return None;
    }
    let provider = url.path().strip_prefix('/')?;
    if provider.is_empty() || !provider.bytes().all(|byte| byte.is_ascii_lowercase()) {
        return None;
    }
    Some(OAuthCallback {
        provider: provider.to_owned(),
        query: url
            .query()
            .map(|query| format!("?{query}"))
            .unwrap_or_default(),
    })
}

pub fn parse_open_url(url: &Url) -> Result<DeepLinkOpen, DeepLinkError> {
    let action = url.host_str().unwrap_or("");
    if action != "open" {
        return Err(DeepLinkError::UnknownAction(action.to_string()));
    }
    let mut file = None;
    let mut node = None;
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "file" => file = Some(v.into_owned()),
            "node" => node = Some(v.into_owned()),
            _ => {}
        }
    }
    let file = file
        .filter(|f| !f.is_empty())
        .ok_or(DeepLinkError::MissingFile)?;
    let is_windows_abs = file.len() > 1 && file.as_bytes()[1] == b':';
    if file.starts_with('/') || file.starts_with('\\') || is_windows_abs {
        return Err(DeepLinkError::AbsolutePath);
    }
    // `.` is refused here as well as in `paths::path_ends_with_segments`: a link that carried one
    // would be queued and then could never match an open tab or a picked file.
    if file.split(['/', '\\']).any(|seg| seg == ".." || seg == ".") {
        return Err(DeepLinkError::ParentSegment);
    }
    let lower = file.to_ascii_lowercase();
    if !(lower.ends_with(".pen") || lower.ends_with(".fig")) {
        return Err(DeepLinkError::BadExtension);
    }
    Ok(DeepLinkOpen {
        file,
        node: node.filter(|n| !n.is_empty()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn oauth(url: &str) -> Option<OAuthCallback> {
        parse_oauth_url(&Url::parse(url).unwrap())
    }

    #[test]
    fn passes_an_oauth_redirect_through_with_its_provider() {
        assert_eq!(
            oauth("openpencil://oauth/openrouter?code=abc&state=xyz"),
            Some(OAuthCallback {
                provider: "openrouter".to_owned(),
                query: "?code=abc&state=xyz".to_owned(),
            })
        );
    }

    #[test]
    fn refuses_an_oauth_link_without_a_plain_provider() {
        assert_eq!(oauth("openpencil://oauth?code=abc"), None);
        assert_eq!(oauth("openpencil://oauth/open/router?code=abc"), None);
        assert_eq!(oauth("openpencil://open?file=a.pen"), None);
    }

    fn parse(s: &str) -> Result<DeepLinkOpen, DeepLinkError> {
        parse_open_url(&Url::parse(s).unwrap())
    }

    #[test]
    fn open_with_file_and_node() {
        assert_eq!(
            parse("openpencil://open?file=web%2Fdesign%2Fhikyo.pen&node=Button%2FPrimary"),
            Ok(DeepLinkOpen {
                file: "web/design/hikyo.pen".into(),
                node: Some("Button/Primary".into())
            })
        );
    }

    #[test]
    fn node_is_optional() {
        assert_eq!(parse("openpencil://open?file=a.pen").unwrap().node, None);
    }

    const ROOM: &str = "abcdefghijklmnopqrstuvwxyz012345";

    #[test]
    fn join_with_room() {
        assert_eq!(
            parse_deep_link(&Url::parse(&format!("openpencil://join?room={ROOM}")).unwrap()),
            Ok(DeepLink::Join(DeepLinkJoin { room: ROOM.into() }))
        );
    }

    #[test]
    fn join_refuses_a_room_that_is_not_a_room_id() {
        for url in [
            "openpencil://join".to_string(),
            "openpencil://join?room=".to_string(),
            "openpencil://join?room=short".to_string(),
            format!("openpencil://join?room={}", ROOM.to_uppercase()),
            format!("openpencil://join?room={ROOM}x"),
            format!("openpencil://join?room={}%2F", &ROOM[..31]),
        ] {
            assert_eq!(
                parse_deep_link(&Url::parse(&url).unwrap()),
                Err(DeepLinkError::BadRoom),
                "{url}"
            );
        }
    }

    #[test]
    fn deep_link_routes_open_and_refuses_other_actions() {
        assert!(matches!(
            parse_deep_link(&Url::parse("openpencil://open?file=a.pen").unwrap()),
            Ok(DeepLink::Open(_))
        ));
        assert_eq!(
            parse_deep_link(&Url::parse("openpencil://export?file=a.pen").unwrap()),
            Err(DeepLinkError::UnknownAction("export".into()))
        );
    }

    #[test]
    fn unknown_action() {
        assert_eq!(
            parse("openpencil://export?file=a.pen"),
            Err(DeepLinkError::UnknownAction("export".into()))
        );
    }

    #[test]
    fn missing_file() {
        assert_eq!(parse("openpencil://open"), Err(DeepLinkError::MissingFile));
    }

    #[test]
    fn dot_segment_refused() {
        // The matcher refuses `.` too, so accepting it here would queue a link that can
        // never resolve against an open tab or a picked file.
        assert_eq!(
            parse("openpencil://open?file=web%2F.%2Fdesign.pen"),
            Err(DeepLinkError::ParentSegment)
        );
    }

    #[test]
    fn absolute_refused() {
        assert_eq!(
            parse("openpencil://open?file=%2FUsers%2Fx%2Fa.pen"),
            Err(DeepLinkError::AbsolutePath)
        );
        assert_eq!(
            parse("openpencil://open?file=C%3A%5Cx%5Ca.pen"),
            Err(DeepLinkError::AbsolutePath)
        );
    }

    #[test]
    fn parent_segment_refused() {
        assert_eq!(
            parse("openpencil://open?file=..%2Fa.pen"),
            Err(DeepLinkError::ParentSegment)
        );
        // The dots themselves percent-encoded: decoding happens before the check.
        assert_eq!(
            parse("openpencil://open?file=%2E%2E%2Fa.pen"),
            Err(DeepLinkError::ParentSegment)
        );
    }

    #[test]
    fn extension_checked() {
        assert_eq!(
            parse("openpencil://open?file=a.txt"),
            Err(DeepLinkError::BadExtension)
        );
        assert!(parse("openpencil://open?file=a.fig").is_ok());
    }
}
