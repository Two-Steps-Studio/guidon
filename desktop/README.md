# Guidon Desktop

A thin Tauri shell around Guidon's existing web app - see
`docs/superpowers/specs/2026-09-15-desktop-app-design.md` (repo root) for
the full design and why a thin shell rather than a bundled server.

## Building

Prerequisites: [Rust](https://rustup.rs) (stable), the MSVC C++ Build
Tools workload (Visual Studio Installer → "Desktop development with
C++"), and Node.js - the same Node already used by the rest of this repo.
WebView2 ships with Windows 10/11 by default and needs no separate install.

```bash
cd desktop
npm install
npm run tauri dev     # dev build, opens a window immediately
npm run tauri build   # release build; installers land under
                       # src-tauri/target/release/bundle/{msi,nsis}/
```

See `RELEASING.md` for how to cut and publish a signed release.

### With the local server (works offline)

Release builds also carry a local Guidon server - the whole web app on an
embedded database - that Settings can switch to ("Run Guidon on this
computer"); see `docs/desktop-offline.md` (repo root). Builds without it,
like the commands above, simply don't offer that choice. To include it:

```bash
npm run build                                   # at the repository root
npm ci --prefix desktop/local-server
node desktop/local-server/bundle.mjs            # -> src-tauri/local-server, src-tauri/binaries
cd desktop && npm run tauri build -- --config src-tauri/tauri.local-server.conf.json
```

`src-tauri/src/local.rs` starts it (`local-server/launch.mjs`, run by the
bundled `guidon-node`) with its data in the app data directory under
`local/`, waits for it, and stops it when the app quits.

## Windows

- **`main`** - loads a Guidon server URL directly (Guidon Cloud by
  default, a self-hosted instance chosen in Settings, or the local server
  above when Settings turns it on); see
  `docs/superpowers/specs/2026-09-15-desktop-app-design.md` (repo root)
  for the full design and why. This window shows untrusted remote
  content and is granted zero Tauri API access (see
  `src-tauri/capabilities/default.json`'s own description field) -
  don't add permissions there without re-reading that file's warning
  first.
- **`settings`** - local, bundled content (`src/index.html` +
  `src/settings.js`, served via `tauri://`, never remote), opened from
  the tray menu or the web app's "Guidon Desktop" sidebar menu (see "App
  actions" below - the main window can't open it itself, since it has no
  API access). Lets you
  change the server URL; it's persisted via the Store plugin
  (`src-tauri/src/store.rs`'s `get_server_url`/`save_server_url`
  commands, backed by `tauri-plugin-store`) and read back on the next
  launch to decide the `main` window's initial URL. It also has a
  "Start Guidon Desktop when Windows starts" checkbox (autostart, see
  below). This is the only window granted any Tauri API access, scoped
  narrowly to those four commands in
  `src-tauri/capabilities/settings.json` - see that file's description
  before widening it.
- **`tasks`** - a small (380×600) window with the web app's compact task
  list (`/mini` on the same server, `src/app/mini` in the web app): pick a
  project, switch between "Mine"/"All", add a task, change a task's
  column, open the full task dialog. Opened from the sidebar's "Guidon
  Desktop" menu, Ctrl+Shift+T while the app is focused, or the tray menu.
  Stays on top of other windows by default; the tray's "Keep Tasks Window
  on Top" check item toggles that and is remembered in the same config
  store. Remote content like `main`, so it shares `main`'s zero-permission
  capability (`default.json`) and its browser session - no separate
  sign-in. Closing it hides it; changing the server URL in Settings
  reloads it too.

All windows are created at runtime in `src-tauri/src/lib.rs`'s
`setup()` hook (not declared statically in `tauri.conf.json`'s
`app.windows`, which is empty) so the `main` window's URL can be
decided from the persisted config before it's built.

## Tray icon and close-to-tray

The app stays running in the Windows system tray after the `main`
window is closed, rather than quitting like a typical window's X
button:

- **Tray icon** (`src-tauri/src/tray.rs`) - built at runtime with
  `tauri::tray::TrayIconBuilder`, reusing the app's existing bundled
  icon (`icons/icon.ico`, via `app.default_window_icon()`) rather than
  a separate tray-specific asset. Left-clicking the icon itself toggles
  the `main` window's visibility (`show_menu_on_left_click(false)` is
  set so a left click reaches `on_tray_icon_event` instead of popping
  the menu). Right-clicking shows the app's menu (there is no menu bar):
  - **Show/Hide Guidon** - same toggle as clicking the icon.
  - **Tasks Window**, **Keep Tasks Window on Top**, **Install Editor
    Plugins...**, **Settings...**, **Check for Updates...**
  - **Quit** - the only thing that actually calls `app.exit(0)`; see
    below.
- **Title bar** (`src-tauri/src/titlebar.rs`, `src/titlebar.{html,js,css}`)
  - the main and Tasks windows are undecorated (no Windows title bar) and
  hold two webviews: a local title bar on top (menus, Back/Forward/Reload,
  page title, window buttons; capabilities/titlebar.json grants it only
  window move/size/close and two commands) and the remote web app below,
  still with zero API access. Needs tauri's `unstable` feature
  (multi-webview windows). The menus are native popups whose items run
  the same app actions as below.
- **App actions** (`src-tauri/src/menu.rs`) - from the title bar menus,
  the tray menu and inside the app: the web
  app's sidebar shows a "Guidon Desktop" menu (`src/components/layout/
  desktop-menu.tsx`, visible only under `html[data-desktop]`) whose items
  link to `<server>/_desktop/<action>`; the main and Tasks windows'
  navigation handler (`windows.rs`) cancels that navigation and runs the
  action. Only a fixed list is accepted (tasks, plugins, settings,
  updates, dashboard, my-tasks) and only on the configured server, so a
  page still can't do anything but open a local window. Shortcuts:
  Ctrl+Shift+T/D/M (Tasks window, Dashboard, My Tasks), and Alt+←/→,
  Ctrl+R/F5 outside Windows (WebView2 has them built in).
- **Close-to-tray** (`src-tauri/src/windows.rs`,
  `create_main_window`) - the `main` window's `CloseRequested` event
  is intercepted: `api.prevent_close()` stops the default "close this
  window" behavior and the window is hidden instead
  (`window.hide()`). The process keeps running - only the tray menu's
  "Quit" item exits it for real. This is why `main` staying hidden
  (rather than being destroyed) doesn't also end the app: Tauri would
  otherwise exit once its last window is gone, but a hidden window is
  still a window.

The `tauri` dependency in `src-tauri/Cargo.toml` explicitly enables
the `tray-icon` Cargo feature (off by default) - without it, none of
`tauri::tray::*` is available to import at all.

Building the tray icon and the close-to-tray hook fully in Rust (like
both windows above) rather than declaring `app.trayIcon` in
`tauri.conf.json` keeps them consistent with the rest of this app's
"decided in `setup()`, not static config" approach, and needs no
capability/permission changes since none of it is invoked from JS.

`tauri.conf.json`'s `app.security.csp` is a real, restrictive policy
(`default-src 'self'` plus the `ipc:`/`http://ipc.localhost` allowance
IPC needs) - it only applies to `tauri://` content, i.e. the `settings`
window, since `main` loads an external `https://` URL. Keep it tight:
the settings page has no inline scripts/styles on purpose so `'self'`
is enough, without `'unsafe-inline'`.

## Autostart at login

The Settings window's "Start Guidon Desktop when Windows starts"
checkbox toggles whether the app registers itself to launch at
Windows login, via `tauri-plugin-autostart`
(`src-tauri/src/autostart.rs`):

- **Rust side** - `autostart.rs` wraps the plugin's
  `AutoLaunchManager` (reached through
  `tauri_plugin_autostart::ManagerExt::autolaunch()`) in two thin app
  commands, `get_autostart_enabled`/`set_autostart_enabled`, the same
  pattern `store.rs` uses for the Store plugin and for the same
  reason: the plugin's own `@tauri-apps/plugin-autostart` JS bindings
  need a bundler this unbundled static frontend doesn't have. The
  plugin itself is registered in `src/lib.rs`
  (`tauri_plugin_autostart::Builder::new().build()`); on Windows it
  registers the app via the `HKCU\...\Run` registry key, under the
  app's `productName` ("Guidon Desktop" - that's the name shown in
  Task Manager's Startup apps tab once enabled).
- **JS side** - `src/settings.js` reads the current state on load
  (`get_autostart_enabled`) so the checkbox reflects reality instead
  of defaulting to unchecked, and calls `set_autostart_enabled` on
  every toggle, reverting the checkbox and showing an error if the
  call fails.
- **Capability** - `cargo tauri add autostart` scaffolded a
  `capabilities/desktop.json` granting the plugin's raw
  `autostart:default` permission set to the `main` window by default.
  That file was deleted; the grant instead lives in
  `capabilities/settings.json`, scoped to the `settings` window only
  and to the two app commands above (`allow-get-autostart-enabled`/
  `allow-set-autostart-enabled`) - the plugin's raw
  `plugin:autostart|*` commands are not granted to any window. See
  `build.rs` for how those two app commands get their own ACL
  permission identifiers generated in the first place.

## Installing editor plugins

**Install Editor Plugins...** (sidebar "Guidon Desktop" menu or the tray menu)
opens a local window (`src/plugins.html` + `plugins.js`, Rust side in
`src-tauri/src/plugins.rs`) that installs the Unity, Unreal, Godot and
Blender plugins straight into a project:

1. It loads `<server>/downloads/plugins/manifest.json` from the server in
   Settings - written by the web app's `scripts/build-plugin-zips.mjs` with
   each zip's SHA-256 and `plugins/catalog.json`'s `install` spec (target
   sub-folder, a marker file that identifies the right kind of folder, and
   the next step to show). A new plugin or a fixed install path ships with
   the server; no desktop release needed.
2. You pick a plugin, then your project folder in the native dialog. The
   window says where it'll go (e.g. `MyGame/Assets/GuidonTasks`) and warns
   if the folder doesn't look like a project of that kind.
3. Install downloads the zip, checks it against the manifest's SHA-256, and
   extracts it. Existing files are overwritten, nothing is deleted - so an
   update keeps Unity's `.meta` files and anything you added.

Security: the window only passes a download id and a folder; the zip URL
and checksum always come from the manifest Rust fetched itself, every zip
entry must stay under the plugin's own folder (no `..`, no absolute paths,
validated before anything is written), and the four commands are granted to
this window only (`capabilities/plugins.json`), never to the remote `main`
and `tasks` windows. VS Code and JetBrains are source downloads that need a
build, so they stay on the website's /plugins page.

