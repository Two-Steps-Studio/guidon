# Guidon for Unreal Engine 5

> See [`../../CONVENTIONS.md`](../../CONVENTIONS.md) for the terminology/login-flow standard every Guidon plugin follows.

One plugin, two modules:

| Module | What it is | Ships in your game? |
|---|---|---|
| `GuidonTasks` (Editor) | A Kanban board for a Guidon project inside the Unreal Editor - view, create, edit, drag cards between columns, delete, add subtasks to and comment on tasks - plus the project's moodboard and a Reports filter | No |
| `GuidonReports` (Runtime) | In-game bug reports: a hotkey opens a form and the report arrives as a task with a screenshot, the log and build details | Yes, but it does nothing until reports are set up |

It's the UE5 counterpart of the [Unity plugin](../../unity/Guidon/README.md)
and talks to the same public API (`/api/v1`, see
[the API's README](../../../src/app/api/v1/README.md)).

**Upgrading from the separate `GuidonTasks` and `GuidonReports` plugins**:
`install.ps1` removes them for you; by hand, delete both folders from
`Plugins/` before copying `Guidon` in - the module names are the same, so
Unreal won't build with both. Settings carry over (they belong to the
modules, not the folders).

> **Status: not compiled yet.** This plugin was written without an Unreal
> Engine toolchain available, so it has never been built. It targets
> **UE 5.4 or newer** (the reports module's minimum; the board alone was
> written for 5.3) using the stock `HTTP`, `HTTPServer`, `Json`, `ToolMenus`,
> `ImageWrapper`, `DeveloperSettings` and Slate modules. Expect a small first-build fix or two,
> most likely around engine API differences between versions. The one
> version switch already in the code is `FHttpRequestHandler`, a delegate
> from 5.4 and a `TFunction` before that (`GuidonAuth.cpp`). Please report
> build errors with the engine version.

## The board (Editor module)

`GuidonTasks` is an **Editor** module (`"Type": "Editor"` in `Guidon.uplugin`), so it
never ships in a packaged game and no API key or task data can end up in a
build your players run.

The UI is Slate. Colors come from the web app's dark theme tokens, the same
values as the Unity plugin's dark palette. Each column has the site's
colored status dot, and cards show a description preview, tags, priority,
due date and subtask progress (`✓ 2/5`).

## Setup

1. **Install:** run `install.ps1` from this folder against your project, e.g.:

   ```powershell
   ./install.ps1 -ProjectPath "C:\Users\you\Documents\Unreal Projects\MyGame"
   ```

   It copies the plugin into `<YourProject>/Plugins/Guidon/` and prints
   the exact next steps for your project (it detects whether you need to add
   a C++ class first). Doing it by hand is the same: copy the `Guidon`
   folder into your project's `Plugins/` folder
   (`<YourProject>/Plugins/Guidon/Guidon.uplugin`), then reopen the
   project and let the editor build the module. A C++ project is needed for
   that. A Blueprint-only project has to add one C++ class first (see
   Troubleshooting below), or you build the plugin once from a C++ project
   and copy the result over.
2. Open **Window → Guidon Tasks**. Check the **Base URL**
   (`https://useguidon.com`, or `http://localhost:5803` for a local dev
   server) and click **Log In**. Your browser opens the Guidon website. Click
   **Authorize** there and the tab picks up the key automatically.
3. Pick a project in the toolbar. Then:
   - Click a card to open it in the details panel on the right. There you
     edit the title, priority, due date (`YYYY-MM-DD`) and the Markdown
     description, then **Save**.
   - The status dropdown in the details panel changes the status right away.
   - Drag a card onto another column to change its status. It lands at the
     end of that column.
   - **+** on a column opens an inline title box. **Enter** creates the task,
     **Esc** cancels.
   - Subtasks: the checkbox toggles done/todo. The box below adds one with
     Enter. Clicking a subtask opens it, and **← Back to parent task** returns
     to its parent.
   - Comments: write a comment and click **Post**.
   - **Copy Git ref** copies `guidon#1a2b3c4d`. Put it in a commit, PR or
     branch name, and the GitHub integration links and moves the task.

## Board columns

The board shows the project's own columns: the labels, order, colours and
hidden columns set in the web app's project settings, plus any custom
columns, loaded from `GET /api/v1/projects/{id}/columns`. The status list
offers only visible columns. A column marked as a done column (`is_done`)
counts toward subtask progress and is where a ticked subtask goes when the
built-in Done column is hidden. Against an older Guidon without that
endpoint, the plugin falls back to the six default columns, and against one
that doesn't send `is_done`, only Done counts as finished.

## Priorities

The priority list and the card's priority dot follow the project's own
priorities, custom ones included, loaded from
`GET /api/v1/projects/{id}/priorities` (most important first). A priority
without its own colour uses the plugin's built-in colour, or grey for a
custom one. Cards with the same position are ordered by priority. Against
an older Guidon without that endpoint, the plugin offers the four
built-ins (Critical, High, Medium, Low). A status or priority the plugin
doesn't know is kept as is and shown by its key, in grey.

## Auto-refresh

While the Guidon Tasks tab is open and the editor is the application in
front, the board and the open task's comments reload every 30 seconds
(a Slate active timer, so a closed or hidden tab costs nothing). It shows
no "Loading" label, waits while you drag a card or type in the details
panel, only redraws on a real change, and drops a reload that overlaps your
own change. The **Auto-refresh** checkbox in the toolbar turns it off; the
choice is stored with the other settings.

## Moodboard

**Window → Guidon Moodboard** (or **Moodboard** in the board's toolbar) opens
a second tab with the project's reference images and concept art -
Knowledge → Moodboard on the website - for the project picked in the Guidon
Tasks tab (**Refresh** picks up a change). Thumbnails can be filtered by tag
or searched by caption; clicking one opens it in its own window, with **Open
source** for its link. Images are decoded with `FImageUtils` into transient
textures that live only while the tab is open - nothing is imported into
the project's Content. Adding images stays on the website (**Open in
Browser**).

Like the rest of this plugin, the moodboard hasn't been compiled here: it
uses only the modules already listed (`FImageUtils` is part of `Engine`) and
the same HTTP/Slate patterns as the board.

## Login and storage

Login uses the same loopback flow as the Unity plugin. The engine's
`HTTPServer` binds `/callback` on the first free port in 51820-51829. The
browser goes to `/auth/plugin-login?client=unreal` and is redirected back
there with a freshly issued key. The plugin never sees your password.
Waiting times out after 5 minutes. **Cancel** stops it sooner.

To make a busy port fail right away instead of silently later, the login
calls `FHttpServerModule::StartAllListeners()`. That also starts any other
HTTPServer listeners registered in the editor, such as Remote Control's.
After login only the plugin's own route is unbound. The listener on that
port stays up until the editor closes, because it may be shared.

The key is stored machine-wide with `FPlatformMisc::SetStoredValue`: the
registry under `HKCU\Software\Guidon\GuidonTasks` on Windows, a per-user
config file elsewhere. It is never in the project's `Config/` folder, so it
can't be committed to your game's repo. It appears on the website under
**Profile → API Keys** as **"Unreal Plugin"**, separate from the Unity and
Blender keys. **Log Out** clears the key locally but doesn't revoke it on
the server. Revoke it on the website if you lose a machine.

## Status changes and permissions

Status changes follow the project's permission rules. When the server
refuses a change, the card goes back to its old column and the server's
error message appears in the red bar under the toolbar.

## Troubleshooting

- **"This project does not have any source code. You need to add C++ source
  files to the project from the Editor before you can generate project
  files."** Your project is Blueprint-only. In the editor: **Tools → New C++
  Class...** → base class **None** → **Create Class**. Accept the default
  name. The editor closes to add a `Source/` folder and regenerate project
  files; this turns your project into a C++ project (required for any C++
  plugin, not just this one). After that, generating project files and
  building works as normal.
- **"The following modules are missing or built with a different engine
  version: ... GuidonTasks. Would you like to rebuild them now?"** This is
  expected on first use - the plugin ships as source and has never been
  compiled for your engine version. Click **Yes**. If your project lists
  *other* modules alongside `GuidonTasks` in that prompt, those are
  pre-existing plugins/modules in your project unrelated to Guidon; a
  failure in one of them can block the whole rebuild. To isolate whether
  `GuidonTasks` itself compiles, test it in a fresh, empty C++ project first
  (File → New Project → Blank, with a starter C++ class) before adding it to
  a project that already has other custom plugins.
- **A module other than `GuidonTasks` fails to compile** ("`X` could not be
  compiled. Try rebuilding from source manually."): that's a problem with
  that other module, not this plugin. Fix or remove it, or test GuidonTasks
  in a clean project as above.
- **GuidonTasks itself fails to compile**: please report the build error
  together with your exact engine version (`Help → About Unreal Editor`) -
  see the note under "Status" above.

## Not implemented (v1)

- No reordering within a column. A dropped card always goes to the end.
- No editing of assignees or tags. Tags are shown but not editable.
- The description is edited as raw Markdown. There is no rendered preview.

## In-game reports (Runtime module)

In-game bug reports straight into Guidon. A player or tester presses **F9**
(configurable; not F8, which is Play-In-Editor's "eject"). The game pauses
and shows a small form. **Send** creates a Backlog task titled `[Bug] …` /
`[Crash] …` / `[Feedback] …`, labelled `in-game`, with:

- a **screenshot** (JPEG) taken just before the form appeared,
- the **recent log** (the last 300 lines by default; logging is compiled out
  of Shipping builds),
- a table of **details**: project, build version and configuration, engine
  version, platform, OS, CPU, GPU, memory, level, game time, resolution, FPS
  and the player pawn's location, plus anything your game adds.

### Setup

1. In the **Guidon Tasks** tab, click **Reports** in the toolbar. The board
   then shows only bug reports - from the game and from the website's
   widget - and **All Tasks** switches back.
2. Click **Set Up In-Game Reports**. That creates a report key for the open
   project (you need the owner, admin or developer role there) and saves it,
   with the Base URL and project, in **Project Settings → Plugins → Guidon
   Reports** (`Config/DefaultGame.ini`). **Send Reports Here** appears when
   the game reports into a different project.

By hand instead: on the website, **Profile → API Keys**, create a key with
**only** the `reports:write` scope, and fill in **Base Url**, **Project Id**
(the id in the project's URL, `/projects/<id>/…`) and **Report Key** in
those Project Settings.

The reporter is a `GameInstanceSubsystem`, so it starts with the game and
needs no setup in any level.

> **The report key ships inside your game** (it's saved to
> `Config/DefaultGame.ini`). Treat it as public. That's why it must have only
> `reports:write`: that scope can file reports and nothing else, and the
> server enforces this. If it leaks and gets abused, revoke it on the
> website and ship a new one.

The reporter doesn't run in **Shipping** builds unless you turn on
**Enabled In Shipping**, e.g. for a public playtest.

### From Blueprints or C++

- `Get Game Instance Subsystem (Guidon Reports Subsystem)` → **Open Report
  Form**, e.g. from a pause-menu button.
- **Submit Report** sends a report from your own UI (title, description,
  category, extra metadata, screenshot on or off) and calls your event with
  the result.
- C++: `Subsystem->CollectMetadata.AddLambda([](TMap<FString, FString>& M) { M.Add(TEXT("quest"), ...); });`

While the form is open, input goes to the form (UI-only input mode, cursor
shown). On close, the plugin switches back to **Game Only** input and hides
the cursor. A game that uses a different input mode should re-apply its own.

### Verified (dither backdrop and dropdowns)

Not compiled, like the rest of this plugin. The board draws `Resources/dither-dark.png` (found through `IPluginManager`, hence the new `Projects` module dependency) behind everything, and the project, status and priority combo boxes use `GuidonStyle::ComboBox()`/`ComboRow()`. Remaining risk: a Slate API name differing on your engine version.

### Verified (2.0 merge)

Not compiled, like the rest of this plugin. The merge moved both modules
into one `Guidon.uplugin` unchanged and added the Reports filter and **Set Up
In-Game Reports** to the board (`SGuidonTasksWidget.cpp`), which writes
`UGuidonReportsSettings` through `TryUpdateDefaultConfigFile()`. The server
route behind the button (`POST /api/v1/projects/{id}/report-keys`) was
tested against a real local Guidon; the same flow ran end to end in the
Godot plugin.
