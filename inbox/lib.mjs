// Shared by fetch.mjs, draft.mjs and send.mjs: paths, config, and running headless `claude -p`
// connector calls.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const HOME = os.homedir();
export const HERE = path.dirname(new URL(import.meta.url).pathname);
export const CACHE_DIR = path.join(HOME, '.cache/herdr-inbox');
export const RUN_CWD = path.join(CACHE_DIR, 'run');
export const DRAFTS = path.join(CACHE_DIR, 'drafts.json');
const PROJECTS = path.join(HOME, '.claude/projects');
export const NO_LOCAL_TOOLS = ['--disallowedTools', 'Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task,Agent,Read,Glob,Grep'];

const DEFAULTS = {
  slackId: '',
  name: '',
  voiceFile: '',
  alertChannels: [],
  jiraSite: '',
  jql: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
  jiraMax: 15,
};

/** The value after a command-line flag. */
export const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const ME = path.join(CACHE_DIR, 'me.json');

/** config.json beside these scripts over the defaults, with slackId, name and jiraSite filled in from
 *  the signed-in accounts when config.json leaves them empty (looked up once, then cached in me.json). */
export async function config() {
  const cfg = { ...DEFAULTS, ...(await readJson(path.join(HERE, 'config.json'), {})) };
  let me = await readJson(ME, {});
  if ((!cfg.slackId && !me.slackId) || (!cfg.jiraSite && !me.jiraSite)) me = { ...me, ...(await whoami()) };
  return { ...cfg, slackId: cfg.slackId || me.slackId || '', name: cfg.name || me.name || '', jiraSite: cfg.jiraSite || me.jiraSite || '' };
}

/** Looks up the Slack user and the first Jira site through the connectors and caches what it found. */
async function whoami() {
  const profile = { tool: 'mcp__claude_ai_Slack__slack_read_user_profile', input: {} };
  const sites = { tool: 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources', input: {} };
  await fs.mkdir(RUN_CWD, { recursive: true });
  await runBatch([profile, sites]);
  const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''));
  const p = text(profile.result?.result ?? profile.result);
  const found = {};
  const id = (p.match(/User ID: (U\w+)/) || [])[1]; if (id) found.slackId = id;
  const name = (p.match(/Real Name: (.+)/) || [])[1]?.trim(); if (name) found.name = name;
  const list = sites.result?.data?.resources || sites.result?.resources || (Array.isArray(sites.result) ? sites.result : []);
  const jira = list.find((r) => (r.products || r.scopes || []).some((x) => (x.id || x) === 'jira' || String(x).includes('jira'))) || list[0];
  if (jira?.url) found.jiraSite = new URL(jira.url).host;
  if (Object.keys(found).length) await writeAtomic(ME, JSON.stringify({ ...(await readJson(ME, {})), ...found }, null, 1));
  return found;
}

/** JSON with sorted object keys, to compare tool inputs. */
export const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
/** Writes through a temp file so the mod never reads half a file. */
export async function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, text); await fs.rename(tmp, file);
}
/** Parsed JSON file, or fallback when missing or invalid. */
export async function readJson(file, fallback) { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; } }

/** Claude Code swaps large tool results for a pointer to a file it saved; read that file, only from its own projects folder. */
export async function toolText(block) {
  const c = block.content;
  let text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
  const saved = text.startsWith('<persisted-output>') && (text.match(/Full output saved to: (\S+)/) || [])[1];
  if (saved) {
    try { const real = await fs.realpath(saved); if (real.startsWith(fss.realpathSync(PROJECTS) + '/') && real.includes('/tool-results/')) text = await fs.readFile(real, 'utf8'); } catch {}
  }
  try { return JSON.parse(text); } catch { return text; }
}

/** One headless run: call each item's tool once with its exact input. Resolves item.result / item.error. */
export async function runBatch(items) {
  const tools = [...new Set(items.map((i) => i.tool))];
  const prompt = `You are a data fetcher for a dashboard. Call each tool below exactly once, with exactly the JSON input shown, all in parallel in one turn. Load deferred tools with ToolSearch first if needed. Call nothing else. Don't summarize or explain. When the results are back, reply only: done\n\n${items.map((it, i) => `${i + 1}. ${it.tool} ${JSON.stringify(it.input)}`).join('\n')}`;
  const args = ['-p', prompt, '--setting-sources', '', '--no-session-persistence', '--session-id', crypto.randomUUID(), '--model', 'haiku',
    '--output-format', 'stream-json', '--verbose', '--allowedTools', [...tools, 'ToolSearch'].join(','), ...NO_LOCAL_TOOLS];
  const child = spawn('claude', args, { cwd: RUN_CWD, env: { ...process.env, MAX_MCP_OUTPUT_TOKENS: '200000' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const uses = new Map(); const done = new Set(); const pending = []; let buf = ''; let errText = '';
  const settle = (useId, value, isError) => {
    const u = uses.get(useId); if (!u) return;
    const want = stable(u.input);
    let it = items.find((x) => !done.has(x) && x.tool === u.name && stable(x.input) === want);
    if (!it) {
      // Haiku reworded an input: accept only when the query itself still identifies one item.
      const cands = items.filter((x) => !done.has(x) && x.tool === u.name && (x.input.filters ?? x.input.jql) === (u.input.filters ?? u.input.jql));
      if (cands.length !== 1) return;
      it = cands[0];
    }
    done.add(it);
    if (isError) it.error = String(typeof value === 'string' ? value : JSON.stringify(value)).slice(0, 300); else it.result = value;
  };
  child.stdout.on('data', (d) => {
    buf += d; const lines = buf.split('\n'); buf = lines.pop();
    for (const l of lines) {
      let j; try { j = JSON.parse(l); } catch { continue; }
      const content = j.message && typeof j.message === 'object' ? j.message.content || [] : [];
      if (j.type === 'assistant') for (const b of content) if (b?.type === 'tool_use' && b.name.startsWith('mcp__claude_ai_')) uses.set(b.id, { name: b.name, input: b.input || {} });
      if (j.type === 'user') for (const b of content) if (b?.type === 'tool_result') pending.push(toolText(b).then((v) => settle(b.tool_use_id, v, !!b.is_error)));
    }
  });
  child.stderr.on('data', (d) => (errText += d));
  await new Promise((r) => {
    const t = setTimeout(() => { child.kill('SIGKILL'); r(); }, 150e3);
    child.on('close', () => { clearTimeout(t); r(); });
    child.on('error', (e) => { errText += String(e.message || e); clearTimeout(t); r(); });
  });
  await Promise.allSettled(pending);
  for (const it of items) if (!done.has(it)) it.error = errText.trim().slice(0, 300) || 'Claude did not return this result';
}
