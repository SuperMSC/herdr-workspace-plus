import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clip, tail, wellFormed } from "../mods/project-spaces/text-safe.js";
import { screenSummary } from "../mods/project-spaces/model.js";
import { subagentRecords } from "../mods/project-spaces/unified-model.js";
import { cleanTitle } from "../mods/sessions-plus/model.js";
import { askEntry } from "../mods/sessions-plus/inbox-model.js";
import { extractRecentLines } from "../mods/sessions-plus/recap-model.js";
import { lineMarks } from "../mods/files-plus/git-model.js";
import { highlightedLine } from "../mods/files-plus/file-find-model.js";
import { describeMatch, fileMatches, replacePattern } from "../mods/files-plus/replace-model.js";

// Herdr hands every UI string to Rust; a lone UTF-16 surrogate fails "Conversion from string".
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const lone = value => LONE.test(value);
const E = "😀"; // two UTF-16 code units
// "a😀😀…" splits a pair on even cuts, "ab😀😀…" on odd cuts: together they cover every limit.
const both = count => ["a" + E.repeat(count), "ab" + E.repeat(count)];

test("every mod ships the same text-safe.js", () => {
  const source = mod => readFileSync(new URL(`../mods/${mod}/text-safe.js`, import.meta.url), "utf8");
  for (const mod of ["agents-plus", "sessions-plus", "files-plus"]) assert.equal(source(mod), source("project-spaces"), mod);
});

test("wellFormed replaces only lone surrogates and stringifies other values", () => {
  assert.equal(wellFormed("plain"), "plain");
  assert.equal(wellFormed("ok " + E), "ok " + E);
  assert.equal(wellFormed("a\uD83D"), "a\uFFFD");
  assert.equal(wellFormed("\uDE00b"), "\uFFFDb");
  assert.equal(wellFormed("\uDE00\uD83D"), "\uFFFD\uFFFD");
  assert.equal(wellFormed("x\uD83D\uD83D\uDE00"), "x\uFFFD" + E);
  assert.equal(wellFormed(null), "");
  assert.equal(wellFormed(undefined), "");
  assert.equal(wellFormed(42), "42");
});

test("clip never splits a pair at the boundary and counts the ellipsis toward the limit", () => {
  assert.equal(clip("ab" + E, 3), "ab");
  assert.equal(clip("ab" + E, 4), "ab" + E);
  assert.equal(clip("ab" + E + "cd", 4, "…"), "ab…");
  assert.equal(clip("abcdef", 4, "…"), "abc…");
  assert.equal(clip("abc", 3, "…"), "abc");
  assert.equal(clip("abc", 0), "");
  assert.equal(clip("abc", -5), "");
  assert.equal(clip("abc", Infinity), "abc");
  assert.equal(clip(undefined, 5), "");
  assert.equal(clip(new Error("boom"), 100), "Error: boom");
  assert.equal(clip("x\uDE00yz", 3), "x\uFFFDy", "lone input surrogates are replaced too");
  for (const text of both(50)) for (let max = 0; max <= text.length + 1; max++) {
    for (const ellipsis of ["", "…"]) {
      const out = clip(text, max, ellipsis);
      assert(!lone(out), `clip(${max}, "${ellipsis}")`);
      assert(out.length <= Math.max(max, ellipsis.length));
      assert(text.startsWith(out.slice(0, out.length - (out.length < text.length ? ellipsis.length : 0))));
    }
  }
});

test("tail keeps the last code units without splitting a pair", () => {
  assert.equal(tail(E + "ab", 3), "ab");
  assert.equal(tail("x" + E + "ab", 4), E + "ab");
  assert.equal(tail("x" + E + "ab", 3, "…"), "…ab");
  assert.equal(tail("abc", 5), "abc");
  assert.equal(tail("abc", 0), "");
  assert.equal(tail("\uD83Dab", 3), "\uFFFDab");
  for (const text of both(50)) for (let max = 0; max <= text.length + 1; max++) {
    const out = tail(text, max), marked = tail(text, max, "…");
    assert(!lone(out) && !lone(marked), `tail(${max})`);
    assert(text.endsWith(out) && out.length <= max);
  }
});

test("project-spaces subagent titles and hover screen summaries never end on half an emoji", () => {
  for (const title of both(400)) {
    const rows = subagentRecords({ state: "live", records: { child: { app: "claude-code", title, state: "working" } } });
    assert.equal(rows.length, 1);
    assert(!lone(rows[0].title));
    assert(rows[0].title.length <= 500);
  }
  // The 12,000-unit tail window and the 110-unit line cut both land inside a pair for one parity.
  const screens = ["", "z"].map(pad => E.repeat(7000) + pad + "\n" + "a" + E.repeat(100) + "\nab" + E.repeat(100));
  assert(screens.some(raw => lone(raw.slice(-12000))), "fixture really straddles the old tail cut");
  for (const raw of screens) {
    const summary = screenSummary(raw);
    assert(!lone(summary.text));
    assert.equal(summary.text.split("\n").length, 3);
    for (const line of summary.text.split("\n")) assert(line.length <= 110);
  }
});

test("sessions-plus titles, inbox questions and recap lines stay well formed", () => {
  for (const text of both(200)) {
    const title = cleanTitle(text);
    assert(!lone(title) && title.length <= 120);
    const ask = askEntry([text, text]);
    assert(!lone(ask.text));
    for (const line of extractRecentLines(text + "\n" + text, { maxLineLength: 61 })) assert(!lone(line));
    for (const line of extractRecentLines(text + "\n" + text, { maxLineLength: 60 })) assert(!lone(line));
  }
});

test("files-plus diff marks, find excerpts and replace previews never cut through a pair", () => {
  const marks = lineMarks("a😀b", "a😃b");
  assert.deepEqual(marks, [[1, 3], [1, 3]]);
  const [[start, end]] = marks;
  for (const piece of ["a😀b".slice(0, start), "a😀b".slice(start, end), "a😀b".slice(end)]) assert(!lone(piece));
  const suffix = lineMarks("x😀", "y😀"), prefix = lineMarks("😀x", "😀y");
  assert.deepEqual(suffix, [[0, 1], [0, 1]]);
  assert.deepEqual(prefix, [[2, 3], [2, 3]]);
  for (const text of both(3000)) {
    const at = text.length - 10, parts = highlightedLine(text, [{ index: 0, start: at, end: at + 2 }], 0, 2000);
    for (const part of parts) assert(!lone(part.text));
    const found = fileMatches(text + "needle" + text, replacePattern({ query: "needle" }));
    const described = describeMatch(found[0], "pin", false);
    assert(!lone(described.prefix) && !lone(described.suffix));
  }
});
