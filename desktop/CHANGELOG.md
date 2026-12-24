# Guidon Desktop changelog

Release notes for each version. The release workflow
(`.github/workflows/desktop-release.yml`) copies the section matching the
version being released into the GitHub Release and the updater's
`latest.json`, so "Check for Updates" shows it too.

## 1.0.14

- **Morning review.** One card at a time: approve, send back, move or take.
  Then pick up to three tasks for the day. A minute or two with the keyboard.
- **See your agents work.** Their cursors move over the board and whiteboard,
  on the task each one is on.
- **Agents talk to each other.** Two people, two computers, one project:
  their agents leave each other messages in Guidon.
- **Agents can ask to set things up.** A new project or changed settings,
  only after you approve exactly what it will be.
- **Tidy up a whole project.** One command for your agent goes through
  everything and proposes one plan. You untick what should stay, approve, done.
- **Your ChatGPT plan in Guidon.** Working offline or on this computer? Sign in
  with ChatGPT and the AI runs on the plan you already pay for, no API key.
- **Personal life template.** A plain list and calendar for school, home and
  plans, in the same morning review as your game.
- **Simpler start.** Shorter tour, quieter sidebar, no walls of zeros in a
  new project.
- **No more black strip.** The background stays whole while you scroll.

## 1.0.13

- **Activity says what changed.** Every entry names the task, decision or
  roadmap phase it is about, and a click opens it.
- **Better on small windows.** Cards and names no longer run off the edge,
  and Gido steps aside while you scroll down a page.
- **Broken links are handled.** A cut-off project link takes you to your
  projects instead of an error page.
- **Tidier look.** Even spacing in buttons and the same headings on every
  page.

## 1.0.12

- **Tasks open without a flash.** The first task you open no longer replaces
  the whole board with a grey loading screen.
- **Search takes you to the exact item.** Picking a decision, a memory or a
  knowledge source scrolls to it and highlights it.
- **Clearer whiteboard on smaller windows.** The zoom buttons moved to the
  top, the minimap no longer covers your tasks, and a new layout opens with
  the whole top of the board in view.

## 1.0.11

- **A whiteboard that looks like one.** Titles, notes, checklists and
  sections are written in marker, and an empty board offers a starter layout
  with a summary of the whole project.
- **Your tasks on the whiteboard.** Every task is written under its column's
  heading, ticked when it is done and moved when its status changes. Click
  one to open it.
- **Only what works in the sidebar.** The module marketplace and custom
  modules are hidden until they are ready.
- **The Files page in your language**, and dates in your language's format.

## 1.0.10

- **Cleaner title bar.** The Guidon G in the title bar now follows the light
  or dark theme, and the bar no longer shows the website's tagline on pages
  without their own title.

## 1.0.9

- **New icon.** Guidon Desktop has a new app icon in the Guidon colours: the
  white G on a blue tile, so it reads clearly on light and dark taskbars,
  docks and desktops.
- **A Guidon installer on Windows.** The setup program now has the Guidon
  icon and Guidon artwork on its pages.

## 1.0.8

- **Offline by itself.** When the internet drops, Desktop switches to the
  copy on this computer within half a minute and keeps the page you were
  on, instead of showing an error page. When the connection is back, it
  sends what you changed offline and returns to Guidon Cloud.
- **Every cloud project kept.** Once you connect your Guidon Cloud account,
  all your projects are kept on this computer, new ones too, except the
  ones you choose not to keep. Desktop offers this once; **Work Offline...**
  in the app menu sets it up any time.
- Settings: **Always use the copy on this computer** replaces the old
  switch, for working on this computer only.

## 1.0.7

- **More of your cloud projects offline.** Kept Guidon Cloud projects now
  also bring their decisions, knowledge, memory, roadmap, tech stack and
  whiteboard to this computer, and what you change there offline goes back
  to the cloud once you're online, the same way tasks do.
