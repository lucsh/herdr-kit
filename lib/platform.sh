# Sourced by install.sh and uninstall.sh: where Herdr lives on this computer and how to reach it.
#   PLATFORM     macos | wsl (Windows Herdr, run from its WSL distro) | linux
#   HERDR        the Herdr app home (layouts, themes, mods, settings.json, keys.json)
#   HERDR_APP    the herdr-app command, or empty when it can't be found
#   herdr_app    runs it with HERDR_APP_HOME set (translated to a Windows path under WSL)
#   winpath      prints a path the way Herdr on this computer sees it (a Windows path under WSL)

if [ "$(uname -s)" = Darwin ]; then PLATFORM=macos
elif [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || grep -qi microsoft /proc/version 2>/dev/null; then PLATFORM=wsl
else PLATFORM=linux; fi

HERDR_APP=
if [ "$PLATFORM" = wsl ]; then
  # %USERPROFILE%, asked from a Windows folder so cmd.exe doesn't warn about a UNC working directory.
  WIN_PROFILE=$(cd /mnt/c 2>/dev/null && cmd.exe /d /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')
  WINHOME=${WIN_PROFILE:+$(wslpath -u "$WIN_PROFILE" 2>/dev/null)}
  HERDR=${HERDR_APP_HOME:-${WINHOME:+$WINHOME/.config/herdr-app}}
  HERDR_EXE=${WINHOME:+$WINHOME/AppData/Local/Programs/herdr-app/herdr-app.exe}
  if command -v herdr-app.exe >/dev/null; then HERDR_APP=herdr-app.exe
  elif [ -n "$HERDR_EXE" ] && [ -x "$HERDR_EXE" ]; then HERDR_APP=$HERDR_EXE; fi
  # Hand HERDR_APP_HOME to Windows programs as a Windows path.
  case ":${WSLENV:-}:" in *:HERDR_APP_HOME/p:*) ;; *) export WSLENV="${WSLENV:+$WSLENV:}HERDR_APP_HOME/p" ;; esac
else
  HERDR=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
  command -v herdr-app >/dev/null && HERDR_APP=herdr-app
fi

# Runs herdr-app against $HERDR.
herdr_app() { HERDR_APP_HOME=$HERDR "$HERDR_APP" "$@"; }

# Prints $1 as Herdr sees it.
winpath() { if [ "$PLATFORM" = wsl ]; then wslpath -w "$1"; else printf '%s\n' "$1"; fi; }

# True when the Herdr desktop app is installed.
herdr_installed() {
  case $PLATFORM in
    macos) [ -d /Applications/Herdr.app ] || [ -d "$HOME/Applications/Herdr.app" ] ;;
    wsl) [ -n "${HERDR_EXE:-}" ] && [ -f "$HERDR_EXE" ] ;;
    *) [ -n "$HERDR_APP" ] ;;
  esac
}

# True when Windows Herdr runs its terminals and mods' commands in a WSL distro (Settings › Machines).
# Herdr reports it to mods as settings().wsl, from its settings.json.
herdr_wsl_on() { [ -f "$HERDR/settings.json" ] && grep -Eq '"wsl"[[:space:]]*:[[:space:]]*"[^"]' "$HERDR/settings.json"; }

# The shell startup file the resume line goes in.
shell_rc() { case ${SHELL:-} in */bash) echo "$HOME/.bashrc" ;; *) echo "$HOME/.zshrc" ;; esac; }
