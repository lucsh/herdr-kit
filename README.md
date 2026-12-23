# herdr-kit

My Herdr desktop app setup, for any Mac, and for Windows through WSL.

![Herdr with the kit installed](docs/screenshot.png)

The feature pictures below are mocks with made-up names and data (sources in `docs/mocks/`), drawn in the kit's `luc` theme.

## What you get

Everything below except the layout, theme, Files panel, status bar and agents sidebar is optional: the installer asks which features you want (see [Pick your features](#pick-your-features)).

- **The `main-md` layout.** It has a sidebar, a tab bar and a bottom status bar. Click `<` at the top right to show `+`, Files, Changes, Pull requests, Calendar, Inbox and Tasks. Click `>` to hide the buttons and leave open panels in place.
- **The `luc` theme.** It uses the colors of luc.sh: olive-black background, warm off-white text, coral accent.
- **Files panel.** It has a search box. Code opens in a syntax-highlighted pane and markdown opens in a preview pane.
- **Tasks panel.** Each repo gets one to-do list, shared by all of its worktrees. Outside a repo it shows a global list; inside one, the header switches between the repo's list and the global one. Agents add to the same list with `tasks add "[<branch>] <text>"`. The `tasks` command is zamarrowski/herdr-tasks' CLI, pinned in `kit.env`.
- **Status bar.** It shows the focused Claude session's model, effort, context, 5-hour and weekly usage, cost, run time and account. It also shows the folder, the branch with its count of changed files, and the lines added and removed. `cmd-shift-o` opens the focused folder in Finder.
- **Agents sidebar.** Each agent gets two lines: its name, how long it has been working, and its status; then its space or folder with the git branch, and the model ("Opus 5.5") or program. The name is the pane's name when you give it one (hover a row and press Rename, or `pane.rename`), else the agent's own title. The timer counts while the agent works and keeps counting through an approval prompt. Once the agent is idle it shows the work behind it and how long it has sat: "took 23m · idle 3h", or, before a run has been seen, the Claude session's total time, "Σ 53m · idle 3h" (from the status line; other agents show just "idle 3h"). Working agents show a braille spinner. Settings › Look has **Agent rows** (One line, Two lines, Custom), **Agent working time** and **Agent gradient** (off by default: a working agent's name runs a moving gradient from the theme's grey to its text white); see [Custom agent rows](#custom-agent-rows).

  ![Agents sidebar: two lines per agent, or one](docs/images/agents-sidebar.png)

  ![Settings › Look: Agent rows and Agent working time](docs/images/settings.png)

- **Agent banners.** When an agent needs you, or finishes while you're looking elsewhere, you get a macOS banner from `HerdrNotify.app` instead of Herdr's in-app note. Clicking it brings Herdr forward on that agent. Until Herdr Notify is allowed to post, these alerts stay in-app. Other in-app notes are unchanged.
- **Pull requests panel.** It's a tab next to Files and Changes, with two lists. **Waiting on you** shows what needs you now: PRs that ask you for a review by name, your PRs whose CI finished failing, and your PRs that are ready to merge. Each one leaves the list once it's dealt with. **Agents** lists the PRs your agents opened. Click a PR in either list to see its CI, logs and comments. It's based on jjangsky/herdr-pr-flow 0.6.0 (MIT), and no longer follows its releases.
- **GitHub banners.** A macOS banner, from a small helper app called `HerdrNotify.app`, fires when someone asks you for a review by name, when CI finishes failing on one of your PRs, when one of your PRs becomes ready to merge, and when one is merged. Click a banner to open the PR. Herdr checks GitHub once a minute while it's open. After a gap (lid closed, Herdr quit) or a burst of more than 3 events, you get one summary banner instead.
- **Calendar panel.** It shows today's macOS Calendar events with a now line and Join buttons for video calls. **Sync** forces your accounts to refresh (it has Calendar.app reload them, opening it hidden if needed). A small helper app, `HerdrCalendar.app`, reads the calendar with its own permission; the installer builds it.
- **Meeting alerts.** A minute before each meeting with a call link, a card appears in the middle of every screen, above every app (full-screen ones included), and rings. **Join** (Enter) opens the call, **Snooze 1 min** brings it back, **Dismiss** (Esc) closes it. Join opens each service in the app you pick (`openWith`: Meet in Chrome, Zoom straight into the Zoom app, huddles in Slack, and so on). A small helper app, `HerdrMeetingAlert.app`, draws the card; it needs no permissions. Settings (lead time, calendars, sound, `openWith`) are in `~/.local/share/herdr-meeting-alert/config.json`.

  ![Meeting alert card in the middle of the screen](docs/images/meeting-alert.png)

- **Next meeting in the macOS menu bar.** With Meeting alerts enabled, the countdown shows the next meeting that matches your filters. Hover for the full title. When no matching meetings are coming up today, a calendar icon takes its place. Click either to see today's schedule and join a call. Hold Command and drag the item to move it closer to the clock.

  ![Hovering over the countdown shows the full meeting title. Clicking opens today's schedule with Join buttons.](docs/images/calendar-menu.png)

- **Inbox panel.** Slack DMs waiting on you, your mentions, alert channels you follow, and your open Jira tickets, refreshed every 5 minutes. It reads them through Claude Code's claude.ai Slack and Atlassian connectors (a short Haiku run, with no local tools and only the search tools allowed), and finds your Slack user and Jira site by itself. **Draft reply** writes a reply with Sonnet, optionally in your own voice (`voiceFile`: any markdown style guide); you edit it in place. **Put in Slack** saves it as a draft in that conversation and opens it, so you send it from Slack yourself: messages an app posts are labelled "Sent using Claude", drafts you send aren't. A safety hook lets only that exact draft through; posting a message directly is disallowed. Settings are in `~/.local/share/herdr-inbox/config.json`.

  ![Inbox: Slack DMs, mentions and alerts with a drafted reply; Jira tickets](docs/images/inbox.png)

- **Right column.** Calendar, Inbox and Tasks share it; drag the dividers to change the split, or the column's left edge to change its width. The tab-bar buttons show and hide each one, and `cmd-shift-g` toggles the whole column.
- **Sub-agents from any session.** A `herdr` Claude Code skill: ask any Claude session running in Herdr to "spin up a sub-agent for X", and it starts a worker in its own terminal with `hc`, waits for it and reports back. The worker shows as that session's child, and you can attach to it at any time.
- **Reboot resume (off by default):** after a reboot, each terminal resumes the Claude session it was running.

## Requirements

- The Herdr desktop app 0.1.21 or newer, opened at least once.
- `git`, `jq`, `rsync`, and Node.js 20 or newer.
- `gh`, logged in, for the Pull requests panel and the GitHub banners.
- Xcode command-line tools (`xcode-select --install`), to build the calendar, GitHub banner and meeting alert helpers.
- Claude Code (`claude`), signed in to a claude.ai account with the Slack and Atlassian connectors, for the Inbox panel.
- `python3`, only for `--with-resume`.

## Windows (WSL)

Run the same installer from inside your WSL distro. It finds the Windows Herdr app and installs the layout, theme and mods into its home (`C:\Users\<you>\.config\herdr-app`). The Claude side (status line, `tasks`, the `herdr` skill) goes into your WSL home, where Claude runs.

- **Herdr must run in WSL.** In Herdr, open Settings › Machines › This computer, pick your distro, and Restart. Mods then run `git` and `gh` in the distro, and read your Linux home.
- **Prerequisites** come from apt: `sudo apt install jq nodejs gh git rsync` (Node 20 or newer).
- **Keys:** `ctrl-shift-g` toggles the right column, and `alt-shift-o` opens the focused folder in Explorer (Herdr already uses `ctrl-shift-o` on Windows).
- **GitHub banners** are Windows notifications (from Windows PowerShell); clicking one opens the PR. Agent alerts stay as Herdr's in-app notes.
- **The Calendar panel is macOS only.** It shows a note on Windows; hide it with its tab-bar button.
- **`--with-resume`** writes its line to `~/.bashrc` when your shell is bash.

## Install

```sh
git clone <this repo> ~/Repos/herdr-kit
~/Repos/herdr-kit/install.sh --check         # what's missing, what would block; changes nothing
~/Repos/herdr-kit/install.sh                 # asks which features to install
```

Asking an agent to install it? Point it at this folder: `AGENTS.md` walks it through choosing features, checking, installing and verifying.

You can rerun it at any time; it updates what it installed, keeps your last choice of features, and changes nothing else.

### Pick your features

| Feature | Id | Needs |
|---|---|---|
| [Inbox](#what-you-get) (Slack + Jira, drafted replies) | `inbox` | Claude Code with the claude.ai Slack and Atlassian connectors |
| [Meeting alerts and menu bar countdown](#what-you-get) | `meeting-alerts` | macOS |
| Calendar panel | `calendar` | macOS |
| Tasks panel and `tasks` command | `tasks` | |
| Pull requests panel and GitHub banners | `pull-requests` | `gh`, signed in |
| Agent banners | `agent-banners` | macOS |
| Reboot resume (off by default) | `resume` | `python3` |

- **In a terminal**, the installer shows these as a checklist, starting from your last choice (or everything but reboot resume). Type numbers to toggle, Enter to install.
- **Flags** skip the checklist: `--only inbox,tasks` installs exactly those; `--skip meeting-alerts` takes them out of your last choice; `--with-resume` adds reboot resume.
- **Rerun with fewer features**, and the ones you dropped stay installed but switched off, and the installer says so. `--prune` removes them, keeping your `config.json` files and task lists.
- **Afterwards**, Settings › Look has an on/off for each installed feature: off hides its panel or banners and stops its background work (no Inbox fetches, no meeting checks, no GitHub polling). A rerun never changes a switch you set yourself.
- **Panels start hidden** after an install. Click `<` at the top right to reveal their buttons.

It never overwrites files it didn't install. If a mod or layout of the same name exists, it stops before changing anything. `--force` backs those up as `*.bak-herdr-kit-*` and replaces them.

Settings are merged, never replaced:

| File | Change |
|---|---|
| Herdr `settings.json` | `theme: "luc"`, only if no theme is set |
| Herdr `keys.json` | `cmd-shift-g` and `cmd-shift-o`, each only if that key is free |
| Herdr `settings.json` | a feature's Settings switch, only when you add or drop that feature on a rerun |
| `~/.claude/settings.json` | the status line, only if none is set; otherwise the installer prints the one line to add to yours. With reboot resume, also two hooks |
| `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` | a marked "Tasks" block, with Tasks only |
| `~/.zshrc` | a marked `source` line, with reboot resume only |

Dropping Tasks or reboot resume on a rerun takes their lines out again (no files are deleted).

Every file it edits is backed up first as `<file>.bak-herdr-kit-<time>`.

## Where things go

| What | Where |
|---|---|
| Layout, theme, mods | `~/.config/herdr-app/` (or `$HERDR_APP_HOME`) |
| `tasks` command | `~/.local/bin/tasks` (needs to be on your PATH) |
| herdr-tasks checkout | `~/.local/share/herdr-tasks` |
| `herdr` Claude Code skill | `~/.claude/skills/herdr/` |
| Status line and hook scripts, install manifest, your feature choice (`features`) | `~/.local/share/herdr-kit/` |
| Calendar helper (source, build script, app) | `~/.local/share/herdr-calendar/` |
| GitHub banner helper (source, build script, app) | `~/.local/share/herdr-notify/` |
| Inbox scripts and `config.json` | `~/.local/share/herdr-inbox/` |
| Meeting alert helper (source, build script, app) and `config.json` | `~/.local/share/herdr-meeting-alert/` |
| Task lists | `~/.local/state/herdr-tasks/<repo>/tasks.json` |
| Today's events | `~/.cache/herdr-calendar/today.json` |
| GitHub watch state, "Waiting on you" list, notification permission | `~/.cache/herdr-github/` (`state.json`, `todo.json`, `notify.json`) |
| Status bar data | `~/.cache/herdr-claude/` |
| Inbox data, reply drafts, your detected Slack user and Jira site | `~/.cache/herdr-inbox/` (`inbox.json`, `drafts.json`, `me.json`) |
| Meetings already alerted | `~/.cache/herdr-calendar/alerted/` |

## Custom agent rows

Pick **Custom** under Settings › Look › Agent rows, and write `~/.config/herdr-app/agents-sidebar.json` (the kit never creates or changes it):

```json
{ "rows": [
    ["name", "|", "timer", "status"],
    ["folder", "branch", "|", "model"]
] }
```

Each row is a list of fields; `|` marks where the right-aligned part starts. Fields: `name`, `title` (the automatic name, even when renamed), `tab`, `space`, `folder`, `branch`, `program`, `model`, `effort`, `machine`, `timer`, `status`, `since` (time since the last status change). Empty fields disappear; under a space header `space` is left out. If the file is missing or invalid, the list uses Two lines and says why at the top.

## Uninstall

```sh
~/Repos/herdr-kit/uninstall.sh
```

This removes only what the installer created (files that were already there, even identical ones, stay) and reverts only the settings it changed, keeping any values you changed yourself. Your task lists are kept.

## Caveats

- The `my-*` mods and `files-md` are copies of Herdr's built-in mods: `my-agents` of 0.1.21's `agents`, the others (`tabs`, `pane`, `workspace-status`, `toast`, `files`) of 0.1.16's. Herdr updates won't reach them. The installer warns when the Herdr version differs, and runs `herdr-app check` on every mod.
- The calendar helper is ad-hoc signed, so every rebuild (when its source changes) makes macOS ask for Calendars and Automation access again. If Sync says nothing changed, check System Settings › Privacy & Security › Automation › Herdr Calendar › Calendar.
- The GitHub banner helper is ad-hoc signed too, so every rebuild makes macOS ask to allow its notifications again. If banners stop, check System Settings › Notifications › Herdr Notify.
- GitHub banners only fire while Herdr is open. Events from while it was closed or asleep arrive as one summary banner when it next checks.
- Meeting alerts and the Inbox only work while Herdr is open. If you also run another meeting app with full-screen alerts (MeetingBar, say), turn its alert off or both will ring.
- Meeting alerts follow every calendar unless `calendars` lists the ones to use; with `requireLink` on (the default), events without a call link are skipped. Call links are found for Zoom, Meet, Teams, Webex, Whereby and Around, or taken from the event's URL field.
- The Inbox costs Claude usage: each refresh is a Haiku run of about $0.005–0.008 (at most every 5 minutes while Herdr is open), and each drafted reply is a Sonnet run of about a cent. "Waiting on you" means the latest DM message isn't yours; Slack search can't see what you've read.
- The installer never replaces `config.json` in the Inbox and meeting alert folders; it creates one from `config.example.json` the first time.
- The status bar only sees Claude sessions on this computer. Sessions on remote machines write their data on that machine.
- To update the kit from a Mac where you've changed things, copy the changed `~/.config/herdr-app/mods/<name>` folders back into `herdr/mods/` (leave out `gpui-kit.d.ts` and `jsconfig.json`).
