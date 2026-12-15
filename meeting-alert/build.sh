#!/bin/sh
# Builds HerdrMeetingAlert.app next to this script (ad-hoc signed). It needs no permissions, so
# rebuilding is free; HerdrCalendar.app (which holds the Calendars access) is left alone.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app=$here/HerdrMeetingAlert.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp "$here/src/Info.plist" "$app/Contents/Info.plist"
swiftc -O -o "$app/Contents/MacOS/HerdrMeetingAlert" "$here/src/main.swift"
codesign --force --sign - "$app" 2>/dev/null
echo "$app"
