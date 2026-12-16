import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FEATURES, parseFlags, resolveSelection, inferFromManifest, units, switchChanges, pruneList } from "../lib/features.mjs";

const CLI = new URL("../lib/features.mjs", import.meta.url).pathname;
const ALL_BUT_RESUME = ["inbox", "meeting-alerts", "calendar", "tasks", "pull-requests", "agent-banners"];
const sel = (argv, remembered = null, platform = "macos") => resolveSelection({ flags: parseFlags(argv), remembered, platform });

test("feature ids, order and switch keys", () => {
  assert.deepEqual(FEATURES.map((f) => f.id), [...ALL_BUT_RESUME, "resume"]);
  assert.deepEqual(FEATURES.map((f) => f.switchKey), ["feature_inbox", "feature_meeting_alerts", "feature_calendar", "feature_tasks", "feature_pull_requests", "feature_agent_banners", null]);
});

test("defaults: everything but resume", () => assert.deepEqual(sel([]).selected, ALL_BUT_RESUME));

test("--only is absolute", () => assert.deepEqual(sel(["--only", "inbox,tasks"], ["calendar"]).selected, ["inbox", "tasks"]));

test("remembered choice is used when no flags", () => assert.deepEqual(sel([], ["tasks"]).selected, ["tasks"]));

test("--skip and --with-resume adjust the remembered choice", () => {
  assert.deepEqual(sel(["--skip", "inbox", "--with-resume"], ["inbox", "tasks"]).selected, ["tasks", "resume"]);
  assert.deepEqual(sel(["--skip", "inbox"]).selected, ALL_BUT_RESUME.filter((f) => f !== "inbox"));
});

test("unknown id and --only with --skip are errors", () => {
  assert.throws(() => parseFlags(["--only", "inbx"]), /inbox, meeting-alerts/);
  assert.throws(() => parseFlags(["--only", "inbox", "--skip", "tasks"]), /--only|--skip/);
  assert.throws(() => parseFlags(["--only"]), /--only/);
});

test("macOS-only features are unavailable elsewhere, with a reason", () => {
  const r = sel(["--only", "calendar,tasks"], null, "wsl");
  assert.deepEqual(r.selected, ["tasks"]);
  assert.deepEqual(r.unavailable, [{ id: "calendar", reason: "macOS only" }]);
  assert.deepEqual(sel([], null, "linux").selected, ["inbox", "tasks", "pull-requests"]);
});

test("dependencies", () => {
  assert.ok(units(["meeting-alerts"], "macos").includes("calendar-helper"));
  assert.ok(!units(["meeting-alerts"], "macos").includes("calendar-panel"));
  assert.ok(units(["calendar"], "macos").includes("calendar-panel") && units(["calendar"], "macos").includes("calendar-helper"));
  assert.ok(units(["pull-requests"], "macos").includes("notify"));
  assert.ok(!units(["pull-requests"], "wsl").includes("notify"));
  assert.ok(units(["agent-banners"], "macos").includes("notify"));
  assert.deepEqual(units([], "macos"), []);
});

test("inferFromManifest on an all-features install", () => {
  const lines = ["/h/.config/herdr-app/mods/inbox", "/h/.config/herdr-app/mods/meeting-alert", "/h/.config/herdr-app/mods/day-calendar",
    "/h/.config/herdr-app/mods/repo-tasks", "/h/.config/herdr-app/mods/pr-flow", "/h/.local/share/herdr-notify", "/h/.config/herdr-app/mods/my-tabs"];
  assert.deepEqual(inferFromManifest(lines), ALL_BUT_RESUME);
  assert.deepEqual(inferFromManifest([...lines, "/h/.local/share/herdr-kit/herdr-app-session-label.py"]), [...ALL_BUT_RESUME, "resume"]);
  assert.equal(inferFromManifest([]), null);
});

test("first --only inbox --prune on an existing install prunes the rest", () => {
  assert.deepEqual(pruneList(["inbox", "calendar", "tasks"], ["inbox"]), ["calendar", "tasks"]);
  assert.deepEqual(pruneList(null, ["inbox"]), []);
});

test("switchChanges is empty when the selection didn't change", () => assert.deepEqual(switchChanges(["inbox", "agent-banners"], ["inbox", "agent-banners"]), {}));

test("switchChanges on deselect and reselect", () => {
  assert.deepEqual(switchChanges(["inbox", "tasks", "agent-banners"], ["tasks", "calendar", "agent-banners"]), { feature_inbox: false, feature_calendar: true });
});

test("agent banners switched off when not chosen", () => {
  assert.deepEqual(switchChanges(null, ["inbox", "pull-requests", "meeting-alerts"]), { feature_agent_banners: false });
  assert.deepEqual(switchChanges(["inbox"], ["inbox"]), {});
  assert.deepEqual(switchChanges(["agent-banners"], []), { feature_agent_banners: false });
});

