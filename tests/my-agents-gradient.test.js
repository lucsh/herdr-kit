import { test } from "node:test";
import assert from "node:assert/strict";
import { palette, glyphLayers, stopsFor } from "../herdr/mods/my-agents/gradient.js";

test("palette loops back through the stops", () => {
  assert.deepEqual(palette(["#000000", "#ffffff"], 4), ["#000000", "#808080", "#ffffff", "#808080"]);
});

test("each glyph shows in exactly one layer per frame", () => {
  for (const { layers } of glyphLayers("abc", 5)) {
    for (let f = 0; f < 5; f++) assert.equal(layers.filter((l) => l[f] !== "").length, 1);
  }
});

test("the colours move right one glyph a frame", () => {
  const g = glyphLayers("ab", 4);
  const colorAt = (i, f) => g[i].layers.findIndex((l) => l[f] !== "");
  assert.equal(colorAt(1, 1), colorAt(0, 0));
});

test("whitespace keeps its width and gets no layers", () => {
  assert.deepEqual(glyphLayers("a b", 3)[1], { ch: " ", layers: [] });
});

test("stops come from the theme's muted and foreground", () => {
  assert.deepEqual(stopsFor({ muted: "#a2a698", foreground: "#e9e9dfff" }), ["#a2a698", "#e9e9df"]);
  assert.deepEqual(stopsFor({ muted: "grey", foreground: "#e9e9df" }), ["#a2a698", "#e9e9df"]);
});
