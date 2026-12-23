import assert from "node:assert/strict";
import test from "node:test";
import { restoreNativeSpaces, usePaneHeader } from "../workspace-layout.mjs";
import { find, sheetMain } from "./helpers/sheet-main.mjs";

test("retired Spaces restoration changes only its exact mod reference and is repeatable", () => {
  const source = sheetMain(), spaces = find(source, "spaces");
  spaces.content = { mod: "spaces-plus", props: { keep: [1, 2] }, title: "Personal spaces" };
  spaces.size = { px: 275 }; spaces.min = 140; spaces.hidden = true;
  source.children.push({ id: "custom-spaces", type: "block", content: { mod: "spaces-plus-custom", props: { keep: true } } });
  const before = structuredClone(source), result = restoreNativeSpaces(source);
  assert.deepEqual(source, before); assert.equal(result.changed, true);
  const expected = structuredClone(source); find(expected, "spaces").content.mod = "spaces";
  assert.deepEqual(result.layout, expected);
  assert.deepEqual(restoreNativeSpaces(result.layout), { layout: result.layout, changed: false });
});

test("the sheet's pane header switches to Files Plus, keeps its settings, and leaves other headers alone", () => {
  const pane = header => ({ id: "main", type: "block", content: { tab: "active", pane: { gap: 8, lone: true, header } } });
  const source = { id: "root", type: "row", children: [
    pane({ content: { mod: "sheet-pane" }, height: 30, reveal: "always" }),
    { id: "other", type: "block", content: { tab: "active", pane: { header: { content: { mod: "my-header", props: { a: 1 } } } } } },
    { id: "files", type: "block", content: { mod: "files-plus" } },
    // Herdr's header from before the sheet draws its own rule and background.
    { ...pane({ content: { mod: "pane" }, height: 30 }), id: "old" },
  ] };
  const before = structuredClone(source), result = usePaneHeader(source);
  assert.deepEqual(source, before);
  assert.equal(result.changed, true);
  assert.deepEqual(result.layout.children[0].content.pane, { gap: 8, lone: true, header: { content: { mod: "files-plus", props: { role: "pane-header" } }, height: 30, reveal: "always" } });
  assert.deepEqual(result.layout.children.slice(1), source.children.slice(1));
  assert.deepEqual(usePaneHeader(result.layout), { layout: result.layout, changed: false });
});
