import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stable } from "../inbox/verify-write.mjs";

const HOOK = new URL("../inbox/verify-write.mjs", import.meta.url).pathname;
const TOOL = "mcp__claude_ai_Slack__slack_send_message_draft";

/** A fresh expect file for one confirmed call. */
function expectFile(input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-guard-"));
  const file = path.join(dir, "expect.json");
  fs.writeFileSync(file, JSON.stringify({ tool: TOOL, input: stable(input) }));
  return file;
}
/** Runs the hook on one tool call; returns its exit code and stdout. */
const hook = (file, tool_name, tool_input) => {
  const r = spawnSync(process.execPath, [HOOK, file], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8" });
  return { code: r.status, out: r.stdout };
};

const confirmed = { channel_id: "D1", message: "hi there", thread_ts: "1.2" };

test("the exact confirmed call is allowed, keys in any order", () => {
  const r = hook(expectFile(confirmed), TOOL, { thread_ts: "1.2", message: "hi there", channel_id: "D1" });
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.out).hookSpecificOutput.permissionDecision, "allow");
});

test("only once", () => {
  const file = expectFile(confirmed);
  assert.equal(hook(file, TOOL, confirmed).code, 0);
  assert.equal(hook(file, TOOL, confirmed).code, 2);
});

test("changed text, another channel or a dropped thread is blocked", () => {
  for (const input of [{ ...confirmed, message: "hi there!" }, { ...confirmed, channel_id: "D2" }, { channel_id: "D1", message: "hi there" }]) {
    assert.equal(hook(expectFile(confirmed), TOOL, input).code, 2);
  }
});

test("any other tool is blocked, including a real send", () => {
  const file = expectFile(confirmed);
  assert.equal(hook(file, "mcp__claude_ai_Slack__slack_send_message", confirmed).code, 2);
  assert.equal(hook(file, "Bash", { command: "true" }).code, 2);
});

test("ToolSearch passes without a decision", () => {
  const r = hook(expectFile(confirmed), "ToolSearch", { query: "select:x" });
  assert.equal(r.code, 0);
  assert.equal(r.out, "");
});

test("a missing expect file blocks everything", () => {
  assert.equal(hook("/nonexistent/expect.json", TOOL, confirmed).code, 2);
});
