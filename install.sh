#!/bin/bash
# Installs herdr-kit: the main-md Herdr layout and its core mods, the luc theme and the Claude status
# line bridge, plus the optional features you pick (lib/features.mjs lists them): Inbox, meeting
# alerts, Calendar, Tasks, Pull requests + GitHub banners, agent banners, reboot resume.
# Safe to rerun: it updates what it installed and keeps your last choice of features.
set -euo pipefail

KIT=$(cd "$(dirname "$0")" && pwd)
. "$KIT/kit.env"
. "$KIT/lib/platform.sh"
SHARE=$HOME/.local/share/herdr-kit
TASKS_DIR=$HOME/.local/share/herdr-tasks
CAL=$HOME/.local/share/herdr-calendar
NOTIFY=$HOME/.local/share/herdr-notify
INBOX=$HOME/.local/share/herdr-inbox
ALERT=$HOME/.local/share/herdr-meeting-alert
BIN=$HOME/.local/bin
MANIFEST=$SHARE/manifest.txt
FEATURES_FILE=$SHARE/features
FORCE=0 CHECK=0 PRUNE=0 CHOSEN=0
FEATURE_ARGS=()
STAMP=$(date +%Y%m%d-%H%M%S)

# Prints the flags.
usage() {
  cat <<EOF
Usage: ./install.sh [--only <features> | --skip <features>] [--with-resume] [--prune] [--check] [--force]

  Features: inbox, meeting-alerts, calendar, tasks, pull-requests, agent-banners, resume
  (all but resume by default). In a terminal, a checklist asks which to install; a rerun
  starts from your last choice. Installed features can be switched off in Settings › Look.

  --only <a,b>   install exactly these features (no checklist)
  --skip <a,b>   your last choice (or the defaults) without these (no checklist)
  --with-resume  add reboot resume: each terminal resumes its Claude session after a reboot
                 (a SessionStart/SessionEnd hook and a line in ~/.zshrc or ~/.bashrc)
  --prune        remove features you no longer select (keeps config.json files and task lists);
                 without it they stay installed, switched off
  --check        report prerequisites, the feature selection and anything that would block
                 the install, change nothing, exit 1 if a required item fails
  --force        back up (*.bak-herdr-kit-*) and replace files of the same name
                 that this kit did not install, instead of stopping
EOF
}
# Prints an error and stops.
die() { echo "herdr-kit: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
  case $1 in
    --check) CHECK=1 ;;
    --with-resume) FEATURE_ARGS+=(--with-resume) ;;
    --only|--skip) FEATURE_ARGS+=("$1" "${2:-}"); CHOSEN=1; shift ;;
    --prune) PRUNE=1 ;;
    --force) FORCE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

# ── preflight ────────────────────────────────────────────────────────────────
# Each line: ok, warn (works, minus a feature) or FAIL (install can't run), then the fix.
# "(person)" marks a fix only the person at the computer can do.
fails=0
# Records one check result; prints it in --check mode, or when it isn't ok.
report() {
  [ "$1" = FAIL ] && fails=$((fails + 1))
  if [ "$CHECK" = 1 ] || [ "$1" != ok ]; then printf '  %-4s %s%s\n' "$1" "$2" "${3:+  -> $3}"; fi
  return 0
}
# FAIL unless command $1 exists; $2 is the fix.
need() { if command -v "$1" >/dev/null; then report ok "$1"; else report FAIL "$1 not found" "$2"; fi; }

[ "$CHECK" = 1 ] && echo "Prerequisites ($PLATFORM):"
# Package hints for this computer.
if [ "$PLATFORM" = macos ]; then pkg() { echo "brew install $1"; }; else pkg() { echo "sudo apt install $1"; }; fi
case $PLATFORM in
  macos) report ok "macOS" ;;
  wsl) report ok "WSL, installing into Windows Herdr" ;;
  *) report warn "Linux is untested" "the Calendar panel and banners need macOS" ;;
