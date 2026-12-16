// The app's own actions (Tasks window, plugins, Settings, update check,
// Dashboard/My Tasks), reached from:
// - the app's own title bar menus (titlebar.rs);
// - the tray menu (tray.rs);
// - the web app's "Guidon Desktop" sidebar menu, which links to
//   <server>/_desktop/<action>; the main window's navigation handler
//   (windows.rs) cancels that navigation and runs the action here;
// - keyboard shortcuts in the init script (windows.rs), which navigate the
//   same way.
// The main window still has zero Tauri API access: a page can only ask for
// one of the fixed actions below, all of which open local windows or show
// a confirmation, never act on page input.
use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager, Wry};
use url::Url;

use crate::store::active_server_url;
use crate::updater::check_for_updates;
use crate::windows::{
    open_or_focus_plugins, open_or_focus_settings, open_or_focus_tasks, server_page,
    show_main_window,
};

/// The tray's "Check for Updates..." item, kept so a check started from the
/// web app shows its progress there too (updater.rs takes the item).
pub(crate) struct UpdatesMenuItem(pub(crate) MenuItem<Wry>);

/// The action a `<server>/_desktop/<action>` URL asks for, if it is one.
pub(crate) fn desktop_action(url: &Url, server: &Url) -> Option<&'static str> {
    if url.origin() != server.origin() {
        return None;
    }
    let base = server_page(server, "_desktop");
    let action = url.path().strip_prefix(base.path())?.strip_prefix('/')?;
    [
        "tasks",
        "plugins",
        "settings",
        "updates",
        "dashboard",
        "my-tasks",
        "offline",
        "online",
    ]
    .into_iter()
    .find(|known| *known == action)
}

pub(crate) fn run_desktop_action(app: &AppHandle, action: &str) {
    match action {
        "tasks" => open_or_focus_tasks(app),
        "plugins" => open_or_focus_plugins(app),
        "settings" => open_or_focus_settings(app),
        "updates" => {
            if let Some(item) = app.try_state::<UpdatesMenuItem>() {
                check_for_updates(app, &item.0, false);
            }
        }
        "dashboard" | "my-tasks" => open_in_main(app, action),
        "offline" => crate::connectivity::open_setup(app),
        // The local copy's Cloud projects page is done: back to where the
        // windows belong now (the server, or this computer when it's always used).
        "online" => open_in_main(app, "dashboard"),
        _ => {}
    }
}

/// Show a page of the web app in the main window.
fn open_in_main(app: &AppHandle, page: &str) {
    let url = server_page(&active_server_url(app), page);
    if let Some(page) = app.get_webview("main") {
        let _ = page.navigate(url);
    }
    show_main_window(app);
}

#[cfg(test)]
mod tests {
    use super::desktop_action;
    use url::Url;

    fn action(raw: &str, server: &str) -> Option<&'static str> {
        desktop_action(&Url::parse(raw).unwrap(), &Url::parse(server).unwrap())
    }

    #[test]
    fn known_actions_on_this_server_only() {
        assert_eq!(
            action(
                "https://useguidon.com/_desktop/plugins",
                "https://useguidon.com"
            ),
            Some("plugins")
        );
        assert_eq!(
            action(
                "https://example.com/guidon/_desktop/tasks",
                "https://example.com/guidon/"
            ),
            Some("tasks")
        );
        assert_eq!(
            action(
                "https://evil.example/_desktop/settings",
                "https://useguidon.com"
            ),
            None
        );
        assert_eq!(
            action(
                "https://useguidon.com/_desktop/rm-rf",
                "https://useguidon.com"
            ),
            None
        );
        assert_eq!(
            action("https://useguidon.com/_desktop/", "https://useguidon.com"),
            None
        );
        assert_eq!(
            action("https://useguidon.com/dashboard", "https://useguidon.com"),
            None
        );
    }
}
