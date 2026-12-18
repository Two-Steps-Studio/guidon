// Guidon Desktop's Tauri entry point. Behavior is split across:
// - store.rs: server-URL validation, on-disk persistence, and the Tauri
//   commands (get_server_url/save_server_url) the Settings window calls.
// - autostart.rs: thin wrappers (get_autostart_enabled/
//   set_autostart_enabled) around the autostart plugin, for the Settings
//   window's "start at login" checkbox.
// - windows.rs: window lifecycle - creating the main window at the
//   persisted server URL, and showing/creating the Settings window.
// - menu.rs: the app's actions: the title bar menus, tray, web-app sidebar
//   links and keyboard shortcuts all end up there.
// - titlebar.rs: the app's own title bar (no Windows title bar) - a local
//   webview on top of the main and Tasks windows, with the menus and the
//   window buttons.
// - tray.rs: the system tray icon, its Show/Hide Guidon + Quit menu, and
//   click-to-toggle behavior. Close-to-tray itself (intercepting the main
//   window's X button) is window behavior, not tray behavior, so it lives
//   in windows.rs's create_main_window alongside the rest of the main
//   window's lifecycle.
// - plugins.rs: the editor plugin installer behind the local "Install
//   Editor Plugins" window - fetches the server's plugin manifest and
//   extracts a plugin into a project folder the user picks.
// - single instance and window size/position memory are plugins wired in
//   run() below.
// - updater.rs: the manual "Check for Updates..." menu item (Task 5) -
//   checks the GitHub Releases manifest configured in tauri.conf.json and
//   reports the result through a native dialog.
//
// The main window shows untrusted remote content and is granted ZERO Tauri
// API access; the Settings window built by windows.rs is local, bundled
// content and the only window with API access - see capabilities/*.json.
// Before registering a new plugin or command here, check whether doing so
// would give the main window something new to reach for;
// tauri-plugin-opener (scaffolded by default, removed in an earlier commit)
// is exactly that kind of trap. `cargo tauri add autostart` (Task 4)
// scaffolded a capabilities/desktop.json granting the plugin to the `main`
// window by default - that file was deleted and the grant moved into
// capabilities/settings.json instead; see that file's description.
// `cargo tauri add updater` (Task 5) scaffolded the same
// capabilities/desktop.json trap again, granting `updater:default` to
// `main` - that file was deleted too, but this time with nothing to move
// elsewhere: the updater (and dialog, added alongside it) plugins are only
// ever called directly from Rust (updater.rs, triggered by the native
// menu), never invoked from a window's JS, so no capability grant is
// needed for either plugin at all. See updater.rs's own comment for why
// that's safe - capabilities/ACL only gate the JS -> Rust `invoke()`
// boundary, not direct Rust-side plugin calls.
//
// A new #[tauri::command] must be registered in TWO places, not just the
// invoke_handler! list below: also in build.rs's AppManifest::commands, or
// its ACL permission identifier (the allow-<name> capability entries this
// file's commands rely on) never gets generated and the command silently
// isn't callable from a capability file that lists it. build.rs's own
// comment explains the same linkage from its side. updater.rs doesn't add
// a command, so build.rs is unchanged by Task 5.
mod autostart;
mod connectivity;
mod local;
mod menu;
mod plugins;
mod store;
mod titlebar;
mod tray;
mod updater;
mod windows;

