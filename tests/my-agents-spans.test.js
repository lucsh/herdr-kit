import { test } from "node:test";
import assert from "node:assert/strict";
import { spanKey, track, timerText, duration, prune } from "../herdr/mods/my-agents/spans.js";

const MIN = 60_000, DAY = 86_400_000;

test("working opens a span", () => assert.deepEqual(track(undefined, "working", 1000), { start: 1000, end: null }));

test("working inside an open span changes nothing", () => {
  const s = { start: 1000, end: null };
  assert.equal(track(s, "working", 5000), s);
});

test("blocked inside a span keeps it open", () => {
  const s = { start: 1000, end: null };
  assert.equal(track(s, "blocked", 5000), s);
});

test("blocked with no open span starts nothing", () => assert.deepEqual(track(undefined, "blocked", 1000), { start: null, end: null }));

test("blocked after a closed span keeps the closed span", () => {
  const s = { start: 1000, end: 2000 };
  assert.equal(track(s, "blocked", 3000), s);
});

test("done and idle close an open span", () => {
  for (const st of ["done", "idle"]) assert.deepEqual(track({ start: 1000, end: null }, st, 61000), { start: 1000, end: 61000 });
});

test("done and idle with no open span change nothing", () => {
  const closed = { start: 1000, end: 2000 };
  assert.equal(track(closed, "idle", 9000), closed);
  assert.deepEqual(track(undefined, "done", 9000), { start: null, end: null });
});

test("working after a closed span opens a new one", () => assert.deepEqual(track({ start: 1000, end: 2000 }, "working", 9000), { start: 9000, end: null }));

test("approval mid-work then working is one stretch", () => {
  let s = track(undefined, "working", 0);
  s = track(s, "blocked", MIN);
  s = track(s, "working", 2 * MIN);
  s = track(s, "done", 30 * MIN);
  assert.equal(timerText(s, 31 * MIN), "took 30m");
});

test("timerText: open, none, never worked", () => {
  assert.equal(timerText({ start: 0, end: null }, 12 * MIN), "12m");
  assert.equal(timerText(undefined, 1), "");
  assert.equal(timerText({ start: null, end: null }, 1), "");
});

test("duration keeps the current format", () => {
  assert.equal(duration(30_000), "<1m");
  assert.equal(duration(12 * MIN), "12m");
  assert.equal(duration(3 * 60 * MIN), "3h");
  assert.equal(duration(2 * DAY), "2d");
});

test("a reused address with a new pane gets its own key", () => {
  assert.notEqual(spanKey({ address: "t65", pane: "p1" }), spanKey({ address: "t65", pane: "p2" }));
  assert.equal(spanKey({ address: "vps/t7", pane: "p9" }), "vps/t7|p9");
});

test("prune keeps listed and recent, drops gone and old", () => {
  const now = 100 * DAY;
  const spans = {
    "t1|p1": { start: 1, end: 2, seen: now - 40 * DAY },
    "t2|p2": { start: 1, end: 2, seen: now - 31 * DAY },
    "t3|p3": { start: 1, end: 2, seen: now - DAY },
  };
  assert.deepEqual(Object.keys(prune(spans, new Set(["t1|p1"]), now)).sort(), ["t1|p1", "t3|p3"]);
});
