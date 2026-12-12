// Tray icon (Task 3): a Windows system-tray icon that keeps the app
// reachable after the main window is closed-to-tray (see windows.rs).
// Left-clicking the icon itself toggles the main window's visibility;
// right-clicking shows the app's menu (there is no menu bar, see menu.rs) -
// only "Quit" calls the real `app.exit()`. Reuses the app's existing bundled
// icon (icons/icon.ico, embedded from tauri.conf.json's bundle.icon list)
// rather than shipping a separate tray-specific asset - see the icon note
// in desktop/README.md.
use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, Manager};

use crate::menu::UpdatesMenuItem;
use crate::store::stored_tasks_on_top;
use crate::updater::check_for_updates;
use crate::windows::{
    log_app_error, open_or_focus_plugins, open_or_focus_settings, open_or_focus_tasks,
    set_tasks_on_top, toggle_main_window,
};

const SHOW_HIDE_MENU_ID: &str = "tray_show_hide";
const TASKS_MENU_ID: &str = "tray_tasks";
const TASKS_ON_TOP_MENU_ID: &str = "tray_tasks_on_top";
const PLUGINS_MENU_ID: &str = "tray_plugins";
const SETTINGS_MENU_ID: &str = "tray_settings";
const UPDATES_MENU_ID: &str = "tray_updates";
const QUIT_MENU_ID: &str = "tray_quit";

/// Build and install the tray icon, its right-click menu, and its own
/// left-click toggle behavior. Degrades gracefully (logs and skips tray
/// setup, rather than crashing the whole app) if the bundled icon is
/// unexpectedly missing - the app is still fully usable without a tray
/// icon, so this shouldn't be a fatal `setup()` error.
pub(crate) fn setup(app: &mut App) -> tauri::Result<()> {
    // Built first, so the update check (startup and the web app's menu)
    // has its item even when the tray itself can't be shown.
    let updates = MenuItemBuilder::with_id(UPDATES_MENU_ID, "Check for Updates...").build(app)?;
    app.manage(UpdatesMenuItem(updates.clone()));
    // One quiet check per launch - see updater.rs. Debug builds skip it:
    // their version never matches a release and the dialog would only get
    // in the way while developing.
    if !cfg!(debug_assertions) {
        check_for_updates(app.handle(), &updates, true);
    }

    let Some(icon) = app.default_window_icon().cloned() else {
        log_app_error(
            app.handle(),
            "tray setup skipped: no default window icon (tauri.conf.json's bundle.icon list may be empty)",
        );
        return Ok(());
    };

    let show_hide = MenuItemBuilder::with_id(SHOW_HIDE_MENU_ID, "Show/Hide Guidon").build(app)?;
    let tasks = MenuItemBuilder::with_id(TASKS_MENU_ID, "Tasks Window").build(app)?;
    let tasks_on_top =
        CheckMenuItemBuilder::with_id(TASKS_ON_TOP_MENU_ID, "Keep Tasks Window on Top")
            .checked(stored_tasks_on_top(app.handle()))
            .build(app)?;
    let plugins =
        MenuItemBuilder::with_id(PLUGINS_MENU_ID, "Install Editor Plugins...").build(app)?;
    let settings = MenuItemBuilder::with_id(SETTINGS_MENU_ID, "Settings...").build(app)?;
    let quit = MenuItemBuilder::with_id(QUIT_MENU_ID, "Quit").build(app)?;
    let tray_menu = MenuBuilder::new(app)
        .item(&show_hide)
        .item(&tasks)
        .item(&tasks_on_top)
        .item(&plugins)
        .separator()
        .item(&settings)
        .item(&updates)
        .separator()
        .item(&quit)
        .build()?;

    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Guidon Desktop")
        .menu(&tray_menu)
        // The menu above is still reachable via right-click regardless of
        // this setting (that's native OS tray behavior). Without turning
        // this off, a *left* click would also pop the menu instead of
        // reaching on_tray_icon_event below, so plain click-to-toggle would
        // never fire.
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            if event.id() == SHOW_HIDE_MENU_ID {
                toggle_main_window(app);
            } else if event.id() == TASKS_MENU_ID {
                open_or_focus_tasks(app);
            } else if event.id() == TASKS_ON_TOP_MENU_ID {
                // The OS has already flipped the check mark by now.
                set_tasks_on_top(app, tasks_on_top.is_checked().unwrap_or(true));
            } else if event.id() == PLUGINS_MENU_ID {
                open_or_focus_plugins(app);
            } else if event.id() == SETTINGS_MENU_ID {
                open_or_focus_settings(app);
            } else if event.id() == UPDATES_MENU_ID {
                check_for_updates(app, &updates, false);
            } else if event.id() == QUIT_MENU_ID {
                app.exit(0);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}
