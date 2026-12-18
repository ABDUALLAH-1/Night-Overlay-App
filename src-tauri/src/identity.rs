//! The player identity Rust reports in `game-session-update` comes from the
//! signed-in account on the backend, never from what the UI says: the stored
//! session token is sent to `GET /api/auth/me` and that answer is the identity.

use reqwest::Url;
use serde::Deserialize;
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub roblox_id: String,
    pub roblox_username: String,
}

#[derive(Deserialize)]
struct MeResponse {
    account: MeAccount,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MeAccount {
    roblox_id: serde_json::Value,
    username: String,
}

fn is_roblox_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())
}

/// Reads the account out of an `/api/auth/me` body. The Roblox id may come
/// as a string or a number.
pub fn parse_me(body: &str) -> Result<Identity, String> {
    let me: MeResponse =
        serde_json::from_str(body).map_err(|_| "unexpected sign-in check answer".to_string())?;
    let roblox_id = match me.account.roblox_id {
        serde_json::Value::String(id) => id,
        serde_json::Value::Number(id) => id.to_string(),
        _ => String::new(),
    };
    let roblox_username = me.account.username.trim().to_string();
    if !is_roblox_id(&roblox_id) || roblox_username.is_empty() {
        return Err("the signed-in account has no Roblox identity".to_string());
    }
    Ok(Identity { roblox_id, roblox_username })
}

/// The UI may still say who it thinks is signed in; a different id is refused
/// so a page in the overlay cannot pose as another player.
pub fn check_claim(claimed_id: Option<&str>, verified: &Identity) -> Result<(), String> {
    match claimed_id.map(str::trim) {
        Some(id) if !id.is_empty() && id != verified.roblox_id => {
            Err("identity does not match the signed-in account".to_string())
        }
        _ => Ok(()),
    }
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("NightOS-Overlay/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

/// Asks the backend who the stored session token belongs to.
pub async fn fetch_signed_in(backend: &str) -> Result<Identity, String> {
    let token = crate::session::stored_session_token()?.ok_or("not signed in")?;
    let url = Url::parse(backend)
        .and_then(|base| base.join("/api/auth/me"))
        .map_err(|_| "invalid backend URL".to_string())?;

    let response = client()
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|err| format!("could not reach the sign-in check: {err}"))?;
    if !response.status().is_success() {
        return Err(format!("sign-in check refused ({})", response.status().as_u16()));
    }
    let body = response
        .text()
        .await
        .map_err(|err| format!("could not read the sign-in check: {err}"))?;
    parse_me(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn me(id: &str, username: &str) -> String {
        format!(r#"{{"account":{{"accountId":"a1","robloxId":{id},"username":"{username}"}},"session":{{}}}}"#)
    }

    #[test]
    fn the_backend_answer_is_the_identity() {
        let expected = Identity { roblox_id: "123456".into(), roblox_username: "Night_Player".into() };
        assert_eq!(parse_me(&me("\"123456\"", "Night_Player")).unwrap(), expected);
        assert_eq!(parse_me(&me("123456", "Night_Player")).unwrap(), expected);
    }

    #[test]
    fn answers_without_a_roblox_identity_are_refused() {
        assert!(parse_me(&me("\"\"", "x")).is_err());
        assert!(parse_me(&me("\"12a\"", "x")).is_err());
        assert!(parse_me(&me("\"1\"", "  ")).is_err());
        assert!(parse_me(&me("null", "x")).is_err());
        assert!(parse_me(r#"{"error":"session_invalid"}"#).is_err());
    }

    #[test]
    fn a_different_claimed_player_is_refused() {
        let verified = Identity { roblox_id: "1".into(), roblox_username: "a".into() };
        assert!(check_claim(Some("1"), &verified).is_ok());
        assert!(check_claim(None, &verified).is_ok());
        assert!(check_claim(Some(""), &verified).is_ok());
        assert!(check_claim(Some("2"), &verified).is_err());
    }
}
