use std::collections::HashMap;

use serde::Serialize;

/// Tauri stores the updater public key as base64 of the minisign `.key.pub`
/// file, which starts with the `untrusted comment:` marker. A placeholder or
/// an empty string means the build cannot verify update signatures yet.
pub const PUBKEY_PREFIX_B64: &str = "dW50cnVzdGVkIGNvbW1lbnQ6";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterInfo {
    pub configured: bool,
    pub current_version: String,
    pub endpoint: Option<String>,
    pub reason: Option<String>,
}

/// Returns `true` only for a structurally valid Tauri updater public key.
/// Signature verification itself stays inside `tauri-plugin-updater`; this is
/// just feature detection so an unsigned/placeholder build never tries to
/// fetch or install updates.
pub fn is_real_updater_pubkey(pubkey: &str) -> bool {
    pubkey.len() >= 64
        && pubkey.starts_with(PUBKEY_PREFIX_B64)
        && pubkey.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'=' | b'-' | b'_')
        })
}

pub fn resolve_updater_info(
    plugins: &HashMap<String, serde_json::Value>,
    current_version: &str,
) -> UpdaterInfo {
    let config = plugins.get("updater");
    let pubkey = config
        .and_then(|value| value.get("pubkey"))
        .and_then(|value| value.as_str())
        .unwrap_or_default();
    let endpoint = config
        .and_then(|value| value.get("endpoints"))
        .and_then(|value| value.as_array())
        .and_then(|endpoints| endpoints.iter().find_map(|value| value.as_str()))
        .map(ToOwned::to_owned);

    if is_real_updater_pubkey(pubkey) {
        UpdaterInfo {
            configured: true,
            current_version: current_version.to_string(),
            endpoint,
            reason: None,
        }
    } else {
        UpdaterInfo {
            configured: false,
            current_version: current_version.to_string(),
            endpoint,
            reason: Some(
                "В эту сборку не встроен публичный ключ подписи обновлений (plugins.updater.pubkey)."
                    .to_string(),
            ),
        }
    }
}

#[tauri::command]
pub fn updater_info(app: tauri::AppHandle) -> UpdaterInfo {
    let version = app.package_info().version.to_string();
    resolve_updater_info(&app.config().plugins.0, &version)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_pubkey() -> String {
        // Base64 of "untrusted comment: minisign public key\nRW...\n" shape.
        format!("{PUBKEY_PREFIX_B64}{}", "A".repeat(80))
    }

    #[test]
    fn accepts_tauri_minisign_public_key() {
        assert!(is_real_updater_pubkey(&sample_pubkey()));
    }

    #[test]
    fn rejects_placeholder_and_malformed_keys() {
        assert!(!is_real_updater_pubkey(""));
        assert!(!is_real_updater_pubkey(
            "REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY"
        ));
        assert!(!is_real_updater_pubkey("dW50cnVzdGVkIGNvbW1lbnQ6"));
        assert!(!is_real_updater_pubkey(&format!(
            "{} with space",
            sample_pubkey()
        )));
        assert!(!is_real_updater_pubkey(
            &sample_pubkey().replacen('d', "e", 1)
        ));
    }

    #[test]
    fn resolves_configured_updater_from_plugin_config() {
        let mut plugins = HashMap::new();
        plugins.insert(
            "updater".to_string(),
            json!({
                "pubkey": sample_pubkey(),
                "endpoints": ["https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json"]
            }),
        );
        let info = resolve_updater_info(&plugins, "0.0.1");
        assert!(info.configured);
        assert_eq!(info.current_version, "0.0.1");
        assert_eq!(
            info.endpoint.as_deref(),
            Some("https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json")
        );
        assert!(info.reason.is_none());
    }

    #[test]
    fn reports_placeholder_config_as_unconfigured() {
        let mut plugins = HashMap::new();
        plugins.insert(
            "updater".to_string(),
            json!({
                "pubkey": "REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY",
                "endpoints": ["https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json"]
            }),
        );
        let info = resolve_updater_info(&plugins, "0.0.1");
        assert!(!info.configured);
        assert!(info.reason.is_some());
        assert_eq!(
            info.endpoint.as_deref(),
            Some("https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json")
        );
    }

    #[test]
    fn reports_missing_plugin_config_as_unconfigured() {
        let info = resolve_updater_info(&HashMap::new(), "0.0.1");
        assert!(!info.configured);
        assert!(info.endpoint.is_none());
    }

    #[test]
    fn checked_in_config_keeps_placeholder_until_release_signing() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("valid tauri.conf.json");
        let pubkey = config["plugins"]["updater"]["pubkey"]
            .as_str()
            .expect("plugins.updater.pubkey must exist");
        assert!(
            !is_real_updater_pubkey(pubkey),
            "repository config must not contain a real-looking updater key; inject it at release time"
        );
        let endpoint = config["plugins"]["updater"]["endpoints"][0]
            .as_str()
            .expect("plugins.updater.endpoints[0] must exist");
        assert!(endpoint.starts_with("https://"));
        assert!(endpoint.ends_with("/releases/latest/download/latest.json"));
    }
}
