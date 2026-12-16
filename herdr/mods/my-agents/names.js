// How agents are named in the agents list: the automatic name (the agent's own title or its tab,
// never an automatic tab number unless two rows would otherwise read the same) and the person's pane
// name over it. No Herdr imports, so `node --test` runs it.

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

/** The tab's lead pane: its first agent, else its first focused terminal, else its first terminal. */
export function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

/** A tab's label: the lead's own title when the tab has no name of its own and the title says something. */
export function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

/** Each agent's automatic name. A tab with several agents names each by its own title; an
 *  automatic tab number gives way to the program name unless two agents in a space would then
 *  read the same. `tabCounts` is agents per tab. */
export function autoNames(list, tabs, leads, tabCounts) {
  const labels = new Map(list.map((a) => {
    const tab = tabs.get(a.tab);
    const many = tabCounts.get(a.tab) > 1;
    return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
  }));
  const digits = (s) => /^\d+$/.test(s);
  const detail = new Map(list.map((a) => [a.address, digits(labels.get(a.address)) ? null : labels.get(a.address)]));
  const seen = {};
  for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
  for (const a of list) if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, labels.get(a.address));
  return new Map(list.map((a) => {
    const label = labels.get(a.address);
    return [a.address, detail.get(a.address) ?? (digits(label) ? a.program?.name || label : label)];
  }));
}

/** The pane's name when the person gave one, else the automatic name. */
export const displayName = (autoName, paneName) => (paneName?.trim() ? paneName.trim() : autoName);