esac
if herdr_installed; then report ok "Herdr app"; else report FAIL "Herdr app not installed" "download it from herdr.dev (person)"; fi
if [ -n "$HERDR" ] && [ -d "$HERDR" ]; then report ok "Herdr home $HERDR"; else report FAIL "${HERDR:-Herdr home} missing" "open the Herdr app once (person)"; fi
if [ "$PLATFORM" = wsl ]; then
  if herdr_wsl_on; then report ok "Herdr runs in WSL"
  else report FAIL "Herdr isn't set to use WSL" "open Herdr; if it is open, Settings › Machines › This computer, pick this distro, then Restart (person)"; fi
fi
if [ -n "$HERDR_APP" ]; then
  v=$(herdr_app --version 2>/dev/null | tr -d '\r' | awk '{print $2}')
  if [ -z "$v" ]; then report warn "couldn't read Herdr's version" "the kit needs Herdr $HERDR_MIN or newer; check with herdr-app --version"
  elif [ "$(printf '%s\n' "$HERDR_MIN" "$v" | sort -V | head -1)" != "$HERDR_MIN" ]; then report FAIL "Herdr $v is older than $HERDR_MIN" "update Herdr (person); the agents sidebar's pane names and Settings options need $HERDR_MIN or newer"
  elif [ "$v" = "$HERDR_BUILT" ]; then report ok "herdr-app $v"
  else report warn "Herdr $v, kit built against $HERDR_BUILT" "fine; the my-* mods are copies and won't get Herdr's updates"; fi
else report warn "herdr-app not found" "mod checks and the layout switch are skipped; press ctrl-shift-l in Herdr after"; fi
if [ "$PLATFORM" = macos ]; then need git "xcode-select --install (person)"; else need git "$(pkg git)"; fi
need jq "$(pkg jq)"
need rsync "$(pkg rsync)"
NODE_OK=0
if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; then report ok "node $(node -v)"; NODE_OK=1
elif [ "$PLATFORM" = macos ]; then report FAIL "Node.js 20+ not found" "brew install node (or nvm install 22)"
else report FAIL "Node.js 20+ not found" "$(pkg nodejs) (or nvm install 22)"; fi
[ "$fails" -eq 0 ] || [ "$CHECK" = 1 ] || die "$fails required item(s) missing (run ./install.sh --check for the full list)"

# ── features ─────────────────────────────────────────────────────────────────
# Runs lib/features.mjs resolve with $FEATURE_ARGS plus "$@", and reads its key=value lines.
resolve_features() {
  local out
  out=$(node "$KIT/lib/features.mjs" resolve --platform "$PLATFORM" --remembered "$FEATURES_FILE" --manifest "$MANIFEST" \
    ${FEATURE_ARGS[@]+"${FEATURE_ARGS[@]}"} "$@") || exit 2
  while IFS= read -r line; do
    case $line in
      selected=*) SELECTED=${line#*=} ;; previous=*) PREVIOUS=${line#*=} ;; units=*) UNITS=${line#*=} ;;
      unavailable=*) UNAVAILABLE=${line#*=} ;; prune=*) PRUNE_IDS=${line#*=} ;; switches=*) SWITCHES=${line#*=} ;;
    esac
  done <<< "$out"
}
# True when the selection installs unit $1 (see units() in lib/features.mjs).
has() { case " $UNITS " in *" $1 "*) return 0 ;; esac; return 1; }
# Without Node the selection can't be worked out; --check still reports everything else.
SELECTED="" PREVIOUS="" UNITS="" UNAVAILABLE="" PRUNE_IDS="" SWITCHES="{}"
if [ "$NODE_OK" = 1 ]; then resolve_features; fi