Tests: `cargo test --lib` covers paths, markers, extraction and zip-slip;
`GUIDON_TEST_SERVER=http://localhost:5803 cargo test --lib live_` installs
every plugin from a running server into temp folders.

## Single instance and window memory

- `tauri-plugin-single-instance` (registered first in `lib.rs`): launching
  the app while it's already running (autostart plus a Start-menu click,
  say) focuses the running main window instead of starting a second copy
  with a second tray icon.
- `tauri-plugin-window-state`: the main and Tasks windows' size and
  position persist across launches. Visibility deliberately doesn't - the
  app was usually quit from the tray with the main window hidden, and it
  should still open visible next time. Settings and Plugins are excluded.

## Auto-update

The app can check GitHub Releases for a newer version and offer to install
it, via `tauri-plugin-updater` (`src-tauri/src/updater.rs`):

- **Trigger** - "Check for Updates..." in the tray menu or the sidebar's
  "Guidon Desktop" menu (both end in `menu.rs`), plus one quiet check
  when the app starts (release builds only). The startup check only shows something when there is an
  update - "up to date" and network errors go to the log file. Nothing
  installs silently: an update always waits for a Yes in a native
  confirmation dialog.
- **Rust side** - `updater.rs`'s `check_for_updates` calls
  `tauri_plugin_updater::UpdaterExt::updater()` and
  `.check().await` directly, then reports the result with a native message
  dialog (`tauri-plugin-dialog`): update available (asks to confirm),
  up to date, or the check itself failed (e.g. no release published yet,
  or a network error) - all three are handled without panicking. Like
  `tray.rs`'s tray icon and `windows.rs`'s window lifecycle, this is called
  straight from Rust rather than exposed as a `#[tauri::command]`, because
  it's only ever reached as a fixed app action, never from a window's JS.
