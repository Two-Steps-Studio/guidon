// Going offline and back by itself (docs/desktop-offline.md). In builds that
// carry the local server (local.rs), it runs in the background while the
// windows show the server from Settings. When that server stops answering,
// the windows move to the same page on the local copy; when it answers
// again, the local copy sends what changed offline and the windows move
// back. "Always use this computer" in Settings (store.rs) skips all of this.
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Manager};
use url::Url;

use crate::store::stored_server_url;
use crate::windows::{log_app_error, server_page, TASKS_WINDOW_LABEL};

/// The windows show the local copy because the server didn't answer.
static OFFLINE: AtomicBool = AtomicBool::new(false);

const EVERY: Duration = Duration::from_secs(10);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// At startup the window waits on this, so it is short.
pub(crate) const START_PROBE_TIMEOUT: Duration = Duration::from_secs(3);
/// Two answers in a row before switching, so one dropped request doesn't.
const STREAK: u32 = 2;
/// Asked once per install: link the local copy to the cloud account.
const OFFER_KEY: &str = "offline_setup_offered";

pub(crate) fn offline() -> bool {
    OFFLINE.load(Ordering::Relaxed)
}

pub(crate) fn set_offline(value: bool) {
    OFFLINE.store(value, Ordering::Relaxed);
}

fn block_on<T>(future: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(future)
}

/// Whether the server from Settings answers at all (any reply but a 5xx).
/// Asks for the static favicon: served by the CDN on Guidon Cloud, so a
/// check every few seconds from every Desktop costs no server work there.
pub(crate) fn cloud_answers(app: &AppHandle, timeout: Duration) -> bool {
    let url = at(&stored_server_url(app), "favicon.ico");
    let Ok(client) = crate::plugins::http_client() else {
        return true; // can't tell: leave the windows where they are
    };
    block_on(async { client.get(url).timeout(timeout).send().await })
        .is_ok_and(|response| !response.status().is_server_error())
}

/// `path` (may hold slashes, unlike `server_page`'s one segment) on `server`.
fn at(server: &Url, path: &str) -> Url {
    let mut out = server_page(server, "");
    out.set_path(&format!("{}{path}", out.path()));
    out
}

/// `url` on `from` as the same page on `to`; None when it isn't on `from`.
pub(crate) fn twin(url: &Url, from: &Url, to: &Url) -> Option<Url> {
    if url.origin() != from.origin() {
        return None;
    }
    let rest = url
        .path()
        .strip_prefix(server_page(from, "").path())
        .unwrap_or("");
    let mut out = at(to, rest);
    out.set_query(url.query());
    out.set_fragment(url.fragment());
    Some(out)
}

/// The page each app window starts on (windows.rs).
fn home(label: &str) -> &'static str {
    if label == TASKS_WINDOW_LABEL {
        "mini"
    } else {
        "dashboard"
    }
}

/// Move the app windows that show a page of `from` to the same page on `to`.
fn move_windows(app: &AppHandle, from: &Url, to: &Url) {
    for label in ["main", TASKS_WINDOW_LABEL] {
        let Some(page) = app.get_webview(label) else {
            continue;
        };
        // A failed load can leave the window on the browser's error page,
        // not on a page of `from`: send that one home on `to`.
        let target = match page.url() {
            Ok(url) if url.origin() == to.origin() => continue,
            Ok(url) => twin(&url, from, to).unwrap_or_else(|| server_page(to, home(label))),
            Err(_) => server_page(to, home(label)),
        };
        if let Err(err) = page.navigate(target) {
            log_app_error(app, &format!("failed to switch {label}: {err}"));
        }
    }
}

fn go_offline(app: &AppHandle, local: &Url) {
    set_offline(true);
    move_windows(app, &stored_server_url(app), local);
}

/// Send the edits made offline first, so the cloud pages already show them.
fn go_online(app: &AppHandle, local: &Url) {
    if let Ok(client) = crate::plugins::http_client() {
        let sync = at(local, "api/desktop/sync");
        let _ = block_on(async {
            client
                .post(sync)
                .timeout(Duration::from_secs(90))
                .send()
                .await
        });
    }
    set_offline(false);
    move_windows(app, local, &stored_server_url(app));
}

