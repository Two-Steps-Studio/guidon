// Window lifecycle: creating the main (untrusted, remote-content) window at
// startup, the small Tasks window and the local Settings window on demand.
use std::fs::OpenOptions;
use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::webview::NewWindowResponse;
use tauri::window::WindowBuilder;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl,
    WebviewWindowBuilder, Window, WindowEvent, Wry,
};
use url::Url;

use crate::menu::{desktop_action, run_desktop_action};
use crate::store::{active_server_url, stored_server_url, stored_tasks_on_top};
use crate::titlebar::{keep_layout, show_page_title, titlebar_label, TITLEBAR_HEIGHT};

pub(crate) const TASKS_WINDOW_LABEL: &str = "tasks";
pub(crate) const PLUGINS_WINDOW_LABEL: &str = "plugins";

/// Create the main window, pointed at whatever server URL is currently
/// persisted (Task 2), not a value hardcoded in tauri.conf.json (Task 1) -
/// this is how a self-hosted user points the app at their own server and
/// has it stick across restarts.
///
/// The main window shows untrusted remote content and is granted ZERO
/// Tauri API access - see capabilities/default.json's own comment.
pub(crate) fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let server = active_server_url(app);
    // An app opens on its work, not on the marketing home page.
    let main_url = server_page(&server, "dashboard");
    let window = WindowBuilder::new(app, "main")
        .title("Guidon Desktop")
        // First-run size; afterwards tauri-plugin-window-state restores
        // whatever the user left it at (lib.rs).
        .inner_size(1280.0, 800.0)
        .min_inner_size(640.0, 480.0);
    let window = app_window(window, app, "main", main_url)?;

    // Close-to-tray (Task 3): clicking the window's X button would
    // otherwise quit the whole app (Tauri's default), which defeats the
    // point of having a tray icon (tray.rs) at all. Intercept the close
    // request, prevent it, and hide the window instead - the process keeps
    // running in the tray. Only the tray menu's "Quit" item should call
    // `app.exit()` for a real exit; see tray.rs.
    //
    // `window` is cloned rather than borrowed because `on_window_event`
    // takes `&self` on the same value the closure needs to move `hide()`
    // into - the clone is cheap (it wraps a shared handle, not the OS
    // window itself).
    hide_instead_of_close(&window);

    Ok(())
}

/// An undecorated window with Guidon Desktop's own title bar on top
/// (titlebar.rs) and the remote web app at `url` below it.
fn app_window(
    builder: WindowBuilder<'_, Wry, AppHandle>,
    app: &AppHandle,
    label: &'static str,
    url: Url,
) -> tauri::Result<Window> {
    let window = builder.decorations(false).build()?;
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    window.add_child(
        WebviewBuilder::new(
            titlebar_label(label),
            WebviewUrl::App(format!("titlebar.html?window={label}").into()),
        ),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(size.width, TITLEBAR_HEIGHT),
    )?;
    let page = window.add_child(
        app_webview(
            WebviewBuilder::new(label, WebviewUrl::External(url)),
            app,
            label,
        ),
        LogicalPosition::new(0.0, TITLEBAR_HEIGHT),
        LogicalSize::new(size.width, (size.height - TITLEBAR_HEIGHT).max(0.0)),
    )?;
    // Typing (and the app's shortcuts) go to the page, not the title bar.
    let _ = page.set_focus();
    keep_layout(&window);
    Ok(window)
}

fn hide_instead_of_close(window: &Window) {
    let window_for_event = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = window_for_event.hide();
        }
    });
}

/// A sign-in or sign-up page of the web app (src/app/auth), on any server path.
pub(crate) fn is_auth_page(url: &Url) -> bool {
    url.path_segments()
        .is_some_and(|mut segments| segments.any(|segment| segment == "auth"))
}

/// The web app's compact task list (src/app/mini) on the given server.
pub(crate) fn tasks_url(server: &Url) -> Url {
    server_page(server, "mini")
}

/// A page of the web app on the given server. Pushes a path segment rather
/// than `Url::join(page)`, which would drop the last segment of a
/// self-hosted server living under a sub-path.
pub(crate) fn server_page(server: &Url, page: &str) -> Url {
    let mut url = server.clone();
    url.set_query(None);
    url.set_fragment(None);
    if let Ok(mut segments) = url.path_segments_mut() {
        segments.pop_if_empty().push(page);
    }
    url
}