- **Capability** - none. `cargo tauri add updater` scaffolded a
  `capabilities/desktop.json` granting the plugin's raw `updater:default`
  permission set to the `main` window by default - the same trap
  `cargo tauri add autostart` hit in Task 4 (see "Autostart at login"
  above). That file was deleted. Unlike autostart's `get_autostart_enabled`
  /`set_autostart_enabled` commands, the grant wasn't moved anywhere else
  either: nothing here calls the updater or dialog plugins through
  `invoke()`, and capabilities/ACL only gate that JS -> Rust IPC boundary,
  not a direct Rust-side method call - so no capability entry is needed
  for either plugin, on any window.
- **Endpoint and signing key** - configured in
  `src-tauri/tauri.conf.json`'s `plugins.updater`: `endpoints` points at
  `https://github.com/Two-Steps-Studio/guidon/releases/latest/download/latest.json`
  (the conventional static-manifest URL for a Tauri app that publishes
  through GitHub Releases), and `pubkey` is the public half of a signing
  keypair generated with `tauri signer generate` (see `RELEASING.md`). The
  matching private key is **not** in this repository - see `RELEASING.md`
  for where it lives and how it's used to sign release artifacts.
- **Nothing to verify against yet** - no GitHub Release has been published
  for this project, so a real "Check for Updates" click will currently
  report either "up to date" (if the manifest 404s in a way the plugin
  treats as no-update) or a fetch/parse error dialog; both are expected
  until `RELEASING.md`'s process has been run at least once, not bugs in
  this wiring.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
