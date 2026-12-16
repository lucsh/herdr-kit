#!/usr/bin/env node
// Puts one confirmed reply from drafts.json into Slack as a draft in its conversation, so you send it
// from Slack yourself (a message an app posts shows "Sent using Claude"; a draft you send doesn't).
//
//   node send.mjs --ts <message ts> --text <exact text the user confirmed>
//
// Where it goes (channel, thread) comes from the stored draft, not the command line. The run gets a
// PreToolUse hook (verify-write.mjs) that blocks every tool call except slack_send_message_draft with
// exactly this input, once; slack_send_message itself is disallowed outright. The draft tool is not
// pre-approved, so with hooks off the call is refused. A canary run first proves the hook really fires
// (cached for an hour). Prints {ok, link?, error?}.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CACHE_DIR, RUN_CWD, DRAFTS, HERE, NO_LOCAL_TOOLS, arg, readJson, writeAtomic } from './lib.mjs';
import { stable, BLOCK_TAG } from './verify-write.mjs';

const SEND = 'mcp__claude_ai_Slack__slack_send_message_draft';
const REAL_SEND = 'mcp__claude_ai_Slack__slack_send_message';
const GUARD_DIR = path.join(CACHE_DIR, 'write-guard');
const CANARY_OK = path.join(GUARD_DIR, 'canary-ok');
/** Single-quotes one shell word for the hook command line. */
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** --settings JSON that runs verify-write.mjs before every tool call. */
const hookSettings = (args) => JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: [process.execPath, path.join(HERE, 'verify-write.mjs'), ...args].map(shq).join(' ') }] }] } });