/// What makes the remote web app behave like an app in these windows. The
/// windows still get zero Tauri API access: the script below is plain page
/// JavaScript and the new-window handler runs in Rust.
fn app_webview(
    builder: WebviewBuilder<Wry>,
    app: &AppHandle,
    label: &'static str,
) -> WebviewBuilder<Wry> {
    let app = app.clone();
    let action_app = app.clone();
    builder
        .initialization_script(init_script(
            &stored_server_url(&app),
            cfg!(debug_assertions),
        ))
        // <server>/_desktop/<action> (the web app's Guidon Desktop menu and
        // the shortcuts below): run the app action instead of loading it.
        // Spawned, so a new window isn't created inside WebView2's own
        // navigation callback. Both servers count: the windows move between
        // them (connectivity.rs).
        .on_navigation(move |url| {
            match app_servers(&action_app)
                .iter()
                .find_map(|server| desktop_action(url, server))
            {
                Some(action) => {
                    let app = action_app.clone();
                    tauri::async_runtime::spawn(async move { run_desktop_action(&app, action) });
                    false
                }
                None => true,
            }
        })
        // Ctrl +/-/0 and Ctrl+wheel zoom, as in any desktop app.
        .zoom_hotkeys_enabled(true)
        .on_document_title_changed(|page, title| show_page_title(&page, title))
        // target=_blank and window.open: the app's own pages stay in this
        // window, anything else opens in the system browser - never a
        // second, browser-like window inside the app.
        .on_new_window(move |url, _features| {
            if app_servers(&app)
                .iter()
                .any(|server| server.origin() == url.origin())
            {
                if let Some(page) = app.get_webview(label) {
                    let _ = page.navigate(url);
                }
            } else if matches!(url.scheme(), "http" | "https") {
                if let Err(err) = open::that_detached(url.as_str()) {
                    log_app_error(&app, &format!("failed to open {url} in the browser: {err}"));
                }
            }
            NewWindowResponse::Deny
        })
}

/// The servers the app windows may show: the one from Settings and, while
/// it runs, the local copy (local.rs).
fn app_servers(app: &AppHandle) -> Vec<Url> {
    let mut servers = vec![stored_server_url(app)];
    servers.extend(crate::local::running_url().cloned());
    servers
}

/// Runs before the page's own scripts on every page load in the app's
/// windows (top frame only):
/// - marks the document (`html[data-desktop]`, plus `data-desktop-local` on
///   the local server - local.rs) so the web app's CSS can
///   drop website-only chrome (globals.css);
/// - sends the marketing home page (e.g. after signing out) to the
///   dashboard, which itself sends a signed-out person to sign in;
/// - outside debug builds, keeps the browser's own right-click menu (Back,
///   Reload, Inspect) for text fields and selected text only;
/// - the shortcuts the old menu bar had (Ctrl+Shift+T/D/M); Back, Forward
///   and Reload keys outside Windows, where WebView2 has its own.
pub(crate) fn init_script(server: &Url, debug: bool) -> String {
    let origin = server.origin().ascii_serialization();
    let base = server_page(server, "").path().to_string();
    let quoted = |value: &str| serde_json::to_string(value).expect("a string serializes");
    let context_menu = if debug {
        ""
    } else {
        r#"document.addEventListener("contextmenu", function (event) {
    var target = event.target;
    var editable = target && target.closest && target.closest("input, textarea, [contenteditable]:not([contenteditable='false'])");
    if (!editable && !String(window.getSelection())) event.preventDefault();
  });"#
    };
    format!(
        r#"(function () {{
  if (window.top !== window) return;
  var origin = {origin}, base = {base};
  // The local copy (local.rs) is always plain http on 127.0.0.1, at the root.
  var local = location.protocol === "http:" && location.hostname === "127.0.0.1" && location.origin !== origin;
  if (local) base = "/";
  if ((local || location.origin === origin) && (location.pathname === base || location.pathname + "/" === base)) {{
    location.replace(base + "dashboard");
    return;
  }}
  // The script can run before <html> exists (WebView2, Chromium).
  function mark() {{
    document.documentElement.dataset.desktop = "1";
    if (local) document.documentElement.dataset.desktopLocal = "1";
  }}
  if (document.documentElement) mark();
  else new MutationObserver(function (_, observer) {{
    if (document.documentElement) {{ mark(); observer.disconnect(); }}
  }}).observe(document, {{ childList: true }});
  {context_menu}
  document.addEventListener("keydown", function (event) {{
    // Autofill fires keydown with no key; nothing to match then.
    if (typeof event.key !== "string") return;
    var key = event.key.toLowerCase(), action = null;
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey) {{
      action = {{ t: "_desktop/tasks", d: "_desktop/dashboard", m: "_desktop/my-tasks" }}[key];
      if (action) {{ event.preventDefault(); location.href = base + action; }}
    }} else if ({nav_keys}) {{
      if (event.altKey && key === "arrowleft") {{ event.preventDefault(); history.back(); }}
      else if (event.altKey && key === "arrowright") {{ event.preventDefault(); history.forward(); }}
      else if (key === "f5" || ((event.ctrlKey || event.metaKey) && key === "r")) {{ event.preventDefault(); location.reload(); }}
    }}
  }});
}})();"#,
        origin = quoted(&origin),
        base = quoted(&base),
        nav_keys = !cfg!(target_os = "windows"),
    )
}

