// Guidon Desktop's own title bar, in place of the Windows one. The main and
// Tasks windows are undecorated and hold two webviews:
// - `<window>-titlebar`: local, bundled src/titlebar.html at the top, with
//   the app menus, Back/Forward/Reload and the window buttons. It is the
//   only part of these windows with Tauri API access, limited to moving and
//   sizing its own window and the two commands below
//   (capabilities/titlebar.json);
// - `<window>`: the remote web app below it, still with ZERO Tauri API
//   access (capabilities/default.json).
use tauri::menu::{ContextMenu, Menu, MenuItem, PredefinedMenuItem};
use tauri::{
    AppHandle, Emitter, LogicalPosition, Manager, PhysicalPosition, PhysicalSize, Webview, Window,
    Wry,
};

use crate::menu::run_desktop_action;

/// Height of the title bar, in logical pixels (titlebar.html matches it).
pub(crate) const TITLEBAR_HEIGHT: f64 = 36.0;

/// Menu item ids of the title bar menus: `titlebar:<action>`.
const MENU_ID_PREFIX: &str = "titlebar:";

pub(crate) fn titlebar_label(window: &str) -> String {
    format!("{window}-titlebar")
}

/// Keep the title bar on top and the web app filling the rest of the
/// window whenever the window is resized or moves to another display.
/// On Linux, GTK stacks a window's webviews in a box and ignores their
/// positions, so there the title bar is given a fixed height instead.
#[cfg(target_os = "linux")]
pub(crate) fn keep_layout(window: &Window) {
    let Some(titlebar) = window
        .app_handle()
        .get_webview(&titlebar_label(window.label()))
    else {
        return;
    };
    let _ = titlebar.with_webview(|platform| {
        use gtk::prelude::*;
        let bar = platform.inner();
        bar.set_size_request(-1, TITLEBAR_HEIGHT as i32);
        if let Some(stack) = bar.parent().and_then(|p| p.downcast::<gtk::Box>().ok()) {
            stack.set_child_packing(&bar, false, true, 0, gtk::PackType::Start);
        }
    });
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn keep_layout(window: &Window) {
    layout(window);
    let resized = window.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        ) {
            layout(&resized);
        }
    });
}

#[cfg_attr(target_os = "linux", allow(dead_code))]
fn layout(window: &Window) {
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let (bar, content) = split_height(size.height, scale);
    let app = window.app_handle();
    if let Some(titlebar) = app.get_webview(&titlebar_label(window.label())) {
        let _ = titlebar.set_position(PhysicalPosition::new(0, 0));
        let _ = titlebar.set_size(PhysicalSize::new(size.width, bar));
    }
    if let Some(page) = app.get_webview(window.label()) {
        let _ = page.set_position(PhysicalPosition::new(0, bar));
        let _ = page.set_size(PhysicalSize::new(size.width, content));
    }
}

/// Physical heights of the title bar and the web app for a window's inner
/// height (0 while minimized on Windows).
fn split_height(height: u32, scale: f64) -> (u32, u32) {
    let bar = ((TITLEBAR_HEIGHT * scale).round() as u32).min(height);
    (bar, height - bar)
}

/// Show the web page's title in the title bar.
pub(crate) fn show_page_title(page: &Webview, title: String) {
    let _ = page.emit_to(
        tauri::EventTarget::webview(titlebar_label(page.label())),
        "page-title",
        title,
    );
}

/// One of the title bar's menus ("app" or "go"), as a native popup under
/// the button that opened it. `x`/`y` are the button's bottom-left corner
/// in the title bar, in logical pixels.
#[tauri::command]
pub(crate) fn titlebar_menu(webview: Webview, menu: String, x: f64, y: f64) -> Result<(), String> {
    let menu = build_menu(webview.app_handle(), &menu)
        .map_err(|e| e.to_string())?
        .ok_or("unknown menu")?;
    menu.popup_at(webview.window(), LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())
}

fn build_menu(app: &AppHandle, menu: &str) -> tauri::Result<Option<Menu<Wry>>> {
    let item = |action: &str, text: &str, shortcut: Option<&str>| {
        MenuItem::with_id(
            app,
            format!("{MENU_ID_PREFIX}{action}"),
            text,
            true,
            shortcut,
        )
    };
    let separator = || PredefinedMenuItem::separator(app);
    let menu = match menu {
        "app" => {
            let menu = Menu::with_items(
                app,
                &[
                    &item("tasks", "Tasks Window", Some("CmdOrCtrl+Shift+T"))?,
                    &item("plugins", "Install Editor Plugins...", None)?,
                    &separator()?,
                    &item("settings", "Settings...", None)?,
                    &item("updates", "Check for Updates...", None)?,
                    &separator()?,
                    &item("quit", "Quit Guidon Desktop", None)?,
                ],
            )?;
            // Only builds that carry the local copy (connectivity.rs) can work offline.
            if crate::local::running_url().is_some() {
                menu.insert(&item("offline", "Work Offline...", None)?, 2)?;
            }
            menu
        }
        "go" => Menu::with_items(
            app,
            &[
                &item("dashboard", "Dashboard", Some("CmdOrCtrl+Shift+D"))?,
                &item("my-tasks", "My Tasks", Some("CmdOrCtrl+Shift+M"))?,
                &separator()?,
                &item("back", "Back", Some("Alt+Left"))?,
                &item("forward", "Forward", Some("Alt+Right"))?,
                &item("reload", "Reload", Some("F5"))?,
            ],
        )?,
        _ => return Ok(None),
    };
    Ok(Some(menu))
}

/// Back, Forward or Reload in the web app of the title bar's own window.
#[tauri::command]
pub(crate) fn titlebar_nav(webview: Webview, action: String) -> Result<(), String> {
    navigate(webview.app_handle(), webview.window().label(), &action)
}

fn navigate(app: &AppHandle, window: &str, action: &str) -> Result<(), String> {
    let page = app.get_webview(window).ok_or("no page in this window")?;
    let result = match action {
        "back" => page.eval("history.back()"),
        "forward" => page.eval("history.forward()"),
        "reload" => page.reload(),
        _ => return Err("unknown action".into()),
    };
    result.map_err(|e| e.to_string())
}

/// Items picked in the title bar menus (menu events are app-wide; the tray
/// handles its own ids).
pub(crate) fn on_menu_event(app: &AppHandle, id: &str) {
    let Some(action) = id.strip_prefix(MENU_ID_PREFIX) else {
        return;
    };
    match action {
        "back" | "forward" | "reload" => {
            let _ = navigate(app, "main", action);
        }
        "quit" => app.exit(0),
        _ => run_desktop_action(app, action),
    }
}

#[cfg(test)]
mod tests {
    use super::split_height;

    #[test]
    fn title_bar_takes_its_height_and_the_page_the_rest() {
        assert_eq!(split_height(800, 1.0), (36, 764));
        assert_eq!(split_height(800, 1.5), (54, 746));
        // Minimized (0 high on Windows) or tinier than the bar.
        assert_eq!(split_height(0, 1.0), (0, 0));
        assert_eq!(split_height(20, 1.0), (20, 0));
    }
}
