import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { linkTarget } from "../mods/files-plus/link-helper.mjs";
import { lineOffset } from "../mods/files-plus/preview-model.js";

const helper = fileURLToPath(new URL("../mods/files-plus/link-helper.mjs", import.meta.url));

test("a clicked path opens under the terminal's folder, else its repository, else its own folder", async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "links-"))); t.after(() => rmSync(home, { recursive: true }));
  mkdirSync(join(home, "repo/.git"), { recursive: true }); mkdirSync(join(home, "repo/src")); mkdirSync(join(home, "loose"));
  for (const file of ["repo/src/a.py", "loose/b.txt"]) writeFileSync(join(home, file), "one\ntwo\n");
  symlinkSync(join(home, "repo"), join(home, "alias"));
  const path = join(home, "repo/src/a.py");
  assert.deepEqual(await linkTarget({ path, cwd: join(home, "repo/src") }), { root: join(home, "repo/src"), path: "a.py" });
  assert.deepEqual(await linkTarget({ path, cwd: join(home, "alias") }), { root: join(home, "repo"), path: "src/a.py" });
  assert.deepEqual(await linkTarget({ path, cwd: join(home, "loose") }), { root: join(home, "repo"), path: "src/a.py" });
  assert.deepEqual(await linkTarget({ path, cwd: null }), { root: join(home, "repo"), path: "src/a.py" });
  assert.deepEqual(await linkTarget({ path: join(home, "loose/b.txt"), cwd: null }), { root: join(home, "loose"), path: "b.txt" });
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [helper, JSON.stringify({ path, cwd: null })], { encoding: "utf8" })), { root: join(home, "repo"), path: "src/a.py" });
});

test("folders, missing, binary, PDF, oversized and special files are left to Herdr", async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "links-"))); t.after(() => rmSync(home, { recursive: true }));
  writeFileSync(join(home, "tool"), Buffer.from([0x7f, 0x45, 0, 1])); writeFileSync(join(home, "a.pdf"), "%PDF"); writeFileSync(join(home, "big.log"), "x\n".repeat(300000));
  writeFileSync(join(home, "huge.log"), Buffer.alloc(2 * 1024 * 1024 + 1, "x\n")); writeFileSync(join(home, "a.png"), Buffer.from([0x89, 0x50, 0, 0]));
  execFileSync("mkfifo", [join(home, "pipe")]);
  for (const name of ["", "tool", "a.pdf", "big.log", "pipe", "missing.py"]) assert.equal(await linkTarget({ path: join(home, name), cwd: home }), null, name);
  assert.equal(await linkTarget({ path: "relative.py", cwd: home }), null);
  assert.deepEqual(await linkTarget({ path: join(home, "a.png"), cwd: home }), { root: home, path: "a.png" });
  // Around a line, more of a long file can be read; past that the line could not be shown.
  assert.deepEqual(await linkTarget({ path: join(home, "big.log"), cwd: home, line: 9 }), { root: home, path: "big.log" });
  assert.equal(await linkTarget({ path: join(home, "huge.log"), cwd: home, line: 9 }), null);
});

function handler({ off = false, open = () => null, reply = { root: "/repo", path: "src/a.py" }, code = 0 } = {}) {
  const source = readFileSync(new URL("../mods/files-plus/link.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replaceAll("export ", "");
  const calls = [], opened = [];
  const handle = new Function("exec", "appHome", "shared", "openFileTab", source + "\nreturn handleLink;")(
    async (...args) => { calls.push(args); if (reply instanceof Error) throw reply; return { code, stdout: JSON.stringify(reply) }; }, () => "/herdr", () => off ? false : undefined, target => { const result = open(); opened.push(target); return result; });
  return { handle, calls, opened };
}
const click = (link = {}, source = {}) => ({ link: { kind: "file", raw: "src/a.py:12:3", path: "/repo/src/a.py", line: 12, column: 3, ...link }, source: { terminal: "t1", machine: null, cwd: "/repo", space: "s2", ...source } });

test("the link handler opens the preview in the clicked terminal's space and passes everything else on", async () => {
  const f = handler();
  assert.equal(await f.handle(click()), "handled");
  assert.deepEqual(f.opened, [{ root: "/repo", path: "src/a.py", on: null, space: "s2", line: 12, column: 3 }]);
  assert.deepEqual(JSON.parse(f.calls[0][1][1]), { path: "/repo/src/a.py", cwd: "/repo", line: 12 });
  for (const [options, link, source] of [[{}, { path: null }], [{}, {}, { machine: "server" }], [{}, { kind: "url" }], [{ off: true }], [{ reply: null }], [{ reply: new Error("no node") }], [{ code: 1 }], [{ open() { throw new Error("no tab"); } }]]) {
    const g = handler(options);
    assert.equal(await g.handle(click(link, source)), "pass"); assert.deepEqual(g.opened, []);
  }
  assert.equal(await handler({ open: () => false }).handle(click()), "pass", "no space to open it in");
  const manifest = JSON.parse(readFileSync(new URL("../mods/files-plus/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.link_handlers.map(rule => rule.kind), ["file"]);
});

test("a line and column become an offset in the editor's text", () => {
  const text = "one\n😀 two\nthree";
  assert.equal(lineOffset(text, 1), 0);
  assert.equal(lineOffset(text, 2, 3), 7, "an emoji is one column but two units");
  assert.equal(lineOffset(text, 3, 99), text.length);
  assert.equal(lineOffset(text, 4), null);
});