/// Whether the local copy is linked to a cloud account (api/desktop/sync).
fn linked(local: &Url) -> Option<bool> {
    #[derive(serde::Deserialize)]
    struct Status {
        linked: bool,
    }
    let client = crate::plugins::http_client().ok()?;
    let url = at(local, "api/desktop/sync");
    block_on(async {
        let response = client.get(url).timeout(PROBE_TIMEOUT).send().await.ok()?;
        response.json::<Status>().await.ok()
    })
    .map(|status| status.linked)
}

/// Once, while online: without a linked cloud account the local copy is
/// empty, so offer to link it - one confirmation in the person's account
/// (src/app/auth/cloud), after which every project is kept by itself.
fn offer_setup(app: &AppHandle, local: &Url) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    use tauri_plugin_store::StoreExt;

    let Ok(store) = app.store(crate::store::STORE_FILE) else {
        return;
    };
    if store.get(OFFER_KEY).and_then(|v| v.as_bool()) == Some(true) || linked(local) != Some(false)
    {
        return;
    }
    store.set(OFFER_KEY, true);
    let _ = store.save();
    let yes = app
        .dialog()
        .message("Keep your projects on this computer, so Guidon keeps working when the internet drops? You'll confirm it once in your Guidon account.")
        .title("Work offline")
        .buttons(MessageDialogButtons::OkCancelCustom("Set Up".into(), "Not Now".into()))
        .blocking_show();
    if yes {
        open_setup(app);
    }
}

/// The local copy's Cloud projects page in the main window: link it there,
/// or see what is kept. Also the app menu's "Work Offline..." (menu.rs).
pub(crate) fn open_setup(app: &AppHandle) {
    let Some(local) = crate::local::running_url() else {
        return;
    };
    // Not linked yet: straight to the cloud's confirmation.
    let page = if linked(local) == Some(true) {
        "desktop/cloud"
    } else {
        "auth/cloud"
    };
    if let Some(main) = app.get_webview("main") {
        let _ = main.navigate(at(local, page));
    }
    crate::windows::show_main_window(app);
}

/// Watch the server from Settings for the life of the app. Blocking: run it
/// on its own thread, once the local server has started.
pub(crate) fn watch(app: &AppHandle) {
    let Some(local) = crate::local::running_url() else {
        return;
    };
    let mut last = !offline();
    let mut streak = STREAK; // the startup check already decided
    let mut offered = false;
    loop {
        std::thread::sleep(EVERY);
        let up = cloud_answers(app, PROBE_TIMEOUT);
        streak = if up == last {
            streak.saturating_add(1)
        } else {
            1
        };
        last = up;
        if streak < STREAK {
            continue;
        }
        if !up && !offline() {
            go_offline(app, local);
        } else if up && offline() {
            go_online(app, local);
        } else if up && !offered {
            offered = true;
            offer_setup(app, local);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::twin;
    use url::Url;

    fn twin_of(url: &str, from: &str, to: &str) -> Option<String> {
        twin(
            &Url::parse(url).unwrap(),
            &Url::parse(from).unwrap(),
            &Url::parse(to).unwrap(),
        )
        .map(|u| u.to_string())
    }

    #[test]
    fn keeps_the_page_query_and_fragment() {
        assert_eq!(
            twin_of(
                "https://useguidon.com/projects/abc/work?task=1#c",
                "https://useguidon.com",
                "http://127.0.0.1:47803/"
            )
            .as_deref(),
            Some("http://127.0.0.1:47803/projects/abc/work?task=1#c")
        );
    }

    #[test]
    fn maps_between_sub_paths() {
        assert_eq!(
            twin_of(
                "https://example.com/guidon/dashboard",
                "https://example.com/guidon/",
                "http://127.0.0.1:47803"
            )
            .as_deref(),
            Some("http://127.0.0.1:47803/dashboard")
        );
        assert_eq!(
            twin_of(
                "http://127.0.0.1:47803/mini",
                "http://127.0.0.1:47803",
                "https://example.com/guidon"
            )
            .as_deref(),
            Some("https://example.com/guidon/mini")
        );
    }

    #[test]
    fn ignores_other_origins() {
        assert!(twin_of(
            "https://evil.test/x",
            "https://useguidon.com",
            "http://127.0.0.1:1"
        )
        .is_none());
    }
}
