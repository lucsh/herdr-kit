import { test } from "node:test";
import assert from "node:assert/strict";
import { toastArgs, toastScript } from "../herdr/mods/gh-banners/wintoast.js";

/** Decodes the strings the script carries, in order (title, body, url). */
const carried = (script) => [...script.matchAll(/\(D '([A-Za-z0-9+/=]*)'\)/g)].map((m) => Buffer.from(m[1], "base64").toString("utf8"));

test("toastScript: carries text intact, whatever it contains", () => {
  const b = { title: `Review "it" — now`, body: "a & b <c> 'd' ✓ 🚀", url: "https://github.com/o/r/pull/1?x=1&y=2" };
  assert.deepEqual(carried(toastScript(b)), [b.title, b.body, b.url]);
});

test("toastScript: missing fields become empty", () => {
  assert.deepEqual(carried(toastScript({ title: "T" })), ["T", "", ""]);
});

test("toastArgs: -EncodedCommand is the script in UTF-16LE base64", () => {
  const b = { title: "T", body: "B", url: "https://x" };
  const args = toastArgs(b);
  assert.equal(args.at(-2), "-EncodedCommand");
  assert.equal(Buffer.from(args.at(-1), "base64").toString("utf16le"), toastScript(b));
});