/// Show the small Tasks window, creating it on first use. Same trust level
/// as the main window - remote content, zero Tauri API access (it shares
/// capabilities/default.json) - and the same browser session, so no extra
/// sign-in. Closing it hides it, like the main window.
pub(crate) fn open_or_focus_tasks(app: &AppHandle) {
    if let Some(window) = app.get_window(TASKS_WINDOW_LABEL) {
        // Closing only hides the window, so one first opened while signed out
        // would come back on that stale sign-in page after signing in from
        // the main window. Reload it: signed in, the tasks show; still signed
        // out, the server sends it back to sign-in.
        if let Some(page) = app.get_webview(TASKS_WINDOW_LABEL) {
            if page.url().is_ok_and(|url| is_auth_page(&url)) {
                let _ = page.navigate(tasks_url(&active_server_url(app)));
            }
        }
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }

    let server = active_server_url(app);
    let builder = WindowBuilder::new(app, TASKS_WINDOW_LABEL)
        .title("Guidon Tasks")
        .inner_size(380.0, 600.0)
        .min_inner_size(300.0, 360.0)
        .always_on_top(stored_tasks_on_top(app));
    match app_window(builder, app, TASKS_WINDOW_LABEL, tasks_url(&server)) {
        Ok(window) => hide_instead_of_close(&window),
        Err(err) => log_app_error(app, &format!("failed to open tasks window: {err}")),
    }
}

pub(crate) fn set_tasks_on_top(app: &AppHandle, on_top: bool) {
    crate::store::save_tasks_on_top(app, on_top);
    if let Some(window) = app.get_window(TASKS_WINDOW_LABEL) {
        let _ = window.set_always_on_top(on_top);
    }
}

/// Bring the main window to the front - used when a second launch is
/// redirected here by the single-instance plugin (lib.rs).
pub(crate) fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Toggle the main window's visibility - used by both the tray icon's own
/// click and its "Show/Hide Guidon" menu item (tray.rs). Hidden rather than
/// destroyed by close-to-tray above, so this is a plain show/hide flip, not
/// a re-create.
pub(crate) fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    // is_visible() stays true even while minimized on Windows, so a plain
    // visibility check alone would "hide" a minimized-but-visible window on
    // the next click instead of restoring it to the foreground - checking
    // is_minimized() first routes that case to the restore branch instead.
    let minimized = window.is_minimized().unwrap_or(false);
    if window.is_visible().unwrap_or(false) && !minimized {
        let _ = window.hide();
    } else {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Show the Settings window, creating it on first use. This is genuinely
/// local, bundled content (served via tauri://) and the only window with
/// Tauri API access - see capabilities/settings.json.
pub(crate) fn open_or_focus_settings(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }

    if let Err(err) =
        WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("index.html".into()))
            .title("Guidon Desktop Settings")
            .inner_size(480.0, 520.0)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .build()
    {
        log_app_error(app, &format!("failed to open settings window: {err}"));
    }
}