use autostart::{get_autostart_enabled, set_autostart_enabled};
use plugins::{
    check_plugin_folder, install_plugin, pick_plugin_folder, plugin_catalog, PluginState,
};
use store::{get_local_mode, get_server_url, save_server_url};
use titlebar::{titlebar_menu, titlebar_nav};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin registered (its docs) - a second launch
        // exits right away and this runs in the first one instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            windows::show_main_window(app);
        }))
        // Size and position only: restoring VISIBLE would bring the main
        // window back hidden if the app was quit from the tray while it was
        // closed-to-tray. Settings and Plugins are small fixed dialogs.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    // DECORATIONS stays out: a state saved by a pre-1.0.3 build
                    // would turn the Windows title bar back on above ours.
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE
                        & !tauri_plugin_window_state::StateFlags::DECORATIONS,
                )
                .with_denylist(&["settings", "plugins"])
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(PluginState::default())
        .invoke_handler(tauri::generate_handler![
            get_server_url,
            save_server_url,
            get_local_mode,
            get_autostart_enabled,
            set_autostart_enabled,
            plugin_catalog,
            pick_plugin_folder,
            check_plugin_folder,
            install_plugin,
            titlebar_menu,
            titlebar_nav
        ])
        .on_menu_event(|app, event| titlebar::on_menu_event(app, event.id().as_ref()))
        .setup(|app| {
            tray::setup(app)?;
            if local::available(app.handle()) {
                // Starting takes seconds (migrations on an update): off the
                // main thread. Online, the window opens on the server right
                // away; offline or "always use this computer", on the local
                // copy once it answers (connectivity.rs).
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    let always_local = store::stored_local_mode(&app);
                    let online = !always_local
                        && connectivity::cloud_answers(&app, connectivity::START_PROBE_TIMEOUT);
                    connectivity::set_offline(!always_local && !online);
                    if online {
                        open_main_window(&app);
                    }
                    let started = local::start(&app);
                    if let Err(err) = &started {
                        windows::log_app_error(&app, &format!("local server: {err}"));
                        connectivity::set_offline(false);
                        if always_local {
                            local_server_failed(&app, err);
                        }
                    }
                    if !online {
                        open_main_window(&app);
                    }
                    if started.is_ok() && !always_local {
                        connectivity::watch(&app);
                    }
                });
            } else {
                windows::create_main_window(app.handle())?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                local::stop();
            }
        });
}

fn open_main_window(app: &tauri::AppHandle) {
    if let Err(err) = windows::create_main_window(app) {
        windows::log_app_error(app, &format!("failed to open main window: {err}"));
    }
}

/// The main window then opens on the stored server URL instead; say why.
fn local_server_failed(app: &tauri::AppHandle, err: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    app.dialog()
        .message(format!(
            "Guidon couldn't start on this computer ({err}). It opens your server instead - change this in Settings."
        ))
        .title("Guidon Desktop")
        .kind(MessageDialogKind::Error)
        .show(|_| {});
}

#[cfg(test)]
mod bundle_assets {
    use std::path::Path;

    /// Windows picks the icon.ico entry closest to what it draws (16 px tray,
    /// 24/32 px taskbar, 48 px Explorer, 256 px tiles); a missing size gets a
    /// blurry resample of another one.
    #[test]
    fn icon_ico_has_every_windows_size() {
        let bytes = std::fs::read("icons/icon.ico").unwrap();
        assert_eq!(&bytes[..4], &[0, 0, 1, 0], "not an ICO file");
        let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
        let sizes: Vec<u32> = (0..count)
            .map(|i| match bytes[6 + i * 16] {
                0 => 256,
                w => w as u32,
            })
            .collect();
        for size in [16, 20, 24, 32, 40, 48, 64, 256] {
            assert!(sizes.contains(&size), "icon.ico lacks {size}px: {sizes:?}");
        }
    }

    /// Every icon and installer image tauri.conf.json names exists, so a
    /// release build can't fail on a missing file.
    #[test]
    fn bundle_files_exist() {
        let conf: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string("tauri.conf.json").unwrap()).unwrap();
        let bundle = &conf["bundle"];
        let mut paths: Vec<&str> = bundle["icon"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p.as_str())
            .collect();
        for (section, keys) in [
            (
                "nsis",
                &["installerIcon", "headerImage", "sidebarImage"][..],
            ),
            ("wix", &["bannerPath", "dialogImagePath"][..]),
        ] {
            for key in keys {
                paths.push(
                    bundle["windows"][section][key]
                        .as_str()
                        .unwrap_or_else(|| panic!("{section}.{key} not set")),
                );
            }
        }
        for path in paths {
            assert!(Path::new(path).is_file(), "{path} is missing");
        }
    }
}