test("CLI resolve prints key=value lines; bad flag exits 2", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "features-"));
  const none = path.join(dir, "none");
  const r = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", none, "--manifest", none, "--only", "inbox"], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  assert.equal(r.status, 0, r.stderr);
  const kv = Object.fromEntries(r.stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  assert.equal(kv.selected, "inbox");
  assert.equal(kv.previous, "");
  assert.equal(kv.units, "inbox");
  assert.deepEqual(JSON.parse(kv.switches), { feature_pull_requests: false, feature_meeting_alerts: false, feature_agent_banners: false });
  const remembered = path.join(dir, "features");
  fs.writeFileSync(remembered, "inbox\ntasks\n");
  const r2 = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", remembered, "--manifest", none, "--only", "tasks"], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  assert.match(r2.stdout, /^previous=inbox tasks$/m);
  assert.match(r2.stdout, /^prune=inbox$/m);
  const bad = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", none, "--manifest", none, "--only", "bogus"], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /inbox/);
});

test("CLI list prints one line per feature with availability", () => {
  const r = spawnSync(process.execPath, [CLI, "list", "--platform", "wsl"], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  const lines = r.stdout.trim().split("\n").map((l) => l.split("|"));
  assert.equal(lines.length, 7);
  const cal = lines.find((l) => l[0] === "calendar");
  assert.equal(cal[4], "0");
  assert.equal(cal[5], "macOS only");
  assert.equal(lines.find((l) => l[0] === "resume")[6], "0");
});

test("--only none selects nothing (the checklist with everything unticked)", () => {
  assert.deepEqual(sel(["--only", "none"], ["inbox", "tasks"]).selected, []);
  assert.deepEqual(switchChanges(["inbox", "tasks"], []), { feature_inbox: false, feature_tasks: false });
  assert.deepEqual(switchChanges(["inbox", "agent-banners"], []), { feature_inbox: false, feature_agent_banners: false });
});

test("CLI: prune covers everything installed, even features deselected on an earlier run", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "features-"));
  const remembered = path.join(dir, "features"), manifest = path.join(dir, "manifest.txt");
  fs.writeFileSync(remembered, "inbox\n");
  fs.writeFileSync(manifest, "/h/.config/herdr-app/mods/inbox\n/h/.config/herdr-app/mods/repo-tasks\n/h/.config/herdr-app/mods/my-tabs\n");
  const r = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", remembered, "--manifest", manifest, "--only", "none"], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  assert.match(r.stdout, /^prune=inbox tasks$/m);
});

test("CLI: an empty remembered file means no features, not 'no file'", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "features-"));
  const remembered = path.join(dir, "features"), manifest = path.join(dir, "manifest.txt");
  fs.writeFileSync(remembered, "\n");
  fs.writeFileSync(manifest, "/h/.config/herdr-app/mods/repo-tasks\n");
  const r = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", remembered, "--manifest", manifest], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  assert.match(r.stdout, /^selected=$/m);
  assert.match(r.stdout, /^previous=$/m);
  assert.match(r.stdout, /^prune=tasks$/m);
});

test("headless features (no block to grey out) are switched off whenever they end up unselected", () => {
  assert.deepEqual(switchChanges(null, ["tasks"]), { feature_pull_requests: false, feature_meeting_alerts: false, feature_agent_banners: false });
  assert.deepEqual(switchChanges(["pull-requests", "tasks"], ["tasks"]), { feature_pull_requests: false });
  assert.deepEqual(switchChanges(["tasks"], ["tasks"]), {});
});

test("inferFromManifest also reads the Tasks block and the resume merges", () => {
  assert.deepEqual(inferFromManifest(["/h/.config/herdr-app/mods/inbox"], { tasksBlock: true, resumeMerge: true }), ["inbox", "tasks", "resume"]);
  assert.deepEqual(inferFromManifest([], { tasksBlock: true }), ["tasks"]);
  assert.equal(inferFromManifest([], {}), null);
});

test("CLI: agent banners aren't reported as left over while pull requests still need the notify helper", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "features-"));
  const remembered = path.join(dir, "features"), manifest = path.join(dir, "manifest.txt");
  fs.writeFileSync(remembered, "pull-requests\n");
  fs.writeFileSync(manifest, "/h/.config/herdr-app/mods/pr-flow\n/h/.local/share/herdr-notify\n");
  const r = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", remembered, "--manifest", manifest], { encoding: "utf8", env: { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), "features-home-")) } });
  assert.match(r.stdout, /^prune=$/m);
});

test("CLI: a Tasks block or resume merge in an empty-manifest home counts as installed", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "features-home-"));
  fs.mkdirSync(path.join(home, ".claude"));
  fs.writeFileSync(path.join(home, ".claude/CLAUDE.md"), "<!-- herdr-kit:tasks:start -->\nx\n<!-- herdr-kit:tasks:end -->\n");
  fs.writeFileSync(path.join(home, ".zshrc"), "# >>> herdr-kit resume\nsource x\n# <<< herdr-kit resume\n");
  const none = path.join(home, "none");
  const r = spawnSync(process.execPath, [CLI, "resolve", "--platform", "macos", "--remembered", none, "--manifest", none], { encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.match(r.stdout, /^previous=tasks resume$/m);
  assert.match(r.stdout, /^selected=tasks resume$/m);
});
