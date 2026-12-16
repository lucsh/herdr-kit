import { test } from "node:test";
import assert from "node:assert/strict";
import { clean, title, autoNames, displayName } from "../herdr/mods/my-agents/names.js";

const claude = { name: "Claude Code", key: "claude", agent: true };
const agent = (address, tab, title, space = "kit") => ({ address, tab, title, space_name: space, program: claude });
const lead = (terminal, title) => ({ terminal, title, program: claude });

test("clean drops status marks, keeps brackets", () => {
  assert.equal(clean("⠋ - Thinking"), "Thinking");
  assert.equal(clean("✦  Working"), "Working");
  assert.equal(clean("[web] login"), "[web] login");
  assert.equal(clean("[ ! ] Fix it"), "Fix it");
});

test("title: an unnamed tab takes the agent's telling title", () => {
  assert.equal(title({ name: "3", named: false }, lead("t1", "✳ Fix login bug")), "Fix login bug");
  assert.equal(title({ name: "Review", named: true }, lead("t1", "✳ Fix login bug")), "Review");
  assert.equal(title({ name: "3", named: false }, lead("t1", "Claude Code")), "3");
  assert.equal(title({ name: "3", named: false }, lead("t1", "~/Repos/kit")), "3");
});

test("autoNames: telling title, named tab, numbered tab falls back to the program", () => {
  const list = [agent("t1", "a", "✳ Fix login bug"), agent("t2", "b", "Claude Code"), agent("t3", "c", "x", "other")];
  const tabs = new Map([["a", { name: "1", named: false }], ["b", { name: "2", named: false }], ["c", { name: "Review", named: true }]]);
  const leads = new Map([["a", lead("t1", "✳ Fix login bug")], ["b", lead("t2", "Claude Code")], ["c", lead("t3", "x")]]);
  const names = autoNames(list, tabs, leads, new Map([["a", 1], ["b", 1], ["c", 1]]));
  assert.equal(names.get("t1"), "Fix login bug");
  assert.equal(names.get("t2"), "Claude Code");
  assert.equal(names.get("t3"), "Review");
});

test("autoNames: two numbered tabs in one space keep their numbers apart", () => {
  const list = [agent("t1", "a", "Claude Code"), agent("t2", "b", "Claude Code")];
  const tabs = new Map([["a", { name: "3", named: false }], ["b", { name: "4", named: false }]]);
  const leads = new Map([["a", lead("t1", "Claude Code")], ["b", lead("t2", "Claude Code")]]);
  const names = autoNames(list, tabs, leads, new Map([["a", 1], ["b", 1]]));
  assert.notEqual(names.get("t1"), names.get("t2"));
});

test("autoNames: two agents in one tab use their own titles", () => {
  const list = [agent("t1", "a", "✳ API"), agent("t2", "a", "✳ Docs")];
  const tabs = new Map([["a", { name: "Work", named: true }]]);
  const names = autoNames(list, tabs, new Map([["a", lead("t1", "✳ API")]]), new Map([["a", 2]]));
  assert.equal(names.get("t1"), "API");
  assert.equal(names.get("t2"), "Docs");
});

test("autoNames: an agent whose tab is unknown uses its title, else its program", () => {
  const names = autoNames([agent("t1", "zz", "✳ Lone"), { ...agent("t2", "zz", ""), program: { name: "Codex" } }], new Map(), new Map(), new Map());
  assert.equal(names.get("t1"), "✳ Lone");
  assert.equal(names.get("t2"), "Codex");
});

test("displayName: a pane name wins, empty falls back", () => {
  assert.equal(displayName("auto", "API fix"), "API fix");
  assert.equal(displayName("auto", ""), "auto");
  assert.equal(displayName("auto", null), "auto");
  assert.equal(displayName("auto", "   "), "auto");
});