/// Show the Install Editor Plugins window, creating it on first use. Local,
/// bundled content like Settings, with only the installer commands
/// (capabilities/plugins.json).
pub(crate) fn open_or_focus_plugins(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(PLUGINS_WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }

    if let Err(err) = WebviewWindowBuilder::new(
        app,
        PLUGINS_WINDOW_LABEL,
        WebviewUrl::App("plugins.html".into()),
    )
    .title("Install Editor Plugins")
    .inner_size(560.0, 640.0)
    .min_inner_size(440.0, 480.0)
    .build()
    {
        log_app_error(app, &format!("failed to open plugins window: {err}"));
    }
}

/// Record a non-fatal failure to a log file under the app's data directory,
/// rather than crashing or (the previous behavior) `eprintln!`-ing into a
/// console a packaged Windows GUI-subsystem exe doesn't have (see main.rs's
/// `windows_subsystem = "windows"`) - that made failures invisible to a
/// real user, with no trail to debug from. Shared by any module that hits a
/// recoverable setup failure (settings window creation here; the tray
/// icon's missing-default-icon case in tray.rs) rather than duplicating
/// this per call site or pulling in a full logging framework/dialog-plugin
/// dependency for what's meant to be a rare fallback path.
pub(crate) fn log_app_error(app: &AppHandle, message: &str) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("guidon-desktop.log"))
    else {
        return;
    };
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let _ = writeln!(file, "[{timestamp}] {message}");
}

#[cfg(test)]
mod tests {
    use super::{init_script, is_auth_page, server_page, tasks_url};
    use url::Url;

    #[test]
    fn is_auth_page_matches_sign_in_on_any_path() {
        let page = |url: &str| is_auth_page(&Url::parse(url).unwrap());
        assert!(page("https://useguidon.com/auth/login?redirect=%2Fmini"));
        assert!(page("https://example.com/guidon/auth/signup"));
        assert!(!page("https://useguidon.com/mini"));
        assert!(!page("https://useguidon.com/projects/authors/work"));
    }

    #[test]
    fn server_page_keeps_a_sub_path() {
        let server = Url::parse("https://example.com/guidon/").unwrap();
        assert_eq!(
            server_page(&server, "dashboard").as_str(),
            "https://example.com/guidon/dashboard"
        );
        assert_eq!(server_page(&server, "").path(), "/guidon/");
        let root = Url::parse("https://useguidon.com").unwrap();
        assert_eq!(server_page(&root, "").path(), "/");
    }

    #[test]
    fn init_script_targets_this_server_only() {
        let script = init_script(&Url::parse("https://example.com/guidon").unwrap(), false);
        assert!(script.contains(r#"origin = "https://example.com", base = "/guidon/""#));
        assert!(script.contains("dataset.desktop"));
        assert!(script.contains("contextmenu"));
        // Debug builds keep the browser menu (Inspect).
        assert!(
            !init_script(&Url::parse("https://example.com").unwrap(), true).contains("contextmenu")
        );
    }

    fn url(raw: &str) -> String {
        tasks_url(&Url::parse(raw).unwrap()).to_string()
    }

    #[test]
    fn appends_mini_to_the_server_url() {
        assert_eq!(url("https://useguidon.com"), "https://useguidon.com/mini");
        assert_eq!(url("https://useguidon.com/"), "https://useguidon.com/mini");
        assert_eq!(url("http://10.0.0.5:5803"), "http://10.0.0.5:5803/mini");
    }

    #[test]
    fn keeps_a_self_hosted_sub_path() {
        assert_eq!(
            url("https://example.com/guidon"),
            "https://example.com/guidon/mini"
        );
        assert_eq!(
            url("https://example.com/guidon/"),
            "https://example.com/guidon/mini"
        );
    }

    #[test]
    fn drops_query_and_fragment() {
        assert_eq!(
            url("https://example.com/?a=1#x"),
            "https://example.com/mini"
        );
    }
}
