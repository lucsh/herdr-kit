// What each agent row shows: the fields, the One line / Two lines presets, custom rows from
// agents-sidebar.json, and splitting a row at "|" into left and right-aligned groups.
// No Herdr imports, so `node --test` runs it.

export const FIELDS = ["name", "title", "tab", "space", "folder", "branch", "program", "model", "effort", "machine", "timer", "status", "since"];

export const PRESETS = {
  one: [["name", "branch", "|", "timer", "status"]],
  two: [["name", "|", "timer", "status"], ["folder", "branch", "|", "model"]],
};

/** The rows to draw and an optional notice about the custom file. Presets name the space where no
 *  space header does (Priority view, the Pinned group); custom rows are used as written. */
export function resolveRows({ preset, timer, view, pinned, custom }) {
  let rows, notice = null;
  if (preset === "custom" && custom?.rows) rows = custom.rows;
  else {
    if (preset === "custom") notice = `agents-sidebar.json: ${custom?.error ?? "missing"}`;
    const base = PRESETS[preset === "one" ? "one" : "two"];
    const noHeader = view !== "grouped" || pinned;
    rows = base.map((row, i) => {
      if (!noHeader) return row;
      if (preset === "one") return row.flatMap((f) => (f === "name" ? ["name", "space"] : [f]));
      return i === 1 ? row.map((f) => (f === "folder" ? "space" : f)) : row;
    });
  }
  if (!timer) rows = rows.map((row) => row.filter((f) => f !== "timer"));
  return { rows, notice };
}

/** {rows} from the custom file's text, {error} when it isn't usable, null when there's no file. */
export function parseCustom(text) {
  if (text == null) return null;
  let json;
  try { json = JSON.parse(text); } catch (e) { return { error: `invalid JSON (${e.message})` }; }
  const rows = json?.rows;
  if (!Array.isArray(rows) || !rows.length) return { error: '"rows" must be a non-empty list of rows' };
  if (!rows.every((r) => Array.isArray(r) && r.length && r.every((f) => typeof f === "string"))) return { error: "each row must be a non-empty list of field names" };
  return { rows };
}

/** One row split at the first "|": unknown fields, empty values and (under a space header) the
 *  space are dropped; status always stays, since the mod draws it. */
export function layoutRow(spec, values, { spaceHeader }) {
  const cut = spec.indexOf("|");
  const pick = (fields) => fields
    .filter((f) => FIELDS.includes(f) && !(spaceHeader && f === "space") && (f === "status" || values[f]))
    .map((f) => ({ field: f, text: f === "status" ? "" : values[f] }));
  return cut < 0 ? { left: pick(spec), right: [] } : { left: pick(spec.slice(0, cut)), right: pick(spec.slice(cut + 1)) };
}

/** Every field's text for one agent. */
export function fieldValues(agent, ctx) {
  const parts = (ctx.cwd ?? "").split("/").filter(Boolean);
  return {
    name: ctx.name ?? "",
    title: ctx.title ?? "",
    tab: /^\d+$/.test(ctx.tabName ?? "") ? "" : ctx.tabName ?? "",
    space: agent.space_name ?? "",
    folder: parts.at(-1) ?? "",
    branch: ctx.branch ?? "",
    program: agent.program?.name ?? "",
    model: ctx.model?.model ?? "",
    effort: ctx.model?.effort ?? "",
    machine: agent.address.includes("/") ? agent.address.split("/")[0] : "",
    timer: ctx.timer ?? "",
    status: "",
    since: ctx.since ?? "",
  };
}

/** Model and effort from a Claude session's status line file; anything else shows its program. */
export function modelLabel(file, agent) {
  if (agent.app === "claude-code" && file?.model?.display_name) return { model: file.model.display_name, effort: file.effort?.level ?? "" };
  return { model: agent.program?.name ?? "", effort: "" };
}