/** Runs claude with these args; resolves with stdout/stderr, and lets onLine see each stream-json line. */
function runClaude(args, { onLine, timeout = 150e3 } = {}) {
  return new Promise((resolve) => {
    const c = spawn('claude', args, { cwd: RUN_CWD, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', buf = '';
    const t = setTimeout(() => c.kill('SIGKILL'), timeout);
    c.stdout.on('data', (d) => {
      out += d; buf += d; const lines = buf.split('\n'); buf = lines.pop();
      if (onLine) for (const l of lines) { try { onLine(JSON.parse(l), c); } catch {} }
    });
    c.stderr.on('data', (d) => (err += d));
    c.on('error', (e) => { err += String(e.message || e); });
    c.on('close', () => { clearTimeout(t); resolve({ out, err }); });
  });
}

/** True when a hook demonstrably runs in a `claude -p` run like the send run. */
async function canary() {
  try { if (Date.now() - (await fs.stat(CANARY_OK)).mtimeMs < 3600e3) return true; } catch {}
  const marker = path.join(GUARD_DIR, `canary-${crypto.randomUUID()}`);
  await runClaude(['-p', 'Call the ToolSearch tool once with the query "select:Read". Call nothing else. Then reply only: done',
    '--setting-sources', '', '--no-session-persistence', '--model', 'haiku', '--output-format', 'json',
    '--settings', hookSettings(['--canary', marker]), '--allowedTools', 'ToolSearch', '--disallowedTools', `${NO_LOCAL_TOOLS[1]},${SEND},${REAL_SEND}`], { timeout: 90e3 });
  const ok = fss.existsSync(marker);
  await fs.rm(marker, { force: true });
  if (ok) await fs.writeFile(CANARY_OK, String(Date.now()));
  return ok;
}

/** Records the outcome on the draft. */
async function mark(ts, patch) {
  const all = await readJson(DRAFTS, {});
  if (all[ts]) { all[ts] = { ...all[ts], ...patch }; await writeAtomic(DRAFTS, JSON.stringify(all, null, 1)); }
}

/** Sends the confirmed text, or explains why nothing went out. */
async function main() {
  await fs.mkdir(GUARD_DIR, { recursive: true, mode: 0o700 });
  await fs.mkdir(RUN_CWD, { recursive: true });
  const ts = arg('--ts'), text = arg('--text');
  const draft = (await readJson(DRAFTS, {}))[ts];
  if (!draft || !draft.channel) throw new Error('no draft on record for that message');
  if (draft.sent) throw new Error('already in Slack');
  if (!text || !text.trim()) throw new Error('empty message');
  if (text.length > 5000) throw new Error('message over 5000 characters');
  if (!(await canary())) throw new Error("Sending is off: Claude Code isn't running the safety hook. Check that hooks aren't disabled in your Claude settings. Nothing went to Slack.");

  const input = { channel_id: draft.channel, message: text, ...(draft.threadTs ? { thread_ts: draft.threadTs } : {}) };
  const want = stable(input);
  const expect = path.join(GUARD_DIR, `${crypto.randomUUID()}.json`), allowed = `${expect}.allowed`;
  await fs.writeFile(expect, JSON.stringify({ tool: SEND, input: want }), { mode: 0o600, flag: 'wx' });
  await mark(ts, { sending: true, error: null });

  const prompt = `Call the tool ${SEND} exactly once with exactly this JSON input. Copy every value character for character, including whitespace, line breaks and punctuation; do not edit, shorten, fix, translate or reformat anything. Load the tool with ToolSearch first if it's deferred. Call no other tool. If the call fails, do not try again. Then reply only: done\n\n${JSON.stringify(input)}`;
  const uses = new Map(); const blocked = []; let denied = 0, ran = null;
  const { err } = await runClaude(['-p', prompt, '--setting-sources', '', '--no-session-persistence', '--session-id', crypto.randomUUID(),
    '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--settings', hookSettings([expect]), '--allowedTools', 'ToolSearch', '--disallowedTools', `${NO_LOCAL_TOOLS[1]},${REAL_SEND}`], {
    onLine: (j, child) => {
      const content = j.message && typeof j.message === 'object' ? j.message.content || [] : [];
      if (j.type === 'assistant') for (const b of content) if (b?.type === 'tool_use' && b.name === SEND) uses.set(b.id, b.input);
      if (j.type === 'user' && !ran) for (const b of content) {
        if (b?.type !== 'tool_result' || !uses.has(b.tool_use_id)) continue;
        const txt = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
        if (b.is_error && txt.includes(BLOCK_TAG)) { blocked.push(uses.get(b.tool_use_id)); continue; }
        // The hook creates its marker before it allows a call, so an error with no marker is a refusal.
        if (b.is_error && !fss.existsSync(allowed)) { denied++; continue; }
        ran = { input: uses.get(b.tool_use_id), isError: !!b.is_error, text: txt };
        child.kill('SIGTERM');
      }
    },
  });
  const hookAllowed = fss.existsSync(allowed);
  await Promise.all([fs.rm(expect, { force: true }), fs.rm(allowed, { force: true })]);

  if (ran && !hookAllowed) await fs.rm(CANARY_OK, { force: true });
  if (!ran) {
    if (hookAllowed) throw new Error('The send was allowed but no result came back. Check Slack before trying again.');
    if (blocked.length) throw new Error('Claude changed the message, so it was stopped before anything went out. Nothing went to Slack.');
    if (denied) { await fs.rm(CANARY_OK, { force: true }); throw new Error('The draft tool was refused (hook not applied). Nothing went to Slack.'); }
    throw new Error(err.trim().slice(0, 300) || 'Claude did not make the call. Nothing went to Slack.');
  }
  if (stable(ran.input) !== want) { await mark(ts, { sending: false, sent: true }); throw new Error('A draft WAS created, but not exactly as confirmed. Check it in Slack before sending.'); }
  if (ran.isError) {
    if (/attached_draft_exists/.test(ran.text)) throw new Error('That conversation already has a Slack draft. Send or delete it in Slack, then try again.');
    throw new Error(ran.text.slice(0, 300) || 'Slack refused the draft');
  }
  // channel_link is the conversation's https archives URL (JSON may escape its slashes).
  let link = null;
  try { link = JSON.parse(ran.text).channel_link || null; } catch { link = (ran.text.replace(/\\\//g, '/').match(/"channel_link":"(https:[^"]+)"/) || [])[1] || null; }
  await mark(ts, { sending: false, sent: true, sentText: text, sentAt: Date.now(), link });
  console.log(JSON.stringify({ ok: true, link }));
}
main().catch(async (e) => {
  const ts = arg('--ts');
  if (ts) await mark(ts, { sending: false, error: String(e.message || e).slice(0, 300) }).catch(() => {});
  console.log(JSON.stringify({ ok: false, error: String(e.message || e) }));
  process.exitCode = 1;
});
