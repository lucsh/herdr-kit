// Meeting alerts: launches ~/.local/share/herdr-meeting-alert/HerdrMeetingAlert.app (a ringing card in the
// middle of every screen, above every app) shortly before each meeting in today's calendar. Reads
// ~/.cache/herdr-calendar/today.json, written by HerdrCalendar.app, and runs that helper itself every
// 5 minutes so alerts don't depend on the Calendar panel being shown. Draws nothing (0 px block).
// Settings: ~/.local/share/herdr-meeting-alert/config.json.
import { View, div } from "gpui-kit";
import { exec, readTextFile, home, checking, notify, window, layoutOptions } from "herdr";

const DEFAULTS = { calendars: [], leadSeconds: 60, requireLink: true, sound: "Submarine" };
/** How long after the start a missed alert still fires (e.g. after waking from sleep). */
const GRACE_MS = 2 * 60000;

export default class MeetingAlert extends View {
  /** Checks every 20 s for a meeting to announce and refreshes the calendar every 5 minutes. */
  init(_props, cx) {
    this.base = `${home()}/.local/share/herdr-meeting-alert`;
    this.calApp = `${home()}/.local/share/herdr-calendar/HerdrCalendar.app`;
    this.file = `${home()}/.cache/herdr-calendar/today.json`;
    this.fired = new Set(); this.staleWarned = 0;
    // The alert app and the calendar helper are macOS apps; elsewhere there is nothing to run.
    if (checking() || window()?.platform !== "macos") return;
    this.refresh(cx);
    cx.timer.every(300000, cx => this.refresh(cx));
    cx.timer.every(20000, cx => this.check(cx));
    this.check(cx);
  }

  /** Runs the calendar helper in the background when today.json is over 4 minutes old. */
  refresh(cx) {
    if (layoutOptions()?.feature_meeting_alerts === false) return;
    cx.spawn(async () => {
      const day = await this.read(this.file);
      if (day?.fetched_at && Date.now() - Date.parse(day.fetched_at) < 240000) return;
      await exec("open", ["-n", "-g", "-a", this.calApp]).catch(() => null);
    });
  }

  /** Parsed JSON file, or null. */
  async read(path) {
    try { return JSON.parse(await readTextFile(path)); } catch { return null; }
  }

  /** Launches the alert for each meeting inside its window; warns when the calendar data is stale. */
  check(cx) {
    // Switched off in Settings: no checks, no alerts, no calendar helper runs.
    if (layoutOptions()?.feature_meeting_alerts === false) return;
    cx.spawn(async () => {
      const cfg = { ...DEFAULTS, ...(await this.read(`${this.base}/config.json`)) };
      const day = await this.read(this.file);
      const now = Date.now();
      const stale = !day || day.error || (day.fetched_at && now - Date.parse(day.fetched_at) > 20 * 60000);
      if (stale && now - this.staleWarned > 3600000) {
        this.staleWarned = now;
        notify({ title: "Meeting alerts paused", body: day?.error === "denied" ? "Calendar access is off for Herdr Calendar." : "Calendar data is out of date; check the Calendar helper.", level: "warning", timeout: 10000 });
      }
      if (!day?.events) return;
      for (const e of day.events) {
        if (e.all_day || e.declined) continue;
        if (cfg.calendars.length && !cfg.calendars.includes(e.calendar)) continue;
        if (cfg.requireLink && !e.link) continue;
        const start = Date.parse(e.start), key = `${e.id}|${e.start}`;
        if (this.fired.has(key) || now < start - cfg.leadSeconds * 1000 || now > start + GRACE_MS) continue;
        this.fired.add(key);
        const args = ["-n", "-a", `${this.base}/HerdrMeetingAlert.app`, "--args", "--id", e.id, "--title", e.title, "--start", e.start, "--end", e.end,
          "--calendar", e.calendar, "--sound", String(cfg.sound), ...(e.link ? ["--link", e.link] : [])];
        await exec("open", args).catch(() => null);
      }
    });
  }

  /** Nothing to show. */
  render() {
    return div().size(0);
  }
}
