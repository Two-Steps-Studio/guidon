# Guidon Tasks for JetBrains IDEs

> See [`../CONVENTIONS.md`](../CONVENTIONS.md) for the terminology/login-flow standard every Guidon plugin follows.

A Kanban board for a Guidon project in a tool window of **any IntelliJ-based
IDE**: IntelliJ IDEA, Rider, WebStorm, PyCharm, CLion, GoLand, PhpStorm,
RubyMine, RustRover and Android Studio. The plugin depends only on
`com.intellij.modules.platform`, so one build covers all of them. You can view,
create, edit, drag cards between columns, delete, add subtasks to and comment
on tasks. It's the JetBrains counterpart of the
[Unity plugin](../unity/Guidon/README.md) and uses the same public API
(`/api/v1`, see [the API's README](../../src/app/api/v1/README.md)).

## Build and install

A ready build is on the [editor-plugins release](https://github.com/Two-Steps-Studio/guidon/releases/tag/editor-plugins)
(`guidon-jetbrains.zip`, rebuilt from `main` by `.github/workflows/editor-plugins.yml`).
Install it as below without unzipping. To build it yourself:

Requires JDK 17+ (21 recommended) and network access to Maven Central and
JetBrains' repositories.

```bash
cd plugins/jetbrains
./gradlew buildPlugin      # -> build/distributions/guidon-tasks-jetbrains-1.0.0.zip
./gradlew runIde           # optional: a sandbox IDE with the plugin loaded
```

Install the zip through **Settings → Plugins → ⚙ → Install Plugin from Disk…**.
It targets 2024.3 (build 243) and newer, with no upper limit.

## Use

1. Open the **Guidon** tool window (bottom bar, or **View → Tool Windows →
   Guidon**).
2. Check the **Base URL** (`https://useguidon.com`, or `http://localhost:5803`
   for a local dev server) and click **Log In**. Your browser opens the Guidon
   website. Click **Authorize** and the tool window picks up the key
   automatically.
3. Pick a project in the toolbar. Then:
   - Click a card to open it in the details panel on the right. There you
     edit the title, priority, due date (`YYYY-MM-DD`) and the Markdown
     description, then click **Save**.
   - **Status** in the details panel applies right away. You can also drag a
     card onto another column; it lands at the end of that column.
   - **+** on a column opens an inline title field. **Enter** creates the
     task, **Esc** cancels.
   - Subtasks: the checkbox toggles done/todo, the field below adds one with
     Enter, and a click opens it.
   - Comments: write a comment and click **Post**.
   - **Auto-refresh** (toolbar checkbox, on by default) reloads the board and
     the open task's comments every 30 seconds while the tool window is
     showing and the IDE is active. It waits while you drag a card or type in
     one of its fields, and drops a reload that overlaps your own change.
   - **Moodboard** swaps the board for the project's reference images and
     concept art (Knowledge → Moodboard on the website): a thumbnail grid
     with a search field and a tag filter. Double-click an image to see it
     large, with **Open source** for its link. **Board** switches back.
     Images are decoded with ImageIO (PNG, JPEG, BMP, GIF) in memory only.
   - **Reports** narrows the board to bug reports: tasks filed by the
     website's bug report widget (tag `web`) or an engine plugin's in-game
     reporter (`in-game`). **All Tasks** switches back.
   - **Copy Git ref** copies `guidon#1a2b3c4d`. Put it in a commit message, PR title or branch name and, with the GitHub integration on, the task gets a link and moves by itself (see `docs/configuration.md`, `GITHUB_APP_WEBHOOK_SECRET`).

The board uses the web app's design tokens (`src/app/globals.css`) as
light/dark pairs (`JBColor`), so it follows the IDE theme. That covers the
columns, cards with the priority dot, the count and tag pills, and the solid
brand-blue Save/Post/Log In buttons. Fields and dropdowns keep the IDE's own
look.

## Board columns and priorities

The board shows the project's own columns: the labels, order, colours and
hidden columns set in the web app's project settings, plus any columns the
project defines itself, loaded from `GET /api/v1/projects/{id}/columns`.
The status list offers only visible columns. A subtask counts as finished
when it is in a done column (`is_done`), not only in **Done**. Against an
older Guidon without that endpoint, the plugin falls back to the six
default columns, and **Done** is the only done column.

Priorities work the same way: the picker, the card label and the priority
dot use the project's list from `GET /api/v1/projects/{id}/priorities`, most
important first, including its own priorities and colours. Against an older
Guidon (no such endpoint) the plugin falls back to Critical, High, Medium
and Low. A status or priority the plugin doesn't know is shown by its key
with a grey dot, never changed.

## Login and storage

Login uses the same loopback flow as the Unity plugin. The JDK's built-in HTTP
server binds `127.0.0.1` on the first free port in 51820-51829. The browser goes
to `/auth/plugin-login?client=jetbrains` and is redirected back with a freshly
issued key. The plugin never sees your password. Waiting times out after
5 minutes, and **Cancel** stops it sooner.

The key goes into the **IDE's password safe** (the OS keychain by default,
**Settings → Appearance & Behavior → System Settings → Passwords**), never into
`.idea/`, so it can't be committed to your repo. The password safe is only read
and written off the UI thread. The base URL, email and last project are
application-level IDE properties, shared by every project you open. The key is
listed on the website as **"JetBrains Plugin"** under **Profile → API Keys**,
separate from the Unity, Unreal and Blender keys. **Log Out** removes it from
the password safe but doesn't revoke it on the server; revoke it on the website
if you lose a machine.

HTTP goes through `java.net.http` and JSON through Gson, which ships with the
IntelliJ Platform, so the plugin bundles no extra libraries. The client
requests HTTP/1.1 explicitly. Over plain `http://`, the JDK's default HTTP/2
sends an `Upgrade: h2c` request, and Node's server (Next.js included) answers
it by dropping the connection. That breaks every self-hosted or local Guidon
without TLS; the end-to-end test against a real local instance caught it.

## How it was verified

**Dither backdrop and dropdowns** (added later): `Components.kt` compiled with the Kotlin 2.0 compiler that ships with Gradle against stubs of `JBColor`, `JBUI` and `AllIcons`, and `DitherViewport` plus a styled combo box were rendered in Swing under Xvfb (Metal look-and-feel, so the closed combo box there isn't the IDE's). The `GuidonPanel.kt` and `MoodboardPanel.kt` call sites were not compiled.


The IntelliJ Platform SDK couldn't be downloaded where this was written, so
`./gradlew buildPlugin` has **not** been run. What was done instead:

- All plugin sources were compiled with Kotlin 2.1 against small stubs of the
  handful of platform APIs they use: `ApplicationManager`, `PasswordSafe`,
  `PropertiesComponent`, `BrowserUtil`, `Messages`, `JBColor`, `JBUI`,
  `ToolWindowFactory` and `ContentFactory`.
- Against a fake Guidon server, tests exercised the API client (parsing
  including JSON nulls, 401/403/unreachable server/bad URL), the full loopback
  login (key, email, `client=jetbrains`, cancel, timeout, browser failure) and
  the board ordering rules.
- The real tool-window panel was driven under Xvfb in both a dark and a light
  theme: login, opening a card, **dragging cards between columns with the
  mouse**, a refused status change being reverted, subtasks, comments, editing
  and saving, inline creation, delete, switching projects and log out.

- Against a **real local Guidon** (`next dev` on PostgreSQL 16 with every
  migration applied), a scripted browser clicked **Authorize** on the real
  consent page, and the plugin received a working **"JetBrains Plugin"** key.
  A second login revoked the first key. The panel showed a project's
  customized columns (renamed, reordered and hidden) and moved a task through
  the real API.

The remaining risk is a mismatch between the stubs and the real platform API
signatures, which would show up as a compile error on the first
`./gradlew buildPlugin`.

The moodboard view, auto-refresh and the **Reports** filter were added later and haven't been built yet (a later attempt at `./gradlew compileKotlin` was turned away by Maven Central with HTTP 429 while fetching the Kotlin Gradle plugin): this machine
had no Gradle/IntelliJ SDK cache, and `./gradlew buildPlugin` downloads about
1 GB. Run that before shipping it; the new code is `ui/MoodboardPanel.kt` plus
`listReferences`/`downloadImage` in `core/GuidonApi.kt`.

## Not implemented (v1)

- No reordering within a column; a dropped card always goes to the end.
- No editing of assignees or tags (tags are shown but not editable).
- The description is edited as raw Markdown, with no rendered preview.
