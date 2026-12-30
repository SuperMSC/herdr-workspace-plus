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

// `this.pick = file` in a class that has a method pick() takes that method away from then on, and nothing says so.
test("no view keeps a value under the name of one of its methods", () => {
  const taken = code => code.split(/^(?=(?:export (?:default )?)?class )/m).flatMap(part => {
    const methods = new Set([...part.matchAll(/^  (?:async |static |get )?([a-zA-Z]\w*)\(.*\{/gm)].map(match => match[1]));
    return [...part.matchAll(/\bthis\.(\w+) (?:\?\?)?= /g)].map(match => match[1]).filter(name => methods.has(name));
  });
  assert.deepEqual(taken("export default class A {\n  open(file) {\n    this.open = file;\n  }\n}\nclass B {\n  go() { this.open = 1; }\n}\n"), ["open"]);
  for (const mod of readdirSync(mods)) for (const name of readdirSync(join(mods, mod)).filter(name => name.endsWith(".js") && name !== "mermaid.bundle.js"))
    assert.deepEqual(taken(readFileSync(join(mods, mod, name), "utf8")), [], `${mod}/${name}`);
});

// The outline and the light of a menu are drawn in it, so a menu that scrolls as a whole loses its lower edge to the end of
// its list. The rows need a scrolling element of their own. This reads the calls chained to the surface up to its first child
// or callback; it cannot follow a variable.
test("no menu scrolls together with its outline", () => {
  const whole = code => [...code.matchAll(/\b(?:menuSurface|popoverSurface)\(/g)]
    .filter(match => /\.overflow(?:_y)?_scroll/.test(code.slice(match.index).split(/;\n|\.(?:child|children)\(/)[0])).length;
  assert.equal(whole('const menu = popoverSurface(t, v_flex().p(5)).overflow_y_scrollbar();\nmenu.child(row);'), 1);
  assert.equal(whole('menuSurface(t, v_flex()).child(v_flex().overflow_y_scroll().children(rows))'), 0);
  for (const mod of readdirSync(mods)) for (const file of readdirSync(join(mods, mod)).filter(name => name.endsWith(".js") && !name.includes("bundle")))
    assert.equal(whole(readFileSync(join(mods, mod, file), "utf8")), 0, `${mod}/${file}`);
});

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

/** The functions of glass.js that `code` calls without importing or declaring them. */
function calledWithout(code, names) {
  const text = code.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, "");
  const imported = new Set([...text.matchAll(IMPORT)].flatMap(match => match[1].split(",").map(name => name.trim().split(/\s+as\s+/).at(-1)))), rest = text.replace(IMPORT, "");
  return names.filter(name => new RegExp(`(?<![\\w$.])${name}\\(`).test(rest) && !imported.has(name) && !new RegExp(`(?:function|const|let)\\s+${name}\\b|^\\s*(?:async )?${name}\\(.*\\) \\{$`, "m").test(rest));
}

test("every mod file imports the shared look it draws with", () => {
  for (const mod of readdirSync(mods)) {
    const names = [...readFileSync(join(mods, mod, "glass.js"), "utf8").matchAll(/^export (?:async )?(?:const|function) ([a-z]\w*)/gm)].map(match => match[1]);
    assert(names.includes("hoverDetails"));
    for (const name of readdirSync(join(mods, mod)).filter(name => name.endsWith(".js") && name !== "glass.js" && name !== "mermaid.bundle.js"))
      assert.deepEqual(calledWithout(readFileSync(join(mods, mod, name), "utf8"), names), [], `${mod}/${name}`);
  }
  const main = readFileSync(join(mods, "sessions-plus/main.js"), "utf8"), broken = main.replace("hoverDetails, ", "");
  assert.notEqual(broken, main); assert.deepEqual(calledWithout(broken, ["hoverDetails", "hoverHint"]), ["hoverDetails"]);
});
