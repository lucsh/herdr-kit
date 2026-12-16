#!/usr/bin/env node
// PreToolUse hook for send.mjs. It runs
// before any tool executes in the send run:
//   node verify-write.mjs <expect.json>        hook input JSON on stdin: { tool_name, tool_input, ... }
//   node verify-write.mjs --canary <marker>    proves hooks run: creates <marker>, then blocks the call
// <expect.json> = { tool, input } with input as stable(confirmed input). send.mjs does not pre-approve the
// send tool, so this hook's "allow" is the only thing that permits it: with hooks off, the call is refused.
// Only the exact tool with the exact input is allowed, and only once (an `.allowed` marker is created
// atomically). ToolSearch passes without a decision because it only loads tool definitions. Exit 2 blocks.
import fs from 'node:fs';

/** Canonical JSON (sorted keys); send.mjs compares with this same function. */
export const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v));
export const BLOCK_TAG = '[herdr-inbox-guard]';

/** Blocks the call: Claude Code shows stderr to the model and the tool never runs. */
function block(reason) {
  process.stderr.write(`${BLOCK_TAG} Blocked: ${reason}. Nothing was sent. Do not try again.\n`);
  process.exit(2);
}

/** Decides one tool call against the confirmed one. */
function main() {
  if (process.argv[2] === '--canary') {
    try { fs.writeFileSync(process.argv[3], String(Date.now()), { flag: 'wx', mode: 0o600 }); } catch {}
    return block('safety check only (canary)');
  }
  const file = process.argv[2];
  let expect, hook;
  try { expect = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return block('no confirmed call on record'); }
  try { hook = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { return block('unreadable hook input'); }
  if (hook?.tool_name === 'ToolSearch') process.exit(0);
  if (hook?.tool_name !== expect.tool) return block(`only ${expect.tool} may run here, not ${hook?.tool_name}`);
  if (stable(hook.tool_input ?? {}) !== expect.input) return block('the input differs from what the user confirmed');
  try { fs.writeFileSync(`${file}.allowed`, String(Date.now()), { flag: 'wx', mode: 0o600 }); } catch { return block('this call was already made once'); }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'herdr-inbox: matches the draft you confirmed' } }) + '\n');
  process.exit(0);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) main();
