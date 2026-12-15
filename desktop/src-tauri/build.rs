fn main() {
    // `get_server_url`/`save_server_url` are the app-defined commands (see
    // src/store.rs) the Settings window uses to read/persist the server
    // URL - Store plugin JS bindings need a bundler to resolve their bare
    // `@tauri-apps/api/*` imports, which this unbundled static frontend
    // doesn't have, so these commands are the JS-callable surface instead
    // (the Rust side still uses the Store plugin itself). `get_autostart_
    // enabled`/`set_autostart_enabled` (src/autostart.rs, Task 4) are the
    // same pattern for the autostart plugin. Declaring them here generates
    // their ACL permission identifiers so they can be granted to the
    // Settings window's capability only (capabilities/settings.json) and
    // never to the untrusted `main` window. The four plugin_* commands
    // (src/plugins.rs) are granted only to the local Plugins window
    // (capabilities/plugins.json); titlebar_menu/titlebar_nav (src/titlebar.rs)
    // only to the local title bars (capabilities/titlebar.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_server_url",
            "save_server_url",
            "get_local_mode",
            "get_autostart_enabled",
            "set_autostart_enabled",
            "plugin_catalog",
            "pick_plugin_folder",
            "check_plugin_folder",
            "install_plugin",
            "titlebar_menu",
            "titlebar_nav",
        ]),
    ))
    .expect("failed to run tauri-build");
}
