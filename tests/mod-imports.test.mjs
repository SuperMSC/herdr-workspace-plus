import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";

const mods = fileURLToPath(new URL("../mods/", import.meta.url));

const IMPORT = /(?:import|export)\s+(?:\w+\s*,\s*)?\{([^}]*)\}\s*from[^;\n]*/g;
/** The constants another file of the mod exports that `code` uses without importing or declaring them. */
function missing(code, exported) {
  const text = code.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, "");
  const imported = new Set([...text.matchAll(IMPORT)].flatMap(match => match[1].split(",").map(name => name.trim().split(/\s+as\s+/).at(-1))));
  return [...new Set(text.replace(IMPORT, "").match(/(?<![\w$."'`-])[A-Z][A-Z\d_]{2,}(?![\w$"'`-]|\s*:)/g))]
    .filter(name => exported.has(name) && !imported.has(name) && !new RegExp(`\\b${name}\\s*=[^=]`).test(text));
}

// The UI tests hand a mod its names instead of importing them, so they cannot see a missing import.
test("every mod file imports the shared constants it uses", () => {
  for (const mod of readdirSync(mods)) {
    const files = readdirSync(join(mods, mod)).filter(name => /\.m?js$/.test(name)).map(name => [name, readFileSync(join(mods, mod, name), "utf8")]);
    const exported = new Set(files.flatMap(([, code]) => [...code.matchAll(/export const ([A-Z][A-Z\d_]{2,})\b/g)].map(match => match[1])));
    assert(exported.size, mod);
    for (const [name, code] of files) assert.deepEqual(missing(code, exported), [], `${mod}/${name}`);
  }
  const main = readFileSync(join(mods, "project-spaces/main.js"), "utf8"), broken = main.replace("PALETTE, ", "");
  assert.notEqual(broken, main); assert.deepEqual(missing(broken, new Set(["PALETTE"])), ["PALETTE"]);
});
