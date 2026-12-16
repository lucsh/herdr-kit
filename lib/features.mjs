// herdr-kit's optional features: which ones a run installs, what each needs, and what changes
// between runs. install.sh calls the CLI; the rules are tested in tests/features.test.js.
//
//   node features.mjs list --platform macos|wsl|linux
//     id|label|description|image|available(0/1)|reason|default(0/1), one line per feature
//   node features.mjs resolve --platform P --remembered <file> --manifest <file> [--only a,b] [--skip a,b] [--with-resume]
//     key=value lines: selected, previous, units, unavailable, prune, switches (JSON)
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

export const FEATURES = [
  { id: 'inbox', label: 'Inbox', description: 'Slack DMs, mentions, alerts and Jira tickets, with drafted replies (needs Claude Code)', image: 'docs/images/inbox.png', macOnly: false, default: true, switchKey: 'feature_inbox' },
  { id: 'meeting-alerts', label: 'Meeting alerts', description: 'a ringing card over every app a minute before each call', image: 'docs/images/meeting-alert.png', macOnly: true, default: true, switchKey: 'feature_meeting_alerts' },
  { id: 'calendar', label: 'Calendar', description: "today's macOS Calendar events with Join buttons", image: null, macOnly: true, default: true, switchKey: 'feature_calendar' },
  { id: 'tasks', label: 'Tasks', description: 'a to-do list per repo, and the tasks command for agents', image: null, macOnly: false, default: true, switchKey: 'feature_tasks' },
  { id: 'pull-requests', label: 'Pull requests and GitHub banners', description: 'PRs waiting on you, CI and reviews, with banners (needs gh)', image: null, macOnly: false, default: true, switchKey: 'feature_pull_requests' },
  { id: 'agent-banners', label: 'Agent banners', description: 'macOS banners when an agent needs you or finishes', image: null, macOnly: true, default: true, switchKey: 'feature_agent_banners' },
  { id: 'resume', label: 'Reboot resume', description: "each terminal resumes its Claude session after a reboot", image: null, macOnly: false, default: false, switchKey: null },
]
const IDS = FEATURES.map((f) => f.id)
/** Path fragments in manifest.txt that show a feature was installed. */
const MARKERS = { inbox: '/mods/inbox', 'meeting-alerts': '/mods/meeting-alert', calendar: '/mods/day-calendar', tasks: '/mods/repo-tasks', 'pull-requests': '/mods/pr-flow', 'agent-banners': '/herdr-notify', resume: 'herdr-app-session-label.py' }

/** Ids in FEATURES order. */
const ordered = (ids) => IDS.filter((id) => ids.includes(id))

/** A comma list of ids ("none" for no features), or an error naming the valid ones. */
function idList (flag, value) {
  if (!value || value.startsWith('--')) throw new Error(`${flag} needs a comma-separated list of: ${IDS.join(', ')}`)
  if (value === 'none') return []
  const ids = value.split(',').map((s) => s.trim()).filter(Boolean)
  const bad = ids.filter((id) => !IDS.includes(id))
  if (bad.length) throw new Error(`unknown feature ${bad.join(', ')}; choose from: ${IDS.join(', ')}`)
  return ids
}

/** --only, --skip and --with-resume from the arguments. */
export function parseFlags (argv) {
  const at = (flag) => argv.indexOf(flag)
  const only = at('--only') >= 0 ? idList('--only', argv[at('--only') + 1]) : null
  const skip = at('--skip') >= 0 ? idList('--skip', argv[at('--skip') + 1]) : []
  if (only && at('--skip') >= 0) throw new Error('use --only or --skip, not both')
  return { only, skip, withResume: argv.includes('--with-resume') }
}

/** The features this run installs: --only, else the remembered choice, else the defaults; then --skip,
 *  --with-resume, and what this platform can't run (reported with a reason). */
export function resolveSelection ({ flags, remembered, platform }) {
  let ids = flags.only ?? remembered ?? FEATURES.filter((f) => f.default).map((f) => f.id)
  ids = ids.filter((id) => !flags.skip.includes(id))
  if (flags.withResume && !ids.includes('resume')) ids = [...ids, 'resume']
  const unavailable = []
  ids = ids.filter((id) => {
    if (platform !== 'macos' && FEATURES.find((f) => f.id === id)?.macOnly) { unavailable.push({ id, reason: 'macOS only' }); return false }
    return true
  })
  return { selected: ordered(ids), unavailable }
}

/** What an earlier install had, judged from its manifest plus the merges it left (the Tasks block,
 *  resume's hooks or rc line), since a path that already existed isn't in the manifest; null when
 *  there's no sign of an install. */
