# Agents sidebar: findings from Herdr 0.1.21 (Task 1)

(a) State-change time: `AgentInfo.since`, epoch ms when the agent's reported state last changed, recorded by herdr-core (survives Herdr restarts; looking at a done agent leaves it alone; null for older cores' remote agents). Tabs also have `working_since` (tab level, not used). Used as the transition time in `track()`, falling back to `Date.now()`.

Pane names: `AgentInfo.pane_name` (set with `pane.rename {pane, name}`; with no name Herdr asks the person itself; "" unnames). Rename uses this instead of `hc label`.

(b) Automatic label, `herdr/mods/my-agents/main.js`:
- `clean()` line 32, `leadPanes()` line 34, `title(tab, lead)` line 45.
- In `render`, lines 287-302: `leads = leadPanes(panes())`, `tabs` map from `spaces()`, `labels` (title per agent; a tab with several agents uses each agent's own title), `detail` (null for an all-digits label), then the de-duplication pass: an agent whose detail is null gets its label back when another agent in the same space would otherwise read the same. `tabCounts` (agents per tab) is computed earlier in `render`.
- The row then shows `space · detail` in Priority/Pinned (`full`), or `detail ?? (digits ? program name : label)` under a space header.

(c) Row: `const row = (a, i, subs)` at line 303. Collapsed rail branch first; full row is one `h_flex` (30 px): logo (fold toggle when it has sub-agents), name, machine, fold chip, then on hover the Pin button (line 376) else the duration from `this.since(a)`, then `this.status(...)`. `track(list, now)` (line 100) stamps `this.changed` in localStorage; `since(a)` (line 135) feeds sorting.