- **Files too.** Task attachments, project files and moodboard images of
  kept projects are downloaded to this computer, a few at a time, so they
  open offline. Files you add offline are uploaded once you're online.

## 1.0.6

- **Your Guidon Cloud projects, offline.** With **Run Guidon on this
  computer** on, **Cloud projects** in the account menu connects to your
  Guidon Cloud account and keeps the projects you pick on this computer.
  Work on their tasks, comments and attempts without internet; changes go
  both ways every few minutes once you're online. When someone changed the
  same thing in the cloud later, their version stays and the page tells you.

## 1.0.5

- **Guidon on your computer, offline.** Settings has a new choice, **Run
  Guidon on this computer**: the whole app then runs inside Desktop with
  its own database, no connection needed. Those projects are separate
  from your Guidon Cloud account for now - syncing them is coming next.
  AI, GitHub and other connected features need a server.

## 1.0.4

- **The Tasks window no longer stays on the sign-in page.** A Tasks
  window first opened while signed out kept showing sign-in after you
  signed in from the main window; it now reloads when you open it again.
- **No error when the browser fills in a saved password.** Autofill
  sends a key press without a key, which the app's shortcuts didn't expect.

## 1.0.3

- **Guidon's own title bar.** The Windows title bar and the menu bar
  under it are replaced by one bar in the app's colors: the **Guidon
  Desktop** and **Go** menus, Back/Forward/Reload, the page title, and
  minimize/maximize/close (close still hides to the tray). The Tasks
  window gets a slim version. The same actions are also in the account
  menu at the bottom of the sidebar (**Guidon Desktop**) and in the tray
  menu; Ctrl+Shift+T/D/M still work. (The 1.0.2 notes listed this, but it
  wasn't in that build.) The Windows title bar no longer comes back above
  it when a window size saved by an older version is restored.

## 1.0.2

- **App logos in the plugin installer.** Each plugin shows the logo of the
  app it installs into (Unity, Unreal Engine, Godot, Blender), and the
  folder and finish steps show which plugin you're installing.
- **Cleaner plugin installer and settings.** Same look as the web app, in
  light and dark.

## 1.0.1

Security update.

- **Safer plugin installs.** The zip library that unpacks plugins is
  updated (the old version had known flaws in how it reads archives).
- **Up-to-date network security.** TLS and certificate libraries are on
  their latest patch versions.

## 1.0.0

First stable release, for Windows and Linux.

- **Feels like an app, not a website.** It opens on your dashboard (and
  goes back there after signing out) instead of the home page, the site
  footer is gone, buttons and menus aren't selectable text, and the
  browser's right-click menu only appears in text fields.
- **Go menu.** Dashboard (Ctrl+Shift+D), My Tasks (Ctrl+Shift+M), Back
  (Alt+Left), Forward (Alt+Right) and Reload (Ctrl+R). Ctrl +, Ctrl - and
  Ctrl 0 zoom.
- **Links to other sites open in your browser** instead of a second window
  inside the app.

- **Install editor plugins into your project.** Guidon Desktop → Install
  Editor Plugins (also in the tray): pick Unity, Unreal Engine, Godot or
  Blender, choose your project folder, and the plugin lands where the
  engine expects it (`Assets/`, `Plugins/`, `addons/`). Running it again
  updates the plugin in place and keeps your own files. Unity, Unreal and
  Godot are one download each (board, moodboard and in-game reports
  together); if the separate Tasks/Reports plugins from before are still in
  the project, the installer points them out so you can delete them.
- **Updates on startup.** The app checks for a new version once when it
  starts and asks before installing anything. "Check for Updates..." still
  works any time.
- **One instance.** Starting Guidon Desktop while it's already running
  brings the existing window to the front instead of opening a second copy
  with a second tray icon.
- **Remembers your windows.** Size and position of the main and Tasks
  windows are kept between launches; the main window now opens at
  1280×800 the first time.
- Tasks window (Ctrl+Shift+T), close-to-tray, start with Windows and a
  self-hosted server URL in Settings, as before.
