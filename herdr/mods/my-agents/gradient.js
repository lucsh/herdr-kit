// A gradient that travels along a name without re-rendering: each glyph is stacked once per
// palette colour, and frames() (one native clock for every view) shows only the copy whose
// colour that glyph has in the current frame.

// For a theme whose colours aren't #rrggbb.
const FALLBACK = ["#a2a698", "#e9e9df"];
const HEX = /^#[0-9a-f]{6}$/i;

// The theme's muted grey and foreground white (the luc theme: luc.sh's warm grey and off-white).
export const stopsFor = (t) => {
  const stops = [t.muted, t.foreground].map((c) => String(c ?? "").slice(0, 7));
  return stops.every((c) => HEX.test(c)) ? stops : FALLBACK;
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

// `steps` colours evenly around the loop stops[0] → stops[1] → … → stops[0].
export function palette(stops, steps) {
  const cs = stops.map(rgb);
  return Array.from({ length: steps }, (_, k) => {
    const pos = (k / steps) * cs.length;
    const i = Math.floor(pos), f = pos - i;
    const a = cs[i], b = cs[(i + 1) % cs.length];
    return hex(a.map((v, j) => v + (b[j] - v) * f));
  });
}

// Per glyph, per palette colour, its frames list: glyph i shows colour (i - frame) mod steps,
// so the colours move right one glyph a frame. Whitespace gets no layers.
export function glyphLayers(text, steps) {
  return Array.from(text).map((ch, i) => {
    if (/\s/.test(ch)) return { ch: " ", layers: [] };
    const layers = Array.from({ length: steps }, (_, c) =>
      Array.from({ length: steps }, (_, f) => ((((i - f) % steps) + steps) % steps === c ? ch : "")));
    return { ch, layers };
  });
}
