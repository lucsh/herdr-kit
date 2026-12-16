import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELDS, PRESETS, resolveRows, parseCustom, layoutRow, fieldValues, modelLabel } from "../herdr/mods/my-agents/rows.js";

const opts = (o) => ({ preset: "two", timer: true, view: "grouped", pinned: false, custom: null, ...o });

test("field list matches the spec", () => {
  assert.deepEqual(FIELDS, ["name", "title", "tab", "space", "folder", "branch", "program", "model", "effort", "machine", "timer", "status", "since"]);
});

test("two preset adapts line 2 to the view", () => {
  assert.deepEqual(resolveRows(opts({})).rows, [["name", "|", "timer", "status"], ["folder", "branch", "|", "model"]]);
  assert.deepEqual(resolveRows(opts({ view: "priority" })).rows[1], ["space", "branch", "|", "model"]);
  assert.deepEqual(resolveRows(opts({ pinned: true })).rows[1], ["space", "branch", "|", "model"]);
});

test("one preset adds space after name outside grouped", () => {
  assert.deepEqual(resolveRows(opts({ preset: "one", view: "priority" })).rows, [["name", "space", "branch", "|", "timer", "status"]]);
  assert.deepEqual(resolveRows(opts({ preset: "one" })).rows, PRESETS.one);
});

test("presets are not mutated by resolving", () => {
  resolveRows(opts({ view: "priority", timer: false }));
  assert.deepEqual(PRESETS.two, [["name", "|", "timer", "status"], ["folder", "branch", "|", "model"]]);
});

test("timer off removes timer everywhere", () => {
  assert.ok(!resolveRows(opts({ timer: false })).rows.flat().includes("timer"));
  assert.ok(!resolveRows(opts({ preset: "custom", timer: false, custom: { rows: [["name", "timer"]] } })).rows.flat().includes("timer"));
});

test("custom rows used as written", () => {
  assert.deepEqual(resolveRows(opts({ preset: "custom", view: "priority", custom: { rows: [["name", "since"]] } })), { rows: [["name", "since"]], notice: null });
});

test("broken custom file falls back to two with a notice", () => {
  for (const text of ["{", '{"rows":3}', '{"rows":[]}', '{"rows":[["name",4]]}', '{"rows":["name"]}', '{"rows":[[]]}', "[]"]) {
    const custom = parseCustom(text);
    assert.ok(custom.error, text);
    const r = resolveRows(opts({ preset: "custom", custom }));
    assert.deepEqual(r.rows, PRESETS.two);
    assert.match(r.notice, /^agents-sidebar\.json: /);
  }
  assert.equal(parseCustom(null), null);
  assert.equal(resolveRows(opts({ preset: "custom" })).notice, "agents-sidebar.json: missing");
  assert.deepEqual(parseCustom('{"rows":[["name","|","timer"]]}'), { rows: [["name", "|", "timer"]] });
});

test("layoutRow splits, drops unknown and empty, hides space under a header", () => {
  const v = { name: "API fix", space: "kit", branch: "", timer: "12m", status: "" };
  assert.deepEqual(layoutRow(["name", "space", "bogus", "branch", "|", "timer", "status"], v, { spaceHeader: true }),
    { left: [{ field: "name", text: "API fix" }], right: [{ field: "timer", text: "12m" }, { field: "status", text: "" }] });
  assert.deepEqual(layoutRow(["name", "space"], v, { spaceHeader: false }).left.map((x) => x.field), ["name", "space"]);
  assert.deepEqual(layoutRow(["name"], v, { spaceHeader: false }).right, []);
});

test("fieldValues", () => {
  const ctx = { name: "API fix", title: "auto", tabName: "3", cwd: "/a/b/pv1", branch: "main", timer: "12m", since: "3h", model: { model: "Opus 5.5", effort: "high" } };
  const v = fieldValues({ address: "vps/t7", space_name: "kit", program: { name: "Claude Code" } }, ctx);
  assert.equal(v.folder, "pv1");
  assert.equal(v.tab, "");
  assert.equal(v.machine, "vps");
  assert.equal(v.space, "kit");
  assert.equal(v.model, "Opus 5.5");
  assert.equal(v.effort, "high");
  assert.equal(v.program, "Claude Code");
  assert.equal(fieldValues({ address: "t7", space_name: "kit", program: {} }, { ...ctx, tabName: "Review", cwd: "/a/b/" }).tab, "Review");
  assert.equal(fieldValues({ address: "t7", space_name: "kit", program: {} }, { ...ctx, cwd: "/a/b/" }).folder, "b");
  assert.equal(fieldValues({ address: "t7", space_name: "kit", program: {} }, { ...ctx, cwd: null }).folder, "");
  assert.equal(fieldValues({ address: "t7", space_name: "kit", program: {} }, ctx).machine, "");
});

test("modelLabel uses the file only for claude-code", () => {
  const file = { model: { display_name: "Opus 5.5" }, effort: { level: "high" } };
  assert.deepEqual(modelLabel(file, { app: "claude-code", program: { name: "Claude Code" } }), { model: "Opus 5.5", effort: "high", total: 0 });
  assert.deepEqual(modelLabel({ ...file, cost: { total_api_duration_ms: 3185049 } }, { app: "claude-code", program: { name: "Claude Code" } }).total, 3185049);
  assert.deepEqual(modelLabel(file, { app: "codex", program: { name: "Codex" } }), { model: "Codex", effort: "", total: 0 });
  assert.deepEqual(modelLabel(null, { app: "claude-code", program: { name: "Claude Code" } }), { model: "Claude Code", effort: "", total: 0 });
});

test("status always goes to the right group, never into left text", () => {
  const v = { name: "API fix", folder: "kit", branch: "main", timer: "12m", status: "" };
  const noBar = layoutRow(["name", "timer", "status"], v, { spaceHeader: false });
  assert.deepEqual(noBar.left.map((x) => x.field), ["name", "timer"]);
  assert.deepEqual(noBar.right.map((x) => x.field), ["status"]);
  const middle = layoutRow(["folder", "status", "branch", "|", "timer"], v, { spaceHeader: false });
  assert.deepEqual(middle.left.map((x) => x.field), ["folder", "branch"]);
  assert.deepEqual(middle.right.map((x) => x.field), ["timer", "status"]);
});

test("custom file with only unknown fields falls back with a notice", () => {
  for (const text of ['{"rows":[["Name","Status"]]}', '{"rows":[["|"]]}']) {
    const custom = parseCustom(text);
    assert.ok(custom.error, text);
    const r = resolveRows(opts({ preset: "custom", custom }));
    assert.deepEqual(r.rows, PRESETS.two);
    assert.match(r.notice, /^agents-sidebar\.json: /);
  }
});

test("custom file with some unknown fields is used, and names them in the notice", () => {
  const custom = parseCustom('{"rows":[["name","Branch","|","timer"]]}');
  const r = resolveRows(opts({ preset: "custom", custom }));
  assert.deepEqual(r.rows, [["name", "Branch", "|", "timer"]]);
  assert.equal(r.notice, 'agents-sidebar.json: unknown field "Branch"');
});
