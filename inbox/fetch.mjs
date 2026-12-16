#!/usr/bin/env node
// Fetches Slack DMs, mentions, alert channels and open Jira tickets through Claude Code's claude.ai
// connectors (one headless `claude -p` run, Haiku) and writes ~/.cache/herdr-inbox/inbox.json for the
// Herdr `inbox` mod.
//
//   node fetch.mjs [--max-age <seconds>]   skip when the cache is newer than that
//
// The run reads text anyone in Slack/Jira can write, so it gets no local tools, no user settings or
// hooks, and only the read tools listed below are allowed: anything else is denied in -p mode.
import fs from 'node:fs/promises';
import path from 'node:path';
import { CACHE_DIR, RUN_CWD, arg, config, readJson, writeAtomic, runBatch } from './lib.mjs';

const OUT = path.join(CACHE_DIR, 'inbox.json');
const LOCK = path.join(CACHE_DIR, 'fetch.lock');
const SLACK_SEARCH = 'mcp__claude_ai_Slack__slack_search_public_and_private';
const JIRA_SEARCH = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql';

/** "2026-12-15", local date. */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Slack `after:` date n days before the previous working day (Friday on a Monday). */
function sinceWork(n) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  do d.setDate(d.getDate() - 1); while (d.getDay() === 0 || d.getDay() === 6);
  d.setDate(d.getDate() - n);
  return ymd(d);
}
/** Slack `after:` date n days ago (exclusive, so n=2 covers yesterday and today). */
const sinceDays = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

/** Only one fetch at a time across every Herdr copy and terminal; a lock older than 5 minutes is stale. */
async function takeLock() {
  try { await fs.writeFile(LOCK, String(process.pid), { flag: 'wx' }); return true; } catch {}
  try { const st = await fs.stat(LOCK); if (Date.now() - st.mtimeMs > 300e3) { await fs.rm(LOCK, { force: true }); return takeLock(); } } catch {}
  return false;
}

/** A Slack search call, with the exact input shape the connector expects (Haiku rewrites anything else). */
function slackSearch(filters, { keywords, types, bots = false, limit = 20 } = {}) {
  const input = { filters, limit, sort: 'timestamp', include_context: false, natural_language_query: '', include_bots: bots };
  if (keywords) input.keywords = keywords;
  if (types) input.channel_types = types;
  return { tool: SLACK_SEARCH, input };
}

/** Messages from the connector's markdown search results. */
function parseSlack(payload) {
  const txt = typeof payload === 'string' ? payload : payload?.results || '';
  return txt.split(/\n### Result \d+ of \d+\n/).slice(1).map((b) => {
    const g = (re) => (b.match(re) || [])[1]?.trim();
    const chLine = g(/^Channel: (.+)$/m) || '';
    const fromLine = g(/^From: (.+)$/m) || '';
    const ts = g(/^Message_ts: ([\d.]+)$/m);
    const textPart = (b.split(/^Text:\s*$/m)[1] || '').split(/\n---\n/)[0];
    return {
      chId: (chLine.match(/\(ID: (\w+)\)/) || [])[1], chName: chLine.replace(/\s*\(ID: \w+\)\s*/, '').trim(),
      participants: (g(/^Participants: (.+)$/m) || '').replace(/\s*\(ID: \w+\)/g, ''),
      fromId: (fromLine.match(/\(ID: (\w+)\)/) || [])[1],
      fromName: fromLine.replace(/<[^>]*>/, '').replace(/\(ID: \w+\)/, '').replace(/\[BOT\]/, '').trim() || 'Someone',
      bot: /\[BOT\]/.test(fromLine),
      ts, time: ts ? Math.round(Number(ts) * 1000) : null,
      permalink: ((b.match(/Permalink: \[link\]\(([^)]+)\)/) || [])[1] || '').replace(/\\\//g, '/'),
      threadTs: (b.match(/[?&]thread_ts=([\d.]+)/) || [])[1] || null,
      text: textPart.split('\n').map((l) => l.replace(/^> ?/, '')).join('\n').trim()
        .replace(/<[^>|]+\|([^>]+)>/g, '$1').replace(/<#\w+>/g, '#channel').replace(/<@(\w+)>/g, '@$1'),
    };
  }).filter((m) => m.ts);
}

