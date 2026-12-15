// Local Settings window logic (server URL + config persistence, Task 2 of
// the desktop plan). This page is genuinely local, privileged content
// (served via tauri://) - see capabilities/settings.json for exactly what
// it's allowed to call.
//
// It talks to Rust only through `window.__TAURI__.core.invoke` (exposed
// because tauri.conf.json sets `app.withGlobalTauri: true`), not by
// importing `@tauri-apps/plugin-store` directly: that package's JS bindings
// have bare `@tauri-apps/api/*` imports that need a bundler to resolve, and
// this static frontend (served as-is, no build step - see
// tauri.conf.json's `build.frontendDist`) doesn't have one. The two Rust
// commands it calls (get_server_url/save_server_url, src-tauri/src/lib.rs)
// use the Store plugin themselves under the hood.

const DEFAULT_SERVER_URL = "https://useguidon.com";

const form = document.querySelector("#settings-form");
const input = document.querySelector("#server-url");
const status = document.querySelector("#status");
const saveButton = document.querySelector("#save-button");
const localRow = document.querySelector("#local-row");
const localHint = document.querySelector("#local-hint");
const localCheckbox = document.querySelector("#local-checkbox");
const autostartCheckbox = document.querySelector("#autostart-checkbox");
const autostartStatus = document.querySelector("#autostart-status");

function setStatus(message, isError) {
  status.textContent = message;
  status.classList.toggle("status-error", Boolean(isError));
}

function setAutostartStatus(message, isError) {
  autostartStatus.textContent = message;
  autostartStatus.classList.toggle("status-error", Boolean(isError));
}

function serverUrlError(value) {
  if (!/^https?:\/\//i.test(value)) {
    return "Enter a URL starting with http:// or https://";
  }
  try {
    const url = new URL(value);
    if (!url.host) return "Server URL must include a host.";
    if (url.username || url.password) {
      return "Remove the username and password from the server URL.";
    }
    if (/[?#]/.test(value)) {
      return "Remove query parameters and fragments from the server URL.";
    }
    return null;
  } catch {
    return "Enter a valid server URL.";
  }
}

async function loadCurrentUrl() {
  try {
    const invoke = window.__TAURI__.core.invoke;
    input.value = await invoke("get_server_url");
  } catch (err) {
    console.error("failed to read the stored server URL", err);
    input.value = DEFAULT_SERVER_URL;
  }
}

// Only builds that carry the local server (src-tauri/src/local.rs) show
// the choice; the URL is still kept for switching back.
async function loadLocalMode() {
  try {
    const invoke = window.__TAURI__.core.invoke;
    const mode = await invoke("get_local_mode");
    localRow.hidden = localHint.hidden = !mode.available;
    localCheckbox.checked = mode.enabled;
  } catch (err) {
    console.error("failed to read the local mode", err);
  }
}

async function handleSubmit(event) {
  event.preventDefault();
  const value = input.value.trim();

  const validationError = serverUrlError(value);
  if (validationError) {
    setStatus(validationError, true);
    return;
  }

  saveButton.disabled = true;
  setStatus("Saving…", false);
  try {
    const invoke = window.__TAURI__.core.invoke;
    await invoke("save_server_url", { url: value, local: localCheckbox.checked });
    setStatus("Saved. The main window is reloading at the new URL.", false);
  } catch (err) {
    setStatus(
      typeof err === "string" ? err : "Failed to save the server URL.",
      true,
    );
  } finally {
    saveButton.disabled = false;
  }
}

// Read whether Guidon Desktop is currently registered to launch at Windows
// startup (src-tauri/src/autostart.rs's get_autostart_enabled, backed by
// the autostart plugin) so the checkbox reflects real state on load instead
// of defaulting to unchecked. Stays disabled (an explicit "unknown" state,
// not a plausible-but-possibly-wrong unchecked box) until this resolves -
// on failure it stays disabled rather than presenting an interactive
// control next to an error the user might not notice. This also means the
// "change" listener (attached only after this resolves, see the
// DOMContentLoaded handler below) can't fire before the real state is
// loaded, so a fast click can't race with and get overwritten by this load.
async function loadAutostartState() {
  try {
    const invoke = window.__TAURI__.core.invoke;
    autostartCheckbox.checked = await invoke("get_autostart_enabled");
    autostartCheckbox.disabled = false;
  } catch (err) {
    console.error("failed to read the autostart state", err);
    setAutostartStatus(
      typeof err === "string" ? err : "Failed to read the current setting.",
      true,
    );
  }
}

async function handleAutostartToggle() {
  const enabled = autostartCheckbox.checked;
  autostartCheckbox.disabled = true;
  setAutostartStatus("Saving…", false);
  try {
    const invoke = window.__TAURI__.core.invoke;
    await invoke("set_autostart_enabled", { enabled });
    setAutostartStatus(
      enabled
        ? "Guidon Desktop will start when Windows starts."
        : "Guidon Desktop will not start automatically.",
      false,
    );
  } catch (err) {
    // Revert the checkbox - the toggle didn't actually take effect.
    autostartCheckbox.checked = !enabled;
    setAutostartStatus(
      typeof err === "string" ? err : "Failed to update the setting.",
      true,
    );
  } finally {
    autostartCheckbox.disabled = false;
  }
}

window.addEventListener("DOMContentLoaded", () => {
  form.addEventListener("submit", handleSubmit);
  loadCurrentUrl();
  loadLocalMode();

  // Listener attached only after the real state has loaded (see
  // loadAutostartState's own comment) - the checkbox starts disabled in
  // index.html, so there's no window where a click could fire before then.
  loadAutostartState().then(() => {
    autostartCheckbox.addEventListener("change", handleAutostartToggle);
  });
});
