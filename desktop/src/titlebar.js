// Guidon Desktop's own title bar - see src-tauri/src/titlebar.rs and
// capabilities/titlebar.json for what it may call: moving and sizing its
// own window, and the titlebar_menu/titlebar_nav commands.

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const appWindow = window.__TAURI__.window.getCurrentWindow();

const isMain = new URLSearchParams(location.search).get("window") === "main";
const appName = isMain ? "Guidon Desktop" : "Guidon Tasks";
const title = document.getElementById("title");
const maximize = document.getElementById("maximize");

// The Tasks window is small: title and window buttons only. The main window
// already names itself on its menu button, so its title shows only a page's own.
document.body.classList.toggle("compact", !isMain);
const fallbackTitle = isMain ? "" : appName;
title.textContent = fallbackTitle;

for (const button of document.querySelectorAll("[data-menu]")) {
  button.addEventListener("click", () => {
    const box = button.getBoundingClientRect();
    invoke("titlebar_menu", { menu: button.dataset.menu, x: box.left, y: box.bottom });
  });
}
for (const button of document.querySelectorAll("[data-nav]")) {
  button.addEventListener("click", () => invoke("titlebar_nav", { action: button.dataset.nav }));
}
document.getElementById("minimize").addEventListener("click", () => appWindow.minimize());
maximize.addEventListener("click", () => appWindow.toggleMaximize());
// Closing hides the window to the tray, as before (windows.rs).
document.getElementById("close").addEventListener("click", () => appWindow.close());

async function showMaximized() {
  const maximized = await appWindow.isMaximized();
  document.body.classList.toggle("maximized", maximized);
  const label = maximized ? "Restore" : "Maximize";
  maximize.setAttribute("aria-label", label);
  maximize.title = label;
}
appWindow.onResized(showMaximized);
showMaximized();

// The web page's title (titlebar.rs's show_page_title). Pages are titled
// "<page> | Guidon"; a page without its own title gets the website's
// "Guidon | <tagline>", which is marketing copy - not shown.
listen("page-title", (event) => {
  const page = (event.payload || "").replace(/\s*\|\s*Guidon$/, "");
  title.textContent = !page || page.startsWith("Guidon") ? fallbackTitle : page;
});
