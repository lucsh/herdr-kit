// Slack and Jira at a glance: DMs waiting on you, mentions, alert channels and your open Jira tickets.
// ~/.local/share/herdr-inbox/fetch.mjs reads them through Claude Code's claude.ai connectors and writes
// ~/.cache/herdr-inbox/inbox.json; this panel shows that file and asks for a refresh every 5 minutes
// (the helper skips the run when another copy fetched recently). Draft reply asks draft.mjs for a reply
// in your voice (drafts.json); Put in Slack saves the edited text as a Slack draft in that conversation
// through send.mjs (its safety hook lets only that exact draft through) and opens the conversation, so
// you press Enter in Slack and the message carries no "Sent using Claude". Hide takes a Slack message out
// of the list (hidden.json, kept a week); Show hidden brings the hidden ones back to unhide.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { exec, readTextFile, writeTextFile, watchFolder, theme, home, checking, notify, layoutOptions } from "herdr";

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Hosts a row may open; anything else in fetched data is ignored. */
const SAFE_HOST = /^([a-z0-9-]+\.)*slack\.com$|^[a-z0-9-]+\.atlassian\.net$/;

/** "09:30", local time. */
const hm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
/** "5m", "3h", "Mon", for a past time in ms. */
const ago = (ms) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 60 ? `${m}m` : m < 24 * 60 ? `${Math.floor(m / 60)}h` : WEEKDAY[new Date(ms).getDay()];
};
/** The URL when it is https on an allowed host, else null. */
const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" && SAFE_HOST.test(x.hostname) ? x.href : null; } catch { return null; } };

export default class Inbox extends View {
  /** Loads the last snapshot, watches for new ones and asks for a refresh every minute (the helper rate-limits). */
  init(_props, cx) {
    this.dir = `${home()}/.cache/herdr-inbox`;
    const bin = `${home()}/.local/share/herdr-inbox`;
    this.helper = `${bin}/fetch.mjs`; this.drafter = `${bin}/draft.mjs`; this.sender = `${bin}/send.mjs`;
    this.data = null; this.raw = null; this.tab = "slack"; this.running = false; this.failed = null;
    this.drafts = {}; this.draftsRaw = null; this.areas = {}; this.shownText = {}; this.busy = {};
    this.hidden = {}; this.hiddenRaw = null; this.showHidden = false;
    if (checking()) return;
    // Switched off in Settings (feature_inbox): no background fetches; Refresh still works.
    const on = () => layoutOptions()?.feature_inbox !== false;
    if (on()) this.fetch(cx, 270);
    cx.timer.every(60000, cx => { if (on()) this.fetch(cx, 270); cx.notify(); });
    cx.spawn(async cx => {
      await exec("mkdir", ["-p", this.dir]).catch(() => null);
      for (;;) {
        await this.load(cx);
        const changed = await watchFolder(this.dir).catch(() => []);
        if (!changed.length) await cx.sleep(5000);
      }
    });
  }

  /** Rereads inbox.json, drafts.json and hidden.json; redraws only when one changed. */
  async load(cx) {
    const raw = await readTextFile(`${this.dir}/inbox.json`).catch(() => null);
    if (raw && raw !== this.raw) { try { this.data = JSON.parse(raw); this.raw = raw; cx.notify(); } catch {} }
    const draftsRaw = await readTextFile(`${this.dir}/drafts.json`).catch(() => null);
    if (draftsRaw && draftsRaw !== this.draftsRaw) {
      try { this.drafts = JSON.parse(draftsRaw); this.draftsRaw = draftsRaw; this.syncAreas(); cx.notify(); } catch {}
    }
    const hiddenRaw = await readTextFile(`${this.dir}/hidden.json`).catch(() => null);
    if (hiddenRaw && hiddenRaw !== this.hiddenRaw) { try { this.hidden = JSON.parse(hiddenRaw); this.hiddenRaw = hiddenRaw; cx.notify(); } catch {} }
  }

