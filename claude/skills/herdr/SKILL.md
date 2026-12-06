---
name: herdr
description: Spawn and manage sub-agents or background programs in persistent Herdr terminals with herdr-core (`hc`). Use when the user asks to start a worker, sub-agent, or background agent in Herdr, delegate a task to another Claude/Codex instance, check on or message another terminal/agent, or run something that must keep running (dev server, long build).
---

# Herdr sub-agents (herdr-core / `hc`)

1. Check you are inside Herdr: `echo $HC_TERMINAL_ID` (e.g. `t1g`). Empty → tell the user to open this session from the Herdr app.
2. Read the current manual before acting: `hc --skill` (it is kept up to date with the installed version; trust it over this file).
3. Basic delegate loop:

```sh
hc run --bg --name <name> --cwd <trusted repo> claude "<exact task>. Report with hc send $HC_TERMINAL_ID when done or stuck."
hc wait <name>
hc read --lines 60 <name>
```

- Start workers only in folders Claude Code already trusts; otherwise they stop at the trust prompt. Never answer that prompt for the user.
- Workers are children of this session and end when it ends (unless `--outlive-parent`).
- Clean up when done: `hc kill <name> && hc rm <name>`.
