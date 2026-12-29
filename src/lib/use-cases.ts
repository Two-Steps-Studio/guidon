/**
 * "Guidon for X" pages (src/app/for): one page per audience or job, written
 * as Markdown so the page and its .md twin can't drift. Every claim here
 * must match what ships (plugins/, src/lib/api/game-report.ts) - no stats,
 * no "unlimited". Pure: the pages, the twins and the sitemap read it.
 */

export const USE_CASES_UPDATED = "2026-12-14";

export type UseCase = { slug: string; title: string; description: string; shot: { name: "dashboard" | "gameReports"; alt: string }; markdown: string };

export const USE_CASES: UseCase[] = [
  {
    slug: "indie-game-developers",
    title: "Project management for indie game developers",
    description:
      "A task board for small game teams: in-game bug reports from Godot, Unity and Unreal, engine plugins, and a record of what was already tried.",
    shot: { name: "dashboard", alt: "Guidon dashboard of a small game team: open and overdue tasks, what is up next and recent activity" },
    markdown: `# Project management for indie game developers

Game development is full of trial and error: a physics fix that broke jumping, a shader that only fails on one GPU, a build setting nobody remembers changing. Guidon is a task board that keeps that history with each task, so the next person (or AI agent) doesn't try the same thing again.

## What a small game team gets

- **One board for the game.** Backlog, to do, in progress, review and done, with columns you can rename or hide. Subtasks, checklists, labels, due dates and recurring tasks.
- **Bug reports from inside the game.** Testers press a key in a running build, describe what happened, and a task arrives with a screenshot, the recent log and build details. [How in-game reports work](/for/game-bug-reports).
- **Your engine, not another browser tab.** Plugins for Godot, Unity, Unreal Engine 5 and Blender show the board in the editor. In Godot, a failed attempt links to the scenes it touched.
- **What was already tried.** Each task keeps its attempts: the approach, the outcome and why it didn't work.
- **Why things are the way they are.** Decisions and verified project knowledge sit next to the tasks they explain.
- **Commits and pull requests.** Connect GitHub, and a commit or pull request that mentions a task (\`guidon#1a2b3c4d\`) comments on it and moves it along the board.
- **A desktop window.** [Guidon Desktop](/download) for Windows and Linux adds a small always-on-top Tasks window and installs the editor plugins for you.
- **AI agents if you want them.** Claude Code, Cursor, Codex and other MCP clients can read a task's full context, record what they tried and hand the work back for review. Guidon works the same without them.

## What it costs

Guidon Cloud has a free plan; paid plans raise the limits. Or run Guidon yourself, free, with every feature (AGPL-3.0). See [pricing](/pricing).

## Compared with game-focused tools

Codecks and HacknPlan are built for game studios too. The comparisons say where each of them is the better pick: [Guidon vs Codecks](/compare/codecks), [Guidon vs HacknPlan](/compare/hacknplan).

## Try it

[Create a free account](/start), or [open the sandbox](/sandbox) to click around a project with sample tasks first.
`,
  },
  {
    slug: "game-bug-reports",
    title: "In-game bug reports for Godot, Unity and Unreal",
    description:
      "Let testers and players report bugs from inside your game. Each report becomes a task with a screenshot, the recent log and build details.",
    shot: { name: "gameReports", alt: "Guidon task board with a bug and a crash reported from the game, each with a screenshot" },
    markdown: `# In-game bug reports for Godot, Unity and Unreal

A bug described from memory after the play session is missing the part you need: which build, which scene, what the log said. A report sent from inside the game carries that with it.

## How it works

1. Install the Guidon plugin for your engine: Godot 4.2+, Unity or Unreal Engine 5 (C++ project). [Guidon Desktop](/download) can install it into your project.
2. In the engine's Guidon panel, open **Reports** and set up in-game reports. This creates a report key for the project.
3. In a running build, a tester presses the report key (F9 in Godot and Unreal, F8 in Unity, all configurable). The game pauses and a short form asks what happened.
4. **Send** creates a task in the project's backlog.

## What a report contains

- The tester's description and, if they give it, their name
- A screenshot of the moment they pressed the key
- The recent log
- Build and scene details, plus any fields your own code adds (in Godot, through the \`collect_metadata\` signal)

On the board, the **Reports** filter shows only bug reports, so triage doesn't get lost among planned work.

## Safe to ship in a build

The report key ships inside your game, so treat it as public. It has only the \`reports:write\` scope: it can file reports and nothing else - it can't read, change or delete anything, and the server enforces that. If a key is abused, revoke it on the website and ship a new one.

Reports accept only screenshots and logs (PNG, JPEG, WebP, TXT, LOG, JSON; up to 3 files of 10 MB each), and every field has a length limit. By default the reporter runs only in debug builds; turn on *Enabled in release* for a public playtest or early access.

## Other engines and your website

- **Any engine:** send a multipart request to \`POST /api/v1/projects/{projectId}/reports\` with a \`reports:write\` key. See the [developer docs](/developers).
- **Your website:** an embeddable widget files reports the same way, into the same Reports filter.

## Try it

Reports are on every plan, including the free one. [Create a free account](/start) or see [pricing](/pricing). For the rest of what Guidon does for game teams, see [Guidon for indie game developers](/for/indie-game-developers).
`,
  },
];

export function findUseCase(slug: string): UseCase | undefined {
  return USE_CASES.find((c) => c.slug === slug);
}