# The checklist: only in a terminal, and only when --only/--skip didn't already decide.
if [ "$NODE_OK" = 1 ] && [ "$CHECK" = 0 ] && [ "$CHOSEN" = 0 ] && [ -t 0 ] && [ -t 1 ]; then
  ids=() labels=() descs=() images=() avail=() reasons=() picked=()
  while IFS='|' read -r id label desc image ok reason _; do
    ids+=("$id"); labels+=("$label"); descs+=("$desc"); images+=("$image"); avail+=("$ok"); reasons+=("$reason")
    case " $SELECTED " in *" $id "*) picked+=(1) ;; *) picked+=(0) ;; esac
  done < <(node "$KIT/lib/features.mjs" list --platform "$PLATFORM")
  while :; do
    echo; echo "Features to install (pictures in README.md):"
    for i in "${!ids[@]}"; do
      if [ "${avail[$i]}" = 0 ]; then mark="-"; elif [ "${picked[$i]}" = 1 ]; then mark=x; else mark=" "; fi
      printf '  %d) [%s] %s: %s%s%s\n' $((i + 1)) "$mark" "${labels[$i]}" "${descs[$i]}" \
        "${images[$i]:+ (picture: ${images[$i]})}" "${reasons[$i]:+ (${reasons[$i]})}"
    done
    printf 'Type numbers to toggle (e.g. 1 3), or Enter to install: '
    read -r answer || answer=
    [ -z "$answer" ] && break
    for n in $answer; do
      case $n in ''|*[!0-9]*) continue ;; esac
      i=$((n - 1)); [ "$i" -ge 0 ] && [ "$i" -lt ${#ids[@]} ] && [ "${avail[$i]}" = 1 ] || continue
      picked[$i]=$((1 - picked[$i]))
    done
  done
  only=""; for i in "${!ids[@]}"; do [ "${picked[$i]}" = 1 ] && only="${only:+$only,}${ids[$i]}"; done
  FEATURE_ARGS=(--only "${only:-none}")
  resolve_features
fi
if [ "$CHECK" = 1 ]; then if [ "$NODE_OK" = 1 ]; then echo "Features: ${SELECTED:-none}"; else echo "Features: (worked out once Node.js 20+ is installed)"; fi; fi
if [ -n "${UNAVAILABLE:-}" ]; then
  IFS=';' read -ra un <<< "$UNAVAILABLE"
  for u in "${un[@]}"; do report warn "${u%%:*} isn't available here" "${u#*:}"; done
fi

gh_fix=$(pkg gh)
if has pull-requests; then
  if ! command -v gh >/dev/null; then report warn "gh not found" "$gh_fix, then gh auth login (person); needed by the Pull requests panel and GitHub banners"
  elif gh auth status >/dev/null 2>&1; then report ok "gh signed in"
  else report warn "gh not signed in" "gh auth login (person); needed by the Pull requests panel and GitHub banners"; fi
  [ "$PLATFORM" = wsl ] && report ok "GitHub banners as Windows notifications (agent alerts stay in Herdr)"
fi
if has calendar-helper || has notify || has meeting-alert; then
  if command -v swiftc >/dev/null; then report ok "swiftc"
  else report warn "swiftc not found" "xcode-select --install (person); needed to build the Calendar, banner and meeting alert helpers"; fi
fi
if has inbox; then
  if command -v claude >/dev/null; then report ok "claude"
  else report warn "claude (Claude Code) not found" "install Claude Code and sign in (person); the Inbox panel reads Slack and Jira through its claude.ai connectors"; fi
fi
if has resume; then
  if [ "$PLATFORM" = macos ]; then need python3 "xcode-select --install (person)"; else need python3 "$(pkg python3)"; fi
fi
if has tasks; then case ":$PATH:" in *":$BIN:"*) report ok "$BIN on PATH" ;; *) report warn "$BIN not on PATH" "add it to $(shell_rc) so agents can run tasks" ;; esac; fi
if [ -f "$HOME/.claude/settings.json" ] && jq -e '.statusLine' "$HOME/.claude/settings.json" >/dev/null 2>&1 \
  && [ "$(jq -r '.statusLine.command // ""' "$HOME/.claude/settings.json")" != "$SHARE/statusline.sh" ]; then
  report warn "Claude Code already has a status line" "it is kept; the installer prints one line to add for the Herdr status bar"