/** Issues from a JQL search result. */
function parseJira(payload) {
  const nodes = payload?.issues?.nodes || payload?.issues || [];
  return (Array.isArray(nodes) ? nodes : []).map((n) => ({
    key: n.key, summary: n.fields?.summary || '', status: n.fields?.status?.name || '',
    category: n.fields?.status?.statusCategory?.key || '', priority: n.fields?.priority?.name || '',
    type: n.fields?.issuetype?.name || '', updated: n.fields?.updated || '', url: n.webUrl || '',
  })).filter((i) => i.key);
}

/** Fetches every feed in one run and writes inbox.json; a failed feed keeps its previous value. */
async function main() {
  await fs.mkdir(RUN_CWD, { recursive: true });
  const maxAge = Number(arg('--max-age') || 0);
  const prev = await readJson(OUT, null);
  if (maxAge && prev?.fetched_at && Date.now() - Date.parse(prev.fetched_at) < maxAge * 1000) return;
  if (!(await takeLock())) return;
  try {
    const cfg = await config();
    await writeAtomic(OUT, JSON.stringify({ ...(prev || {}), fetching: true }, null, 1));
    const me = cfg.slackId;
    const items = [
      { key: 'dms', ...slackSearch(`after:${sinceWork(1)}`, { types: 'im,mpim', limit: 30 }) },
      me && { key: 'mentions', ...slackSearch(`after:${sinceWork(2)}`, { keywords: [`<@${me}>`], limit: 20 }) },
      cfg.alertChannels.length && { key: 'alerts', ...slackSearch(`${cfg.alertChannels.map((c) => `in:#${c.replace(/^#/, '')}`).join(' ')} after:${sinceDays(2)}`, { bots: true, limit: 15 }) },
      cfg.jiraSite && { key: 'jira', tool: JIRA_SEARCH, input: { cloudId: cfg.jiraSite, jql: cfg.jql, maxResults: cfg.jiraMax, fields: ['summary', 'status', 'priority', 'issuetype', 'updated'] } },
    ].filter(Boolean);
    await runBatch(items);

    const by = Object.fromEntries(items.map((i) => [i.key, i]));
    const errors = items.filter((i) => i.error).map((i) => `${i.key}: ${i.error}`);
    // A failed feed keeps its last good value rather than blanking the panel.
    const keep = (key, fresh) => (by[key]?.error ? prev?.[key] ?? [] : fresh);

    const dmsAll = by.dms?.result ? parseSlack(by.dms.result) : [];
    const myLast = {};
    for (const m of dmsAll) if (m.fromId === me) myLast[m.chId] = Math.max(myLast[m.chId] || 0, m.time);
    const dms = dmsAll.filter((m) => m.fromId !== me && !m.bot && m.time > (myLast[m.chId] || 0));
    const mentions = by.mentions?.result ? parseSlack(by.mentions.result).filter((m) => m.fromId !== me && !/^(DM|Group DM)/.test(m.chName)) : [];
    const alerts = by.alerts?.result ? parseSlack(by.alerts.result) : [];
    const jira = by.jira?.result ? parseJira(by.jira.result) : [];

    await writeAtomic(OUT, JSON.stringify({
      fetched_at: new Date().toISOString(), fetching: false, errors,
      configured: { slackId: !!me, jira: !!cfg.jiraSite, alerts: cfg.alertChannels },
      dms: keep('dms', dms), mentions: keep('mentions', mentions), alerts: keep('alerts', alerts), jira: keep('jira', jira),
    }, null, 1));
  } catch (e) {
    await writeAtomic(OUT, JSON.stringify({ ...(prev || {}), fetching: false, errors: [String(e?.message || e)] }, null, 1)).catch(() => {});
  } finally {
    await fs.rm(LOCK, { force: true });
  }
}
main();
