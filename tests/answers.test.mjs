import assert from "node:assert/strict";
import test from "node:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readAnswers } from "../mods/sessions-plus/answer-helper.mjs";
import { answerParts, answerSections, sectionDisplay, quoteSelection, toggleBookmark, annotatedReply } from "../mods/sessions-plus/answer-model.js";
import { sessionKey } from "../mods/sessions-plus/model.js";

function fixture(t, provider, rows) {
  const root = mkdtempSync("/private/tmp/herdr-answers-test-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = join(root, provider);
  const id = "12345678-1234-4567-8899-123456789abc";
  const target = { provider, id, store };
  target.key = sessionKey(target);
  const file = provider === "claude" ? join(store, "projects", "fixture", id + ".jsonl") :
    join(store, "sessions", "2026", "11", "30", "rollout-test-" + id + ".jsonl");
  mkdirSync(dirname(file), { recursive: true });
  const head = provider === "codex" ? { type: "session_meta", payload: { id, cwd: root } } : { cwd: root, sessionId: id };
  const write = values => writeFileSync(file, [head, ...values].map(row => JSON.stringify(row)).join("\n") + "\n");
  write(rows);
  const read = extra => readAnswers({ target, options: { stores: { [provider]: store } }, ...extra });
  return { read, target, write, file };
}

const user = content => ({ type: "user", message: { content } });
const answer = content => ({ type: "assistant", message: { content } });

test("Last Answer recovers long Markdown, preserves older turns and excludes private, tool and meta records", async t => {
  const source = "# 文档\n" + "中".repeat(9000) + "\n\nDone\n";
  const { read } = fixture(t, "claude", [
    user("First prompt"), answer("First reply"), user("Second prompt"),
    answer([{ type: "thinking", thinking: "secret" }, { type: "text", text: source }, { type: "tool_use", input: { command: "secret" } }]),
    user([{ type: "tool_result", content: "secret" }]), { ...user("secret"), isMeta: true }, user("Still working"),
  ]);
  const result = await read();
  assert.equal(result.pending, "Still working");
  assert.deepEqual(result.entries.map(item => item.answer), [source, "First reply"]);
  assert.equal(result.entries[0].question, "Second prompt");
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test("Codex paired logs yield one final answer without commentary and bookmarks verify content after append", async t => {
  const event = (type, message, phase) => ({ type: "event_msg", payload: { type, message, phase } });
  const reply = text => ({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }] } });
  const { read, file, write, target } = fixture(t, "codex", [
    event("user_message", "First"), reply("old answer"), event("agent_message", "old answer", "final_answer"),
    event("user_message", "Second"), event("agent_message", "Hidden progress", "commentary"), reply("新回答"),
  ]);
  const page = await read();
  assert.deepEqual(page.entries.map(item => item.answer), ["新回答", "old answer"]);
  const marks = toggleBookmark([], target.key, page.entries[0]);
  assert.doesNotMatch(JSON.stringify(marks), /新回答/);
  appendFileSync(file, JSON.stringify(event("user_message", "Next")) + "\n");
  assert.equal((await read({ bookmark: marks[0] })).entries[0].answer, "新回答");
  assert.deepEqual(toggleBookmark(marks, target.key, page.entries[0]), []);
  write([reply("replacement")]);
  await assert.rejects(read({ bookmark: marks[0] }), /expired|changed|available/);
});

test("Older pages cross the forty-turn boundary without duplicate answers and reject invalid sources", async t => {
  const { read, file, target } = fixture(t, "claude", Array.from({ length: 42 }, (_, i) => [user("q" + i), answer("a" + i)]).flat());
  const newest = await read();
  assert.equal(newest.entries.length, 40);
  assert.equal(newest.entries.at(-1).answer, "a2");
  const older = await read({ before: newest.before });
  assert.deepEqual(older.entries.map(item => item.answer), ["a1", "a0"]);
  assert.equal(older.before, 0);
  await assert.rejects(read({ target: { ...target, remote: true } }), /local history/);
  await assert.rejects(read({ before: -5 }), /expired/);
  rmSync(file);
  symlinkSync("/etc/hosts", file);
  await assert.rejects(read(), /no longer available/);
});

test("answer extraction separates commands, plain code, files and HTTP links", () => {
  const parts = answerParts([
    "See [file](/src/test.mjs:123) and [docs](https://herdr.dev/gallery/)。",
    "Run `git status`.", "~~~js", "console.log(42);", "~~~",
    "```bash", "docker compose logs", "```", "```console", "$ git diff", "output", "```",
  ].join("\n"));
  assert.deepEqual(parts.Code, ["console.log(42);", "docker compose logs", "$ git diff\noutput"]);
  assert.deepEqual(parts.Commands, ["git status", "docker compose logs", "git diff"]);
  assert.deepEqual(parts.Files, ["/src/test.mjs:123"]);
  assert.deepEqual(parts.Links, ["https://herdr.dev/gallery/"]);
  const paths = answerParts("[config](</Users/me/My Folder/file.js:12>)\n~~~sh\nnpm install\nnpm test\n~~~");
  assert.deepEqual(paths.Files, ["/Users/me/My Folder/file.js:12"]);
  assert.deepEqual(paths.Commands, ["npm install", "npm test"]);
});

test("selection uses source Markdown when present and every quoted passage needs a note", () => {
  const quote = quoteSelection("😀 **hello**", { range: { start: 3, end: 12 }, text: "hello" });
  assert.equal(quote, "**hello**");
  assert.equal(quoteSelection("text", { text: "fallback" }), "fallback");
  assert.throws(() => annotatedReply([{ quote, note: "   " }]), /each quote/);
  const reply = annotatedReply([{ quote, note: "one" }, { quote: "A\nB", note: "two" }]);
  assert.equal(reply, "1.\n> **hello**\n\none\n\n2.\n> A\n> B\n\ntwo");
});

test("long answer sections preserve the complete source and selection offsets across a fenced block", () => {
  const text = "~~~js\n" + "a".repeat(63993) + "😀more ![example]\n~~~\n![img](https://example.com/a.png)";
  const pages = answerSections(text).map(page => sectionDisplay(text, page));
  assert.equal(pages.map(item => item.original).join(""), text);
  assert.equal(pages.length, 2);
  const page = pages[1];
  assert.ok(page.markdown.startsWith("~~~\n😀more ![example]"));
  assert.doesNotMatch(page.markdown, /!\[img\]/);
  const start = page.markdown.indexOf("😀");
  assert.equal(quoteSelection(page.original, { range: { start, end: start + 2 } }, page.prefix), "😀");
});