fi
[ "$fails" -eq 0 ] || [ "$CHECK" = 1 ] || die "$fails required item(s) missing (run ./install.sh --check for the full list)"

# ── what goes where ──────────────────────────────────────────────────────────
srcs=() dsts=()
# Queues kit file $1 to be installed at $2.
add() { srcs+=("$KIT/$1"); dsts+=("$2"); }
# The install unit (lib/features.mjs units()) a mod belongs to; empty for core mods.
# gh-banners and meeting-alert are core: their layout blocks are always shown (0 px), so their mods
# must exist; they stay idle while their feature's switch is off or the platform can't run them.
mod_unit() { case $1 in inbox) echo inbox ;; day-calendar) echo calendar-panel ;; repo-tasks) echo tasks ;; pr-flow) echo pull-requests ;; esac; }
add herdr/layouts/main-md.json "$HERDR/layouts/main-md.json"
add herdr/themes/luc.json "$HERDR/themes/luc.json"
for m in "$KIT"/herdr/mods/*/; do
  m=$(basename "$m"); u=$(mod_unit "$m")
  if [ -z "$u" ] || has "$u"; then add "herdr/mods/$m" "$HERDR/mods/$m"; fi
done
add claude/statusline.sh "$SHARE/statusline.sh"
add claude/skills/herdr "$HOME/.claude/skills/herdr"
if has tasks; then add bin/tasks "$BIN/tasks"; fi
if has inbox; then add inbox "$INBOX"; fi
if has calendar-helper; then add calendar "$CAL"; fi
if has notify; then add notify "$NOTIFY"; fi
if has meeting-alert; then add meeting-alert "$ALERT"; fi
if has resume; then
  add herdr/claude-resume.zsh "$HERDR/claude-resume.zsh"
  add claude/herdr-app-session-label.py "$SHARE/herdr-app-session-label.py"
fi

# True when the manifest says a previous run installed $1.
ours() { [ -f "$MANIFEST" ] && grep -qxF "$1" "$MANIFEST"; }
# True when $1 and $2 have the same contents (ignoring Herdr's generated files).
same() { diff -rq -x gpui-kit.d.ts -x jsconfig.json -x HerdrCalendar.app -x HerdrNotify.app -x HerdrMeetingAlert.app -x .built-source.sha -x config.json "$1" "$2" >/dev/null 2>&1; }

clashes=()
for i in "${!dsts[@]}"; do
  d=${dsts[$i]}
  if [ -e "$d" ] && ! ours "$d" && ! same "${srcs[$i]}" "$d"; then clashes+=("$d"); fi
done
if [ "$CHECK" = 1 ]; then
  echo "Would block the install:"
  [ ${#clashes[@]} -eq 0 ] && echo "  ok   nothing"
  for d in ${clashes[@]+"${clashes[@]}"}; do
    echo "  FAIL $d exists and was not installed by herdr-kit  -> rename it, or ask the person before --force"
    fails=$((fails + 1))
  done
  if [ "$fails" -eq 0 ]; then echo "Ready to install."; exit 0; fi
  echo "$fails item(s) to fix first."; exit 1
fi
if [ ${#clashes[@]} -gt 0 ]; then
  if [ "$FORCE" = 0 ]; then
    printf 'herdr-kit: these exist and were not installed by herdr-kit:\n' >&2
    printf '  %s\n' "${clashes[@]}" >&2
    die "nothing changed. Rename or remove them, or rerun with --force to back them up and replace them"
  fi
  mkdir -p "$SHARE"; touch "$MANIFEST"
  for d in "${clashes[@]}"; do mv "$d" "$d.bak-herdr-kit-$STAMP"; echo "backed up $d"; echo "$d" >> "$MANIFEST"; done
fi

# ── files ────────────────────────────────────────────────────────────────────
echo "Installing into $HERDR"
mkdir -p "$SHARE" "$BIN"
touch "$MANIFEST"
for i in "${!dsts[@]}"; do
  s=${srcs[$i]} d=${dsts[$i]}
  mkdir -p "$(dirname "$d")"
  existed=0; [ -e "$d" ] && existed=1
  # Windows folders (/mnt/<drive>) can't take Unix owners and modes.
  case $d in /mnt/[a-z]/*) keep=(-rlt) ;; *) keep=(-a) ;; esac
  # config.json is the person's (Inbox, meeting alerts): never replaced or deleted.
  if [ -d "$s" ]; then rsync "${keep[@]}" --delete --exclude gpui-kit.d.ts --exclude jsconfig.json --exclude HerdrCalendar.app --exclude HerdrNotify.app --exclude HerdrMeetingAlert.app --exclude .built-source.sha --exclude config.json "$s/" "$d/"
  else cp "$s" "$d"; fi
  # Only what this kit created (or --force replaced) is ours to remove later; an identical file
  # that was already there stays the person's.
  [ "$existed" = 0 ] && ! ours "$d" && echo "$d" >> "$MANIFEST"
done
mkdir -p "$HOME/.cache/herdr-claude"
chmod +x "$SHARE/statusline.sh"
if has tasks; then chmod +x "$BIN/tasks"; fi
if has calendar-helper; then chmod +x "$CAL/build.sh"; fi
if has notify; then chmod +x "$NOTIFY/build.sh"; fi
if has meeting-alert; then chmod +x "$ALERT/build.sh"; fi
for d in "$INBOX" "$ALERT"; do [ -d "$d" ] && [ ! -f "$d/config.json" ] && cp "$d/config.example.json" "$d/config.json"; done

# ── calendar helper (its own app, so it gets its own Calendars permission) ───
# Built only when missing or its source changed: each build is a new signature, and macOS asks again.
if has calendar-helper && command -v swiftc >/dev/null; then
  want=$(cat "$CAL/src/main.swift" "$CAL/src/Info.plist" | shasum | cut -c1-40)
  if [ ! -d "$CAL/HerdrCalendar.app" ] || [ "$(cat "$CAL/.built-source.sha" 2>/dev/null)" != "$want" ]; then
    echo "Building the calendar helper"
    sh "$CAL/build.sh" >/dev/null && echo "$want" > "$CAL/.built-source.sha"
    open -n -g -a "$CAL/HerdrCalendar.app" --args --sync
    echo "note: allow \"Herdr Calendar\" to access your calendars and to control Calendar when macOS asks"
  fi
fi

# ── GitHub banner helper (its own app, so its notifications have their own name and permission) ──
if has notify && command -v swiftc >/dev/null; then
  want=$(cat "$NOTIFY/src/main.swift" "$NOTIFY/src/Info.plist" | shasum | cut -c1-40)
  if [ ! -d "$NOTIFY/HerdrNotify.app" ] || [ "$(cat "$NOTIFY/.built-source.sha" 2>/dev/null)" != "$want" ]; then
    echo "Building the GitHub banner helper"
    sh "$NOTIFY/build.sh" >/dev/null && echo "$want" > "$NOTIFY/.built-source.sha"
    open -n -g -a "$NOTIFY/HerdrNotify.app" --args --test
    echo "note: allow notifications from \"Herdr Notify\" (alert style Banners) when macOS asks"
  fi
fi

# ── meeting alert helper (needs no permissions, so rebuilding asks nothing) ──
if has meeting-alert && command -v swiftc >/dev/null; then
  want=$(cat "$ALERT/src/main.swift" "$ALERT/src/Info.plist" | shasum | cut -c1-40)
  if [ ! -d "$ALERT/HerdrMeetingAlert.app" ] || [ "$(cat "$ALERT/.built-source.sha" 2>/dev/null)" != "$want" ]; then
    echo "Building the meeting alert helper"
    sh "$ALERT/build.sh" >/dev/null && echo "$want" > "$ALERT/.built-source.sha"
  fi
fi

# ── tasks CLI (zamarrowski/herdr-tasks, pinned) ──────────────────────────────
if ! has tasks; then :
elif [ -d "$TASKS_DIR/.git" ]; then
  git -C "$TASKS_DIR" fetch -q origin && git -C "$TASKS_DIR" checkout -q "$HERDR_TASKS_COMMIT"
elif [ -e "$TASKS_DIR" ]; then
  echo "note: $TASKS_DIR exists and is not a git checkout; left it alone (the tasks CLI may not work)"
else
  git clone -q "$HERDR_TASKS_REPO" "$TASKS_DIR" && git -C "$TASKS_DIR" checkout -q "$HERDR_TASKS_COMMIT"
  ours "$TASKS_DIR" || echo "$TASKS_DIR" >> "$MANIFEST"
fi

# ── settings merges ──────────────────────────────────────────────────────────
echo "Merging settings"
merge=(--share "$SHARE" --herdr "$HERDR" --platform "$PLATFORM" --rc "$(shell_rc)")
if has tasks; then merge+=(--tasks); fi
if has resume; then merge+=(--resume); fi
if [ "${SWITCHES:-\{\}}" != "{}" ]; then merge+=(--switches "$SWITCHES"); fi
node "$KIT/lib/merge.mjs" install "${merge[@]}"

# ── features no longer selected ──────────────────────────────────────────────
# The paths a feature installed (only the ones no selected feature still uses).
feature_paths() {
  case $1 in
    inbox) echo "$HERDR/mods/inbox"; echo "$INBOX" ;;
    meeting-alerts) echo "$ALERT"; has calendar-helper || echo "$CAL" ;;
    calendar) echo "$HERDR/mods/day-calendar"; has calendar-helper || echo "$CAL" ;;
    tasks) echo "$HERDR/mods/repo-tasks"; echo "$BIN/tasks"; echo "$TASKS_DIR" ;;
    pull-requests) echo "$HERDR/mods/pr-flow"; has notify || echo "$NOTIFY" ;;
    agent-banners) has notify || echo "$NOTIFY" ;;
    resume) echo "$HERDR/claude-resume.zsh"; echo "$SHARE/herdr-app-session-label.py" ;;
  esac
}
if [ -n "${PRUNE_IDS:-}" ] && [ "$PRUNE" = 0 ]; then
  echo "note: still installed: $PRUNE_IDS (switched off in Settings). Remove them with --prune"
elif [ -n "${PRUNE_IDS:-}" ]; then
  for f in $PRUNE_IDS; do
    while IFS= read -r p; do
      [ -n "$p" ] && [ -e "$p" ] || continue
      if ! ours "$p"; then echo "note: kept $p (herdr-kit didn't install it)"; continue; fi
      # Keep the person's config.json (Inbox, meeting alerts); the folder stays the kit's, so a later
      # install can fill it again.
      if [ -f "$p/config.json" ]; then find "$p" -mindepth 1 -maxdepth 1 ! -name config.json -exec rm -rf -- {} +
      else rm -rf -- "$p"; grep -vxF "$p" "$MANIFEST" > "$MANIFEST.tmp" || true; mv "$MANIFEST.tmp" "$MANIFEST"; fi
      echo "removed $p"
    done < <(feature_paths "$f" | sort -u)
  done
fi
printf '%s\n' $SELECTED > "$FEATURES_FILE"

# ── checks ───────────────────────────────────────────────────────────────────
if [ -n "$HERDR_APP" ]; then
  for m in "$KIT"/herdr/mods/*/; do
    m=$(basename "$m")
    [ -d "$HERDR/mods/$m" ] || continue
    herdr_app check "$(winpath "$HERDR/mods/$m")" >/dev/null 2>&1 || echo "warning: mods/$m failed \`herdr-app check $HERDR/mods/$m\`"
  done
  if herdr_app status >/dev/null 2>&1; then herdr_app do layout.switch '{"name":"main-md"}' >/dev/null && echo "Switched Herdr to main-md"
  else echo "Open Herdr and press ctrl-shift-l to pick the main-md layout"; fi
fi
echo "Done. Features: ${SELECTED:-none}."
if has tasks; then echo "New Claude/Codex sessions will know about \`tasks\`."; fi