export function inferFromManifest (lines, { tasksBlock = false, resumeMerge = false } = {}) {
  if (!lines.length && !tasksBlock && !resumeMerge) return null
  const ids = Object.entries(MARKERS).filter(([, m]) => lines.some((l) => l.includes(m))).map(([id]) => id)
  if (tasksBlock) ids.push('tasks')
  if (resumeMerge) ids.push('resume')
  return ordered(ids)
}

/** The install units the selection needs. Meeting alerts read the calendar helper's file; banners
 *  (GitHub on macOS, agents) come from the notify helper. */
export function units (selected, platform) {
  const has = (id) => selected.includes(id)
  const u = []
  if (has('inbox')) u.push('inbox')
  if (has('meeting-alerts')) u.push('meeting-alert')
  if (has('calendar')) u.push('calendar-panel')
  if (has('calendar') || has('meeting-alerts')) u.push('calendar-helper')
  if (has('tasks')) u.push('tasks')
  if (has('pull-requests')) u.push('pull-requests')
  if (has('agent-banners') || (has('pull-requests') && platform === 'macos')) u.push('notify')
  if (has('resume')) u.push('resume')
  return u
}

/** Settings switches to write: only for features whose selection changed. Features whose mods
 *  always run (agent banners in my-toast, GitHub banners, meeting alerts: no shown block for Herdr to
 *  grey out) are switched off whenever they end up unselected. */
export function switchChanges (previous, selected) {
  const out = {}
  if (previous) {
    for (const f of FEATURES) {
      if (!f.switchKey) continue
      const was = previous.includes(f.id), now = selected.includes(f.id)
      if (was !== now) out[f.switchKey] = now
    }
  }
  for (const [id, key] of [['pull-requests', 'feature_pull_requests'], ['meeting-alerts', 'feature_meeting_alerts'], ['agent-banners', 'feature_agent_banners']]) {
    if (!selected.includes(id) && (!previous || previous.includes(id))) out[key] = false
  }
  return out
}

/** Features installed (an earlier choice, or found in the manifest) that this run doesn't select:
 *  what --prune removes. A feature deselected without --prune stays here until it's pruned. */
export const pruneList = (previous, selected, installed = []) => ordered([...(previous ?? []), ...installed]).filter((id) => !selected.includes(id))

/** Lines of a file, or [] when it's missing. */
const lines = (file) => (file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [])

/** The CLI described at the top. */
function main (argv) {
  const opt = (name) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : null }
  const platform = opt('platform') ?? 'macos'
  if (argv[0] === 'list') {
    for (const f of FEATURES) {
      const ok = platform === 'macos' || !f.macOnly
      console.log([f.id, f.label, f.description, f.image ?? '', ok ? 1 : 0, ok ? '' : 'macOS only', f.default ? 1 : 0].join('|'))
    }
    return
  }
  if (argv[0] !== 'resolve') throw new Error('usage: features.mjs list|resolve --platform P …')
  // A remembered file, even an empty one ("no features"), wins; without one, judge from the manifest.
  const home = process.env.HOME ?? ''
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')
  const merges = {
    tasksBlock: read(`${home}/.claude/CLAUDE.md`).includes('herdr-kit:tasks:start'),
    resumeMerge: ['.zshrc', '.bashrc'].some((f) => read(`${home}/${f}`).includes('# >>> herdr-kit resume')) || read(`${home}/.claude/settings.json`).includes('herdr-app-session-label.py'),
  }
  const file = opt('remembered'), installed = inferFromManifest(lines(opt('manifest')), merges) ?? []
  const previous = file && fs.existsSync(file) ? ordered(lines(file).filter((id) => IDS.includes(id))) : inferFromManifest(lines(opt('manifest')), merges)
  const { selected, unavailable } = resolveSelection({ flags: parseFlags(argv), remembered: previous, platform })
  console.log(`selected=${selected.join(' ')}`)
  console.log(`previous=${(previous ?? []).join(' ')}`)
  console.log(`units=${units(selected, platform).join(' ')}`)
  console.log(`unavailable=${unavailable.map((u) => `${u.id}:${u.reason}`).join(';')}`)
  // Agent banners' only files are the notify helper; while the selection still needs it, nothing is left over.
  const sharedNotify = units(selected, platform).includes('notify')
  console.log(`prune=${pruneList(previous, selected, installed).filter((id) => !(id === 'agent-banners' && sharedNotify)).join(' ')}`)
  console.log(`switches=${JSON.stringify(switchChanges(previous, selected))}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (e) { console.error(`herdr-kit: ${e.message}`); process.exit(2) }
}
