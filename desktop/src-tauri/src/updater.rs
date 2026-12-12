// Manual "Check for Updates" flow (Task 5 of the desktop plan). Triggered
// from the tray menu or the web app's "Guidon Desktop" menu (a fixed action,
// menu.rs) - never callable from the untrusted `main` window's JS, since that window is granted zero
// Tauri API access (see capabilities/default.json) and doesn't even load
// this app's own bundled JS. Because of that, this module calls the
// updater and dialog plugins' Rust APIs directly (`UpdaterExt`/`DialogExt`)
// instead of exposing a `#[tauri::command]` for the frontend to `invoke()`.
//
// That distinction matters for the capability boundary: capabilities/ACL
// only gate the JS -> Rust `invoke()` bridge (see lib.rs's top comment,
// which makes the same point about app-defined commands), so a direct
// Rust-side plugin call like the one below needs no capability grant at
// all, and none was added to capabilities/*.json for either plugin.
// `cargo tauri add updater` scaffolded a capabilities/desktop.json granting
// the raw `updater:default` permission set to the `main` window by default
// - the same trap `cargo tauri add autostart` hit in Task 4 (see
// autostart.rs / capabilities/settings.json) and `cargo tauri add store`
// presumably would have hit in Task 2. That scaffolded file was deleted
// rather than repurposed, since nothing in this app needs a capability
// entry for updater or dialog at all.
//
// Two triggers: "Check for Updates..." (tray or web app), and one quiet
// check at startup (`quiet = true`, from tray.rs's setup). The quiet one only
// speaks up when there IS an update - "up to date" and network errors are
// logged, not shown, so starting the app offline doesn't pop an error.
// Nothing ever installs silently: an update always needs an explicit "Yes"
// on the confirmation dialog below.
use tauri::menu::MenuItem;
use tauri::{AppHandle, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

const IDLE_LABEL: &str = "Check for Updates...";

/// Reset the menu item back to its normal, clickable state. Called on every
/// terminal path except a successful install (which exits the process, per
/// check_for_updates's own comment on that branch - nothing left to reset).
fn reset_menu_item(item: &MenuItem<Wry>) {
    let _ = item.set_text(IDLE_LABEL);
    let _ = item.set_enabled(true);
}

/// Check the configured GitHub Releases manifest (tauri.conf.json's
/// `plugins.updater.endpoints`) for a newer version, and report the result
/// via a native message dialog:
/// - update found -> ask to download and install now (Yes/No)
/// - no update found -> "up to date" info dialog
/// - the check itself failed (e.g. no manifest published yet, network
///   error) -> error dialog naming the failure
///
/// None of these paths panic or crash the app - every `Result` from the
/// plugin is matched, not unwrapped, which is the behavior Task 5 step 4
/// asks to verify: without a published GitHub Release yet, the "no update
/// available" and "fetch error" cases are the expected, exercised outcomes.
///
/// `menu_item` (the "Check for Updates..." item itself) is disabled and
/// relabeled while a check/download is in flight - this is both the user
/// feedback for an operation that has no progress bar (a download can
/// legitimately take a while with literally no other visible sign anything
/// is happening otherwise) and a re-entrancy guard against firing a second
/// check while one is already running.
pub(crate) fn check_for_updates(app: &AppHandle, menu_item: &MenuItem<Wry>, quiet: bool) {
    let _ = menu_item.set_enabled(false);
    let _ = menu_item.set_text("Checking for updates...");

    let app = app.clone();
    let menu_item = menu_item.clone();
    tauri::async_runtime::spawn(async move {
        let check_result = match app.updater() {
            Ok(updater) => updater.check().await,
            Err(err) => Err(err),
        };

        match check_result {
            Ok(Some(update)) => {
                let version = update.version.clone();
                let current_version = update.current_version.clone();
                let install_app = app.clone();
                let menu_item_for_dialog = menu_item.clone();
                reset_menu_item(&menu_item); // re-enable while the confirm dialog is up
                app.dialog()
                    .message(format!(
                        "A new version of Guidon Desktop is available: {version} (you have {current_version}).\n\nDownload and install it now?"
                    ))
                    .title("Update available")
                    .kind(MessageDialogKind::Info)
                    .buttons(MessageDialogButtons::YesNo)
                    .show(move |confirmed| {
                        if !confirmed {
                            return;
                        }
                        let _ = menu_item_for_dialog.set_enabled(false);
                        let _ = menu_item_for_dialog.set_text("Downloading update...");
                        tauri::async_runtime::spawn(async move {
                            // On Windows, a successful install exits the process to
                            // launch the installer (see the plugin's own doc comment
                            // on Update::install) - there's nothing left to notify on
                            // success there. macOS/Linux need a manual relaunch,
                            // which this manual-check-only round doesn't wire up; see
                            // desktop/README.md's Auto-update section.
                            if let Err(err) = update.download_and_install(|_, _| {}, || {}).await {
                                reset_menu_item(&menu_item_for_dialog);
                                install_app
                                    .dialog()
                                    .message(format!(
                                        "Failed to download or install the update: {err}"
                                    ))
                                    .title("Update failed")
                                    .kind(MessageDialogKind::Error)
                                    .buttons(MessageDialogButtons::Ok)
                                    .show(|_| {});
                            }
                        });
                    });
            }
            Ok(None) if quiet => reset_menu_item(&menu_item),
            Err(err) if quiet => {
                reset_menu_item(&menu_item);
                crate::windows::log_app_error(&app, &format!("startup update check failed: {err}"));
            }
            Ok(None) => {
                reset_menu_item(&menu_item);
                app.dialog()
                    .message("Guidon Desktop is up to date.")
                    .title("No update available")
                    .kind(MessageDialogKind::Info)
                    .buttons(MessageDialogButtons::Ok)
                    .show(|_| {});
            }
            Err(err) => {
                reset_menu_item(&menu_item);
                app.dialog()
                    .message(format!("Could not check for updates: {err}"))
                    .title("Update check failed")
                    .kind(MessageDialogKind::Error)
                    .buttons(MessageDialogButtons::Ok)
                    .show(|_| {});
            }
        }
    });
}
