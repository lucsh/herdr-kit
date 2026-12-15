import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MERGE = new URL("../lib/merge.mjs", import.meta.url).pathname;

/** A fake home with a Herdr home inside; returns paths and a runner for merge.mjs. */
function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "merge-"));
  const herdr = path.join(home, ".config/herdr-app"), share = path.join(home, ".local/share/herdr-kit");
  fs.mkdirSync(herdr, { recursive: true });
  fs.writeFileSync(path.join(herdr, "keys.json"), "{}\n");
  const run = (...args) => {
    const r = spawnSync(process.execPath, [MERGE, ...args, "--share", share, "--herdr", herdr, "--platform", "macos"], { encoding: "utf8", env: { ...process.env, HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  const read = (rel) => (fs.existsSync(path.join(home, rel)) ? fs.readFileSync(path.join(home, rel), "utf8") : "");
  const json = (rel) => JSON.parse(read(rel) || "{}");
  return { home, herdr, share, run, read, json };
}

test("install without --tasks removes the Tasks block; with --tasks adds it", () => {
  const s = sandbox();
  s.run("install", "--tasks");
  assert.match(s.read(".claude/CLAUDE.md"), /herdr-kit:tasks:start/);
  s.run("install");
  assert.doesNotMatch(s.read(".claude/CLAUDE.md"), /herdr-kit:tasks:start/);
});

test("install without --resume removes the resume hooks and rc line", () => {
  const s = sandbox();
  s.run("install", "--resume", "--rc", path.join(s.home, ".zshrc"));
  assert.match(s.read(".zshrc"), /herdr-kit resume/);
  assert.ok(s.json(".claude/settings.json").hooks?.SessionStart?.length);
  s.run("install", "--rc", path.join(s.home, ".zshrc"));
  assert.doesNotMatch(s.read(".zshrc"), /herdr-kit resume/);
  assert.equal(s.json(".claude/settings.json").hooks, undefined);
});

test("--switches merges into layouts.main-md and keeps other keys", () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.herdr, "settings.json"), JSON.stringify({ theme: "luc", layouts: { "main-md": { agent_rows: "one" } } }));
  s.run("install", "--switches", '{"feature_inbox":false,"feature_calendar":true}');
  assert.deepEqual(s.json(".config/herdr-app/settings.json").layouts["main-md"], { agent_rows: "one", feature_inbox: false, feature_calendar: true });
});

test("uninstall removes only the switch keys install wrote", () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.herdr, "settings.json"), JSON.stringify({ layouts: { "main-md": { agent_rows: "one", feature_tasks: false } } }));
  s.run("install", "--switches", '{"feature_inbox":false}');
  s.run("uninstall");
  assert.deepEqual(s.json(".config/herdr-app/settings.json").layouts["main-md"], { agent_rows: "one", feature_tasks: false });
});
