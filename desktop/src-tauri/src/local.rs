// The local Guidon server (docs/desktop-offline.md): the web app and its
// database running on this computer, so Desktop works offline. It ships as
// bundle resources (local-server/, built by desktop/local-server/bundle.mjs)
// plus a Node binary (externalBin guidon-node) only in release builds that
// merge tauri.local-server.conf.json; without them local mode is unavailable
// and Desktop is the thin shell it always was.
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use url::Url;

const READY_PREFIX: &str = "GUIDON_LOCAL_READY ";
const START_TIMEOUT: Duration = Duration::from_secs(120);

/// The running local server's URL, once started.
static LOCAL_URL: OnceLock<Url> = OnceLock::new();
/// The server process and its stdin: closing stdin is how it is told to
/// close the database and exit (launch.mjs).
static PROCESS: Mutex<Option<(Child, ChildStdin)>> = Mutex::new(None);

pub(crate) fn running_url() -> Option<&'static Url> {
    LOCAL_URL.get()
}

fn node_binary() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "guidon-node.exe"
    } else {
        "guidon-node"
    };
    Some(std::env::current_exe().ok()?.parent()?.join(name))
}

fn launcher(app: &AppHandle) -> Option<PathBuf> {
    Some(
        app.path()
            .resource_dir()
            .ok()?
            .join("local-server")
            .join("launch.mjs"),
    )
}

/// Whether this build carries the local server at all.
pub(crate) fn available(app: &AppHandle) -> bool {
    node_binary().is_some_and(|p| p.is_file()) && launcher(app).is_some_and(|p| p.is_file())
}

/// The URL the server printed on its ready line, if `line` is that line.
pub(crate) fn ready_url(line: &str) -> Option<Url> {
    let url = Url::parse(line.trim().strip_prefix(READY_PREFIX)?).ok()?;
    let loopback = url.host_str() == Some("127.0.0.1");
    (url.scheme() == "http" && loopback).then_some(url)
}

/// Start the server and wait until it answers. Blocking: call it off the
/// main thread.
pub(crate) fn start(app: &AppHandle) -> Result<Url, String> {
    let node = node_binary().ok_or("no Node binary next to the app")?;
    let script = launcher(app).ok_or("no local server in the app resources")?;
    let data = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("local");
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    // A GUI app on Windows has no console to inherit; keep the server's
    // errors where a bug report can find them.
    let log = std::fs::File::create(data.join("server.log")).map_err(|e| e.to_string())?;

    let mut command = Command::new(node);
    command
        .arg(&script)
        .env("GUIDON_DATA_DIR", &data)
        // The server Settings name: where cloud projects are copied from.
        .env(
            "GUIDON_SYNC_SERVER",
            crate::store::stored_server_url(app).as_str(),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("could not start: {e}"))?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    *PROCESS.lock().unwrap_or_else(|e| e.into_inner()) = Some((child, stdin));

    // Read stdout on its own thread for the whole life of the server: a pipe
    // nobody drains would eventually block the server's own logging.
    let (ready_tx, ready_rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut ready_tx = Some(ready_tx);
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(url) = ready_url(&line) {
                if let Some(tx) = ready_tx.take() {
                    let _ = tx.send(url);
                }
            }
        }
    });

    let url = ready_rx
        .recv_timeout(START_TIMEOUT)
        .map_err(|_| "the local server stopped or did not start in time".to_string());
    match url {
        Ok(url) => Ok(LOCAL_URL.get_or_init(|| url).clone()),
        Err(err) => {
            stop();
            Err(err)
        }
    }
}

/// Ask the server to close its database and exit, then make sure it has.
pub(crate) fn stop() {
    let Some((mut child, stdin)) = PROCESS.lock().unwrap_or_else(|e| e.into_inner()).take() else {
        return;
    };
    drop(stdin);
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::ready_url;

    #[test]
    fn reads_the_ready_line() {
        let url = ready_url("GUIDON_LOCAL_READY http://127.0.0.1:47803\n").unwrap();
        assert_eq!(url.as_str(), "http://127.0.0.1:47803/");
    }

    #[test]
    fn ignores_other_output_and_non_local_urls() {
        assert!(ready_url("▲ Next.js 16.4.6").is_none());
        assert!(ready_url("- Local: http://127.0.0.1:47803").is_none());
        assert!(ready_url("GUIDON_LOCAL_READY https://example.com").is_none());
        assert!(ready_url("GUIDON_LOCAL_READY http://evil.test:47803").is_none());
    }
}
