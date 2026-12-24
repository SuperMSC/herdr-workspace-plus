import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cacheNote, modelName } from "../mods/project-spaces/cache-note.js";
import { contextLabel, updateLive } from "../mods/sessions-plus/live-model.js";

const HOUR = 3600000, MINUTE = 60000;

test("model names read as people say them", () => {
  for (const [id, name] of [["claude-opus-5-6", "Opus 5.6"], ["claude-opus-5-6[1m]", "Opus 5.6"], ["claude-haiku-4-5-20251001", "Haiku 4.5"], ["claude-sonnet-5", "Sonnet 5"],
    ["claude-sonnet-4-20250514", "Sonnet 4"], ["claude-3-5-sonnet-20241022", "3-5-sonnet-20241022"], ["gpt-5.6-codex", "gpt-5.6-codex"], [null, ""]]) assert.equal(modelName(id), name);
});

test("a large cache is announced shortly before it ends, counted from the last reply", () => {
  const entry = { used: 120000, asOf: 0, cacheMs: HOUR };
  assert.deepEqual(cacheNote(entry, 10 * MINUTE), { label: "cache 50m left", tooltip: "prompt cache 50m left", warn: false });
  assert.equal(cacheNote(entry, 51 * MINUTE).warn, true); assert.equal(cacheNote({ ...entry, used: 20000 }, 51 * MINUTE).warn, false);
  assert.deepEqual(cacheNote(entry, HOUR), { label: "", tooltip: "prompt cache expired", warn: false });
  assert.equal(cacheNote({ ...entry, cacheMs: 5 * MINUTE }, 2 * MINUTE).warn, false); assert.equal(cacheNote({ ...entry, cacheMs: 5 * MINUTE }, 3.5 * MINUTE).label, "cache 2m left");
  for (const unknown of [null, { used: 1, asOf: 0 }, { used: 1, asOf: 0, cacheMs: null }, { used: 1, asOf: null, cacheMs: NaN }]) assert.equal(cacheNote(unknown, 1), null);
});

test("the lifetime reaches the shared reading and the session list's tooltip", () => {
  const now = 100 * MINUTE, context = { used: 120000, window: 1000000, model: "claude-opus-5-6", asOf: now - 55 * MINUTE, cacheMs: HOUR };
  const next = updateLive({}, { "t1@1": { provider: "claude", id: "x", store: "/s", pid: 1, title: "", context } }, now);
  assert.equal(next["t1@1"].cacheMs, HOUR); assert(contextLabel(next["t1@1"], now).tooltip.includes("prompt cache 5m left"));
  assert.equal(updateLive({}, { "t1@1": { provider: "codex", id: "x", store: "/s", pid: 1, context: { ...context, cacheMs: undefined } } }, now)["t1@1"].cacheMs, null);
});

test("every mod that shows the note ships the same file", () => {
  const read = mod => readFileSync(new URL(`../mods/${mod}/cache-note.js`, import.meta.url), "utf8");
  assert.equal(read("agents-plus"), read("project-spaces")); assert.equal(read("sessions-plus"), read("project-spaces"));
});
