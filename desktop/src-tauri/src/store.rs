// Server URL persistence (Task 2 of the desktop plan): validation, the
// on-disk config store, and the two Tauri commands the Settings window
// (desktop/src/settings.js) calls to read/write it.
use tauri::{AppHandle, Manager};
use tauri_plugin_store::StoreExt;
use url::Url;

/// Guidon Cloud - the default server URL for a first run / empty store.
const DEFAULT_SERVER_URL: &str = "https://useguidon.com";
/// Local config file backing the Store plugin, resolved under the app's
/// data directory (`com.guidon.desktop`, per tauri.conf.json's identifier).
pub(crate) const STORE_FILE: &str = "config.json";
/// Key the chosen server URL is persisted under inside that store.
const SERVER_URL_KEY: &str = "server_url";
/// Whether the app runs on the local server (local.rs) instead of `server_url`.
const LOCAL_MODE_KEY: &str = "local_mode";
/// Whether the small Tasks window (windows.rs) stays above other windows.
const TASKS_ON_TOP_KEY: &str = "tasks_window_on_top";

/// Validate that `raw` is a plausible http(s) server URL, returning the
/// parsed, normalized `Url` on success.
///
/// Parses first and checks `scheme()` afterwards, rather than a prefix
/// check on the raw string, so casing doesn't matter: `Url::parse`
/// lowercases the scheme per the URL spec, so `HTTP://...` is accepted the
/// same as `http://...`. This has to agree with the client-side check in
/// settings.js's `isPlausibleUrl`, which is already case-insensitive - a
/// case-sensitive prefix check here previously let a user type
/// `HTTP://...`, pass the JS-side check, and then have the form submit
/// only to be rejected by this command.
fn validate_server_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Server URL must start with http:// or https://".into());
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return Err("Server URL must include a host".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Server URL must not contain a username or password".into());
    }
    if parsed.query().is_some() {
        return Err("Server URL must not contain query parameters".into());
    }
    if parsed.fragment().is_some() {
        return Err("Server URL must not contain a fragment".into());
    }
    Ok(parsed)
}

/// Read the currently persisted server URL, falling back to Guidon Cloud if
/// the store is empty (first run) or holds something invalid.
pub(crate) fn stored_server_url(app: &AppHandle) -> Url {
    app.store(STORE_FILE)
        .ok()
        .and_then(|store| store.get(SERVER_URL_KEY))
        .and_then(|value| value.as_str().map(str::to_string))
        .and_then(|raw| validate_server_url(&raw).ok())
        .unwrap_or_else(|| Url::parse(DEFAULT_SERVER_URL).expect("default URL is valid"))
}

/// "Always use this computer". Off by default: the windows show the server
/// and move to the local copy only while it doesn't answer (connectivity.rs).
pub(crate) fn stored_local_mode(app: &AppHandle) -> bool {
    app.store(STORE_FILE)
        .ok()
        .and_then(|store| store.get(LOCAL_MODE_KEY))
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
}

/// The server the app windows show: the local server when it is always
/// used or the stored one doesn't answer, otherwise the stored server URL.
pub(crate) fn active_server_url(app: &AppHandle) -> Url {
    match crate::local::running_url() {
        Some(local) if stored_local_mode(app) || crate::connectivity::offline() => local.clone(),
        _ => stored_server_url(app),
    }
}

/// Defaults to on: the Tasks window is meant to sit beside the editor/engine.
pub(crate) fn stored_tasks_on_top(app: &AppHandle) -> bool {
    app.store(STORE_FILE)
        .ok()
        .and_then(|store| store.get(TASKS_ON_TOP_KEY))
        .and_then(|value| value.as_bool())
        .unwrap_or(true)
}

pub(crate) fn save_tasks_on_top(app: &AppHandle, on_top: bool) {
    if let Ok(store) = app.store(STORE_FILE) {
        store.set(TASKS_ON_TOP_KEY, on_top);
        let _ = store.save();
    }
}

/// Return the currently persisted server URL (or the Guidon Cloud default)
/// for the Settings page to pre-fill its input with. The Store plugin's own
/// JS bindings need a bundler to resolve their `@tauri-apps/api/*` imports,
/// which this unbundled static frontend doesn't have, so this command -
/// backed by the same plugin on the Rust side - is the read path instead.
#[tauri::command]
pub(crate) fn get_server_url(app: AppHandle) -> String {
    stored_server_url(&app).to_string()
}

#[derive(serde::Serialize)]
pub(crate) struct LocalMode {
    /// This build carries the local server.
    available: bool,
    enabled: bool,
}

/// For the Settings page's "On this computer" choice.
#[tauri::command]
pub(crate) fn get_local_mode(app: AppHandle) -> LocalMode {
    LocalMode {
        available: crate::local::available(&app),
        enabled: stored_local_mode(&app),
    }
}

/// Persist a new server URL (and whether to use the local server instead)
/// and reload the main window at it. Switching between the local server and
/// a remote one restarts the app, which starts or skips the local server. This is the
/// only way the Settings window can affect the main window - it cannot
/// reach it directly since the JS window API doesn't expose cross-window
/// navigation, only Rust's `WebviewWindow::navigate` does.
#[tauri::command]
pub(crate) fn save_server_url(app: AppHandle, url: String, local: bool) -> Result<(), String> {
    let parsed = validate_server_url(&url)?;
    if local && !crate::local::available(&app) {
        return Err("This build of Guidon Desktop has no local server.".into());
    }

    let store = app.store(STORE_FILE).map_err(|e| e.to_string())?;
    // The local copy syncs with the server it was started with (local.rs).
    let restart = local != stored_local_mode(&app)
        || (crate::local::running_url().is_some() && parsed != stored_server_url(&app));
    store.set(SERVER_URL_KEY, parsed.as_str());
    store.set(LOCAL_MODE_KEY, local);
    store.save().map_err(|e| e.to_string())?;

    if restart {
        crate::local::stop();
        app.restart();
    }
    if local {
        return Ok(());
    }

    if let Some(tasks) = app.get_webview(crate::windows::TASKS_WINDOW_LABEL) {
        let _ = tasks.navigate(crate::windows::tasks_url(&parsed));
    }

    match app.get_webview("main") {
        Some(main) => main.navigate(parsed).map_err(|e| e.to_string()),
        None => Err("main window is not available".into()),
    }
}