  /** Hides a Slack message from the list, or unhides it; hidden.json drops entries older than a week. */
  setHidden(cx, ts, on) {
    if (on) this.hidden = { ...this.hidden, [ts]: Date.now() };
    else { const { [ts]: _, ...rest } = this.hidden; this.hidden = rest; }
    const file = `${this.dir}/hidden.json`;
    cx.spawn(async cx => {
      // Another Herdr window may write the file between read and write: retry on a stale snapshot.
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await readTextFile(file).catch(() => null);
        let all = {}; try { all = raw ? JSON.parse(raw) : {}; } catch {}
        for (const [k, at] of Object.entries(all)) if (Date.now() - at > 7 * 86400e3) delete all[k];
        if (on) all[ts] = Date.now(); else delete all[ts];
        const text = JSON.stringify(all);
        try { await writeTextFile(file, text, raw); this.hidden = all; this.hiddenRaw = text; cx.notify(); return; } catch {}
      }
    });
  }

  /** One editable box per draft; a new draft text replaces the box's text unless it was edited. */
  syncAreas() {
    for (const [ts, d] of Object.entries(this.drafts)) {
      if (!d.text || d.sent) continue;
      const area = this.areas[ts];
      if (!area) {
        const a = TextareaState.new({ value: d.text });
        a.set_auto_grow(2, 10);
        this.areas[ts] = a;
      } else if (this.shownText[ts] !== d.text && area.value() === (this.shownText[ts] ?? "")) area.set_value(d.text);
      this.shownText[ts] = d.text;
    }
  }

  /** Asks draft.mjs for a reply to one message (again, when redrafting). */
  draft(cx, m, kind) {
    if (this.busy[m.ts]) return;
    this.busy[m.ts] = "drafting";
    if (this.areas[m.ts]) this.areas[m.ts].set_value("");
    this.shownText[m.ts] = "";
    const where = kind === "dm" ? (m.chName.startsWith("Group") ? m.participants : "DM") : m.chName;
    cx.spawn(async cx => {
      const args = [this.drafter, "--ts", m.ts, "--channel", m.chId, "--kind", kind, "--from", m.fromName, "--where", where, ...(m.threadTs ? ["--thread", m.threadTs] : [])];
      await exec("node", args, { timeout: 240000 }).catch(() => null);
      delete this.busy[m.ts];
      await this.load(cx);
      cx.notify();
    });
  }

  /** Drops a draft. */
  discard(cx, ts) {
    cx.spawn(async cx => {
      await exec("node", [this.drafter, "--discard", ts], { timeout: 30000 }).catch(() => null);
      delete this.areas[ts]; delete this.shownText[ts];
      await this.load(cx);
      cx.notify();
    });
  }

  /** Saves the box's current text as a Slack draft through send.mjs, then opens the conversation. */
  send(cx, m) {
    const ts = m.ts, text = this.areas[ts]?.value() ?? "";
    if (!text.trim() || this.busy[ts]) return;
    this.busy[ts] = "sending";
    cx.spawn(async cx => {
      const r = await exec("node", [this.sender, "--ts", ts, "--text", text], { timeout: 300000 }).catch(e => ({ code: -1, stdout: JSON.stringify({ ok: false, error: String(e) }) }));
      delete this.busy[ts];
      let res = null; try { res = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
      await this.load(cx);
      if (res?.ok) {
        notify({ title: "Reply is in Slack", body: "Press Enter in the conversation to send it.", level: "success", timeout: 5000 });
        this.openSlack(this.drafts[ts], m);
      }
      cx.notify();
    });
  }

  /** Opens the conversation in the Slack app (the thread's message for a thread reply), else in the browser. */
  openSlack(d, m) {
    const u = safeUrl(d?.threadTs || !d?.link ? m.permalink : d.link);
    if (!u) return;
    exec("open", ["-a", "Slack", u]).then(r => { if (r.code !== 0) exec("open", [u]); }, () => exec("open", [u]));
  }

  /** Runs the helper; maxAge in seconds skips it when the cache is fresher, 0 forces a run. */
  fetch(cx, maxAge) {
    if (this.running) return;
    this.running = true;
    cx.spawn(async cx => {
      const r = await exec("node", [this.helper, ...(maxAge ? ["--max-age", String(maxAge)] : [])], { timeout: 180000 }).catch(e => ({ code: -1, stderr: String(e) }));
      this.running = false;
      this.failed = r.code === 0 ? null : (r.stderr || "fetch failed").trim().split("\n").pop();
      await this.load(cx);
      cx.notify();
    });
  }

  /** Opens a fetched link in the browser when it passes safeUrl. */
  open(url) {
    const u = safeUrl(url);
    if (u) exec("open", [u]);
  }

  /** Header control: Slack and Jira with their counts, the open one highlighted. */
  tabs(t, slackCount, jiraCount) {
    const seg = (key, label, n) => h_flex().id(`tab-${key}`).px(7).h(20).gap(5).items_center().rounded(5).cursor_pointer().text_size(12)
      .when(this.tab === key, el => el.bg(t.hover).text_color(t.foreground)).when(this.tab !== key, el => el.text_color(t.dim))
      .hover(s => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.tab = key; cx.notify(); })
      .child(label).when(n > 0, el => el.child(div().text_size(11).text_color(t.muted).child(String(n))));
    return h_flex().p(2).gap(1).items_center().rounded(7).border_1().border_color(t.border)
      .child(seg("slack", "Slack", slackCount)).child(seg("jira", "Jira", jiraCount));
  }

  /** A small section label with its count. */
  section(t, id, label, n) {
    return h_flex().id(`sec-${id}`).flex_none().px(8).pt(8).pb(2).gap(6).items_center().text_size(11).text_color(t.dim)
      .child(div().font_semibold().child(label)).child(div().child(String(n)));
  }

  /** A small text button for the draft controls. */
  chip(t, id, label, onClick, { primary = false, color = null } = {}) {
    return div().id(id).flex_none().px(7).h(22).flex().items_center().rounded(6).cursor_pointer().text_size(11.5)
      .bg(primary ? t.accent : t.hover).text_color(primary ? t.accent_foreground : color ?? t.foreground)
      .hover(s => s.opacity(0.85))
      .on_click((e, cx) => { cx.stop_propagation(); onClick(cx); cx.notify(); }).child(label);
  }

  /** One Slack message: who, where and when, then the first line of the text; DMs and mentions get a reply draft. */
  message(t, m, kind) {
    const where = kind === "dm" ? (m.chName.startsWith("Group") ? m.participants : "") : m.chName;
    const text = m.text.replace(/\s+/g, " ");
    const d = this.drafts[m.ts], busy = this.busy[m.ts] || (d?.drafting ? "drafting" : d?.sending ? "sending" : null);
    const replyable = kind !== "alert", area = this.areas[m.ts], inSlack = Boolean(d?.sent), hasDraft = Boolean(d?.text && area && !busy && !inSlack);
    const hidden = Boolean(this.hidden[m.ts]);
    const hide = div().id(`hide-${m.ts}`).flex_none().px(5).h(22).flex().items_center().rounded(6).cursor_pointer().text_size(11).text_color(t.dim)
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); this.setHidden(cx, m.ts, !hidden); cx.notify(); })
      .child(hidden ? "Unhide" : "Hide");
    return v_flex().id(`sl-${kind}-${m.ts}`).flex_none().px(8).py(5).gap(1).rounded(7).when(hasDraft, el => el.bg(t.hover)).when(hidden, el => el.opacity(0.5))
      .child(v_flex().id(`sl-open-${m.ts}`).gap(1).cursor_pointer().rounded(5).tooltip(text.slice(0, 400))
        .on_click(() => this.open(m.permalink))
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().flex_none().text_size(12.5).font_semibold().text_color(kind === "alert" ? t.blocked : t.foreground).child(m.fromName))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(where))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(m.time)))
          .when(replyable && !d && !busy && !hidden, el => el.child(this.chip(t, `draft-${m.ts}`, "Draft reply", cx => this.draft(cx, m, kind))))
          .child(hide))
        .child(div().truncate().text_size(12).text_color(t.muted).child(text || "(no text)")))
      .when(Boolean(busy), el => el.child(h_flex().gap(6).items_center().pt(3).text_size(11.5).text_color(t.dim)
        .child(div().w(10).text_color(t.accent).frames(SPIN, 80)).child(busy === "sending" ? "putting it in Slack…" : "drafting a reply…")))
      .when(inSlack && !busy, el => el.child(h_flex().gap(5).items_center().pt(4)
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child("In your Slack drafts: send it from Slack"))
        .child(this.chip(t, `open-slack-${m.ts}`, "Open in Slack", () => this.openSlack(d, m), { primary: true }))
        .child(this.chip(t, `done-${m.ts}`, "Done", cx => { this.discard(cx, m.ts); this.setHidden(cx, m.ts, true); }))))
      .when(hasDraft, el => el.child(v_flex().pt(4).gap(5)
        .child(div().rounded(6).border_1().border_color(t.border).bg(t.background).px(8).py(5)
          .child(Textarea.new(area).w_full().text_size(12.5).text_color(t.foreground)))
        .child(h_flex().gap(5).items_center()
          .child(this.chip(t, `send-${m.ts}`, d.threadTs ? "Put in Slack (thread)" : "Put in Slack", cx => this.send(cx, m), { primary: true }))
          .child(div().flex_1())
          .child(this.chip(t, `redraft-${m.ts}`, "Redraft", cx => this.draft(cx, m, kind)))
          .child(this.chip(t, `discard-${m.ts}`, "Discard", cx => this.discard(cx, m.ts))))))
      .when(Boolean(d?.error) && !busy, el => el.child(h_flex().pt(3).gap(6).items_start()
        .child(div().flex_1().whitespace_normal().text_size(11).text_color(t.blocked).child(d.error))
        .when(!d.text, el => el.child(this.chip(t, `retry-${m.ts}`, "Retry", cx => this.draft(cx, m, kind))))));
  }

  /** One Jira issue: key and status, then the summary. */
  issue(t, i) {
    const color = i.category === "indeterminate" ? t.working : i.category === "done" ? t.done : t.dim;
    return v_flex().id(`jira-${i.key}`).flex_none().px(8).py(5).gap(2).rounded(7).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click(() => this.open(i.url))
      .child(h_flex().gap(6).items_center().min_w(0)
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(i.key))
        .child(div().size(6).flex_none().rounded(3).bg(color))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(i.status))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(i.updated ? ago(Date.parse(i.updated)) : "")))
      .child(div().whitespace_normal().text_size(12.5).text_color(t.foreground).child(i.summary));
  }

  /** Header with tabs and Refresh, then the open tab's list. */
  render(cx) {
    const t = theme(), d = this.data;
    const allDms = d?.dms ?? [], allMentions = d?.mentions ?? [], allAlerts = d?.alerts ?? [], jira = d?.jira ?? [];
    const visible = (ms) => ms.filter(m => !this.hidden[m.ts]);
    const dms = visible(allDms), mentions = visible(allMentions), alerts = visible(allAlerts);
    const hiddenCount = allDms.length + allMentions.length + allAlerts.length - dms.length - mentions.length - alerts.length;
    const listed = (all, vis) => (this.showHidden ? all : vis);
    const busy = this.running || Boolean(d?.fetching);
    const updated = d?.fetched_at ? hm(new Date(d.fetched_at)) : null;
    const errors = [...(d?.errors ?? []), ...(this.failed ? [this.failed] : [])];
    const empty = (text) => div().p(8).text_size(12).text_color(t.dim).whitespace_normal().child(text);

    const list = [];
    if (!d) list.push(empty(busy ? "Fetching Slack and Jira…" : "Nothing yet"));
    else if (this.tab === "slack") {
      list.push(this.section(t, "dms", "Waiting on you", dms.length));
      list.push(...(listed(allDms, dms).length ? listed(allDms, dms).map(m => this.message(t, m, "dm")) : [empty("No DMs waiting on you")]));
      list.push(this.section(t, "mentions", "Mentions", mentions.length));
      list.push(...(listed(allMentions, mentions).length ? listed(allMentions, mentions).map(m => this.message(t, m, "mention")) : [empty("No mentions in the last two working days")]));
      if (d.configured?.alerts?.length) {
        list.push(this.section(t, "alerts", `Alerts · ${d.configured.alerts.map(c => `#${c}`).join(" ")}`, alerts.length));
        list.push(...(listed(allAlerts, alerts).length ? listed(allAlerts, alerts).map(m => this.message(t, m, "alert")) : [empty("Quiet since yesterday")]));
      }
      if (hiddenCount > 0) list.push(h_flex().id("inbox-hidden").flex_none().px(8).pt(8).pb(4).gap(6).items_center().text_size(11).text_color(t.dim)
        .child(div().child(`${hiddenCount} hidden`))
        .child(div().id("inbox-show-hidden").cursor_pointer().text_color(t.accent).hover(s => s.opacity(0.85))
          .on_click((_e, cx) => { this.showHidden = !this.showHidden; cx.notify(); })
          .child(this.showHidden ? "Hide them" : "Show hidden")));
    } else {
      list.push(...(jira.length ? jira.map(i => this.issue(t, i))
        : [empty(d.configured?.jira === false ? "No Jira site found. Set jiraSite in ~/.local/share/herdr-inbox/config.json." : "No open tickets assigned to you")]));
    }

    return v_flex().id("inbox").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Inbox"))
        .child(this.tabs(t, dms.length + mentions.length, jira.length))
        .child(div().flex_1())
        .when(Boolean(updated) || busy, el => el.child(div().text_size(11).text_color(t.dim).child(busy ? "fetching…" : `updated ${updated}`)))
        .child(h_flex().id("inbox-refresh").h(24).px(8).gap(5).items_center().rounded(6).cursor_pointer().text_size(12)
          .bg(t.hover).text_color(t.foreground).hover(s => s.bg(t.selected))
          .on_click((_e, cx) => { this.fetch(cx, 0); cx.notify(); })
          .child(busy ? div().w(10).text_color(t.accent).frames(SPIN, 80) : svg("mods/pr-flow/refresh.svg").size(12))))
      .child(v_flex().id("inbox-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(1).children(list))
      .when(errors.length > 0, el => el.child(div().id("inbox-errors").flex_none().px(14).py(6).border_t(1).border_color(t.border)
        .whitespace_normal().text_size(11).text_color(t.blocked).tooltip(errors.join("\n").slice(0, 600)).child(errors[0].slice(0, 140))));
  }
}
