import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dialogKeys } from "../configure-launcher.mjs";
import { styledCompanion, connectDialogs } from "../workspace-menus.mjs";
import { pinnedTabs, TAB_PINS } from "../mods/sessions-plus/tab-actions-model.js";
import { glassFixture, namesFixture } from "./helpers/ui-function.mjs";

function load(file, symbol, deps) {
  const js = readFileSync(new URL("../mods/sessions-plus/" + file + ".js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default ", "").replaceAll("export ", "");
  return new Function(...Object.keys(deps), js + "\nreturn " + symbol)(...Object.values(deps));
}
const glass = { glass_side: "#222222", glass_rim: "#333333", background: "#000000" };

function fixture() {
  const open = [], calls = [], pins = [], tabs = [{ id: "a", name: "Shell", named: true }];
  const space = { id: "space", name: "HerdrMods", tabs };
  const panes = [{ pane: "p", tab: "a", terminal: "t" }], term = { address: "t", created_ms: 2, foreground: { pid: 3 } };
  const cx = { focus_handle: () => ({ focus() {} }) };
  const deps = { theme: () => glass, showOverlay: spec => open.push(spec), spaces: () => [space], panes: () => panes,
    shared: () => pins, pinnedTabs, TAB_PINS, terminals: () => [term], hn: namesFixture().hn,
    run: (...args) => calls.push(args), closeOverlay: id => calls.push(id),
    InputState: { new: ({ value }) => ({ value: () => value, focus() {}, on() {}, set_selected_range() {} }) } };
  const Dialog = load("workspace-dialog", "WorkspaceDialog", deps);
  function show(action, targetId) {
    const dialog = new Dialog();
    dialog.init({ action, targetId, overlay: "overlay" }, cx);
    return dialog;
  }
  return { calls, open, show, deps, pins, space, panes, term, tabs, route: load("glass", "workspaceDialog", deps) };
}

test("only glass prompts, active panes and last-tab closes take over the host frame", () => {
  const { route, open, deps, tabs, panes } = fixture();
  assert.equal(route("tab.close", { id: "a" }), true);
  assert.equal(open[0].frame, "none");
  assert.deepEqual(open[0].props, { role: "workspace-dialog", workspaceFrame: "dialog", action: "tab.close", targetId: "a" });
  panes.push({ tab: "a", pane: "p2" });
  assert.equal(route("pane.close", { pane: "p" }), false);
  assert.equal(route("pane.close", { pane: "p" }, true), true);
  tabs.push({ id: "b" });
  assert.equal(route("tab.close", { id: "a" }), false);
  assert.equal(route("tab.rename", { id: "a" }), true);
  assert.equal(route("tab.new", { id: "a" }), false);
  assert.equal(load("glass", "workspaceDialog", { ...deps, theme: () => ({}) })("space.close", { id: "space" }), false);
});

test("destructive commands require explicit confirmation and never repeat", () => {
  for (const [kind, id] of [["space", "space"], ["tab", "a"], ["pane", "p"]]) {
    const { show, calls } = fixture();
    const d = show(kind + ".close", id);
    assert.equal(d.current().detail, "1 tab  ·  1 terminal");
    assert.deepEqual(calls, []);
    d.submit(); d.submit();
    assert.deepEqual(calls, ["overlay", [kind === "space" ? "space.close" : "tab.close", { id: kind === "space" ? id : "a", confirmed: true }]]);
  }
  const { show, calls } = fixture();
  const d = show("space.close", "space");
  d.cancel(); d.submit();
  show("app.quit", "space").submit();
  assert.deepEqual(calls, ["overlay"]);
});

test("a pin, changed collection, replaced terminal or changed process invalidates an open confirmation", () => {
  for (const mutate of [f => f.pins.push("a"), f => f.space.machine = "remote", f => f.tabs.push({ id: "b" }),
    f => f.panes.push({ tab: "a", pane: "q" }), f => f.term.created_ms++, f => f.term.foreground.pid++]) {
    const f = fixture(), d = f.show("space.close", "space");
    mutate(f);
    d.submit();
    assert.equal(d.current(), null);
    assert.deepEqual(f.calls, []);
  }
});

test("renaming uses the captured target and permits clearing an explicit name", () => {
  const { show, calls, tabs } = fixture();
  const d = show("tab.rename", "a");
  assert.equal(d.input.value(), "Shell");
  d.input.value = () => "";
  d.submit();
  const second = show("tab.rename", "a");
  tabs[0].name = "New name";
  second.submit();
  assert.deepEqual(calls, ["overlay", ["tab.rename", { id: "a", name: "" }]]);
});

test("hover card keeps title and metadata separate, plain themes keep the native hint", () => {
  const fragments = [], trigger = { tooltip: text => text };
  const el = new Proxy({}, { get(_, name) { return (arg, callback) => {
    if (name === "when" && arg) callback(el);
    if (name === "child" && typeof arg === "string") fragments.push(arg);
    return el;
  }; } });
  const hoverDetails = load("glass", "hoverDetails", { TYPE: {}, div: () => el, v_flex: () => el, HoverCard: { new: () => el } });
  assert.equal(hoverDetails(glass, "a", trigger, ""), trigger);
  assert.equal(hoverDetails({}, "a", trigger, "Title\nBash"), "Title\nBash");
  assert.equal(hoverDetails(glass, "a", trigger, "Title\nBash\nt1gn"), el);
  assert.deepEqual(fragments, ["Title", "Bash\nt1gn"]);
});

test("dialog bindings respect custom, disabled and swapped keys and missing private modules", () => {
  const layout = { colors: glass, id: "status", type: "block", content: { mod: "sessions-plus", props: { role: "footer" } } };
  const source = { global: { "cmd-f2": "space.rename", "shift-f2": "space.rename", "cmd-p": "mod.open:picker",
    "cmd-/": "app.help", "cmd-shift-/": "app.help" }, terminal: { "cmd-/": "custom" }, "layout:test": { "cmd-shift-/": null } };
  const result = dialogKeys(source, "test", layout, new Set(["help"]));
  assert.deepEqual(result.added, ["shift-f2"]);
  assert.equal(result.keys["layout:test"]["shift-f2"], "sessions-plus.rename-space");
  assert.deepEqual(dialogKeys(result.keys, "test", layout, new Set(["help", "picker"])).added, ["cmd-p"]);
  assert.deepEqual(dialogKeys(source, "test", {}, new Set()).added, []);
  assert.equal(source["layout:test"]["shift-f2"], undefined);
});

test("private surfaces reject unfamiliar roots and only route to installed worktree copies", () => {
  assert.equal(styledCompanion("help", "function render(){}"), null);
  const source = 'function render(t){ return h_flex()\n      .id("toast").bg(t.popover).hover((s) => s.bg(t.hover)).on_click(action); }';
  const styled = styledCompanion("toast", source);
  assert.match(styled, /return toastSurface\(t, h_flex\(\)/);
  assert.doesNotMatch(styled, /popoverSurface|\.hover\(/);
  assert.match(styled, /on_click\(action\)/);
  const menu = 'openOverlay({ mod: "worktree", kind: "dialog", props: args });';
  assert.equal(connectDialogs("new-menu", menu, new Set()), menu);
  assert.match(connectDialogs("new-menu", menu, new Set(["worktree"])), /agent-workspace-worktree.*frame: "none".*props: args/);
});

test("only the toast body loses its hover fill, leaving the login Copy button interactive", () => {
  const copy = 'div().id("toast-login-copy").hover((s) => s.bg(t.hover)).on_click(copyCommand)';
  for (const hover of [".hover((s) => s.bg(t.hover))", ""]) {
    const source = `function render(t){ return h_flex()
      .id("toast").bg(t.popover).cursor_pointer()${hover}.on_click(action).child(${copy}); }`;
    const styled = styledCompanion("toast", source);
    assert.ok(styled.includes(".cursor_pointer().on_click(action).child(" + copy + ")"));
  }
});

test("machine selection resolves the latest target and ignores duplicate actions", () => {
  const { deps, space, calls } = fixture();
  const MachineMenu = load("machine-menu", "MachineMenu", { ...deps, machines: () => [{ name: "remote" }] });
  const menu = new MachineMenu();
  menu.p = { overlay: "machines" };
  menu.extra = [];
  assert.equal(menu.choices().find(row => row.id === "machine:remote").checked, false);
  space.machine = "remote";
  menu.choose("machine:remote");
  menu.choose("machine:");
  assert.deepEqual(calls, ["machines", ["space.select", { id: "space" }]]);
});

test("dismissing an old agent menu does not release a newer sidebar's hover suppression", () => {
  let active = { scope: "sidebar", token: "old" };
  const AgentMenu = load("agent-menu", "AgentMenu", { shared: () => active, setShared: (_, value) => active = value });
  const menu = new AgentMenu();
  menu.p = { tooltipScope: "sidebar", tooltipToken: "old" };
  active.token = "new";
  menu.close();
  assert.equal(active.token, "new");
  menu.p.tooltipToken = "new";
  menu.close();
  assert.equal(active, null);
});

function div() {
  const node = { attrs: {}, children: [] };
  const view = new Proxy(node, { get(target, prop) {
    if (prop in target) return target[prop];
    if (prop === "child") return child => { target.children.push(child); return view; };
    if (prop === "when") return (condition, then) => condition ? then(view) : view;
    return (value = true) => { target.attrs[prop] = value; return view; };
  } });
  return view;
}

test("a row's card follows the width a sidebar is dragged to, and stops at its own 364px", () => {
  const { rowDetails, hoverDetails, hoverHint, measureRow } = glassFixture(div);
  let redraws = 0;
  const cx = { notify: () => ++redraws };
  const draw = (text, width, id = "agent") => {
    const row = div();
    rowDetails(glass, id, row, text, "row");
    if (width) row.attrs.on_size_change({ width, height: 38 }, cx);
    return rowDetails(glass, id, div(), text, "row");
  };
  const details = "Task\nLocal · Idle";
  assert.equal(draw(details).hoverContent.attrs.max_w, 364, "before the first layout");
  for (const [width, limit] of [[254, 254], [146, 146], [310, 310], [466, 364]]) {
    const card = draw(details, width);
    assert.equal(card.hoverContent.attrs.max_w, limit);
    assert.equal(card.attrs.anchor, "top_left");
  }
  assert.equal(redraws, 4);
  // The other rows of the list are as wide, and a one-line card obeys the same limit.
  assert.equal(draw("Subagent", 466).hoverContent.attrs.max_w, 232);
  assert.equal(redraws, 4);
  assert.equal(draw("Subagent", 200, "other").hoverContent.attrs.max_w, 200);
  assert.equal(redraws, 5);
  // Icons in the collapsed rail are described in full, beyond a rail far too narrow for text.
  assert.equal(hoverDetails(glass, "rail", div(), details).hoverContent.attrs.max_w, 364);
  // A small control inside the row borrows the row's limit.
  measureRow("row", div()).attrs.on_size_change({ width: 180, height: 30 }, cx);
  assert.equal(hoverDetails(glass, "context", div(), "42% of the window", "top_right", null, "row").hoverContent.attrs.max_w, 180);
  // So does a hint beside the sidebar's right edge. Elsewhere hints keep their own width.
  assert.equal(hoverHint(glass, "pin", div(), "Pin actions unavailable for this directory", null, "top_right").hoverContent.attrs.max_w, 180);
  assert.equal(hoverHint(glass, "open", div(), "Open").hoverContent.attrs.max_w, 232);
  // Plain themes keep Herdr's own hint, which places itself.
  const plain = div();
  rowDetails({}, "agent", plain, details, "row");
  assert.equal(plain.attrs.tooltip, details);
  assert.equal(plain.attrs.on_size_change, undefined);
});

test("a row's details wait longer than the hint of a control", () => {
  const { rowDetails, hoverHint, hoverDetails, ROW_DETAILS_DELAY } = glassFixture(div);
  assert.equal(ROW_DETAILS_DELAY, 1000);
  assert.equal(rowDetails(glass, "agent", div(), "Task\nIdle", "row").attrs.open_delay, ROW_DETAILS_DELAY);
  assert.equal(hoverHint(glass, "pin", div(), "Pin agent").attrs.open_delay, 500);
  // The collapsed rail has no other text, so its icons answer as fast as a control.
  assert.equal(hoverDetails(glass, "rail", div(), "Task\nIdle").attrs.open_delay, 500);
});

test("a zoomed window reports larger rows, and the card still ends with its row", () => {
  for (const zoom of [0.8, 1, 1.25, 2]) {
    const { rowDetails } = glassFixture(div, undefined, undefined, div, () => ({ zoom })), row = div();
    rowDetails(glass, "agent", row, "Task\nIdle", "row");
    row.attrs.on_size_change({ width: 250 * zoom, height: 38 * zoom }, { notify() {} });
    assert.equal(rowDetails(glass, "agent", div(), "Task\nIdle", "row").hoverContent.attrs.max_w, 250, "zoom " + zoom);
  }
});

test("glass hints keep click and accessibility on the trigger, and sizing on its slot", () => {
  const { hoverHint, hoverDetails } = glassFixture(div);
  let clicks = 0;
  const control = div().id("open").accessibility_label("Open").on_click(() => ++clicks);
  const slot = div().flex_1().min_w(0);
  assert.equal(hoverHint(glass, "open", control, "Open", slot), slot);
  const [card] = slot.children;
  assert.equal(card.attrs.id, "workspace-hover-hint-open");
  assert.equal(card.attrs.open_delay, 500);
  assert.equal(card.attrs.anchor, "top_center");
  assert.equal(hoverHint(glass, "pin", div(), "Pin agent", null, "top_right").attrs.anchor, "top_right");
  assert.equal(card.children[0], control);
  assert.equal(control.attrs.w_full, true);
  assert.equal(control.attrs.accessibility_label, "Open");
  assert.equal(control.attrs.tooltip, undefined);
  control.attrs.on_click();
  assert.equal(clicks, 1);
  assert.deepEqual(card.hoverContent.children, ["Open"]);
  assert.equal(card.hoverContent.attrs.rounded, 8);
  // The same thin edge as every larger card.
  assert.equal(card.hoverContent.attrs.border_color, glass.glass_rim + "18");
  assert.equal(hoverHint(glass, "busy", control, null), control);
  const legacy = div();
  assert.equal(hoverHint({}, "file", legacy, "Path", slot), legacy);
  assert.equal(legacy.attrs.tooltip, "Path");
  assert.equal(legacy.attrs.w_full, undefined);
  // A long card scrolls its text, not itself: the light on its edge stays where it is.
  const details = hoverDetails(glass, "agent", div(), "Task\nLocal · Idle").hoverContent, [text] = details.children;
  assert.deepEqual([details.attrs.max_h, details.attrs.overflow_y_scroll, text.attrs.overflow_y_scroll], [350, undefined, true]);
  assert.deepEqual(text.children.map(line => line.children[0]), ["Task", "Local · Idle"]);
  // A control's hint of two lines stays small: its name, and the rest below it in small print.
  const small = hoverHint(glass, "agent", div(), "Refresh\nUpdated 2 minutes ago").hoverContent;
  assert.deepEqual([small.attrs.max_w, small.attrs.max_h, small.attrs.rounded], [232, undefined, 8]);
  assert.deepEqual(small.children.map(line => line.children[0]), ["Refresh", "Updated 2 minutes ago"]);
  // Nothing behind a floating card may show through, not even where a layout gives the color an alpha.
  const sheer = { ...glass, background: "#101010cc", popover: "#202020cc" };
  assert.equal(hoverDetails(sheer, "agent", div(), "Task\nLocal · Idle").hoverContent.attrs.bg, "#101010");
  assert.equal(hoverHint(sheer, "open", div(), "Open").hoverContent.attrs.bg, "#202020");
  const long = "目录/".repeat(130);
  const path = hoverHint(glass, "file", div(), long).hoverContent;
  assert.equal(path.attrs.overflow_y_scroll, true);
  assert.equal(path.children[0], long);
});

test("only the shared helper registers native hints in the four mods", () => {
  for (const mod of ["files-plus", "sessions-plus", "agents-plus", "project-spaces"]) {
    const root = new URL("../mods/" + mod + "/", import.meta.url);
    for (const file of readdirSync(root)) {
      if (!file.endsWith(".js") || file === "glass.js" || file === "mermaid.bundle.js") continue;
      const code = readFileSync(new URL(file, root), "utf8");
      // this.tooltip(...) builds the resource and port descriptions.
      assert.doesNotMatch(code, /(?<!\bthis)\.tooltip\(/, mod + "/" + file);
      if (code.includes("hoverHint(")) assert.match(code, /import \{[^}]*\bhoverHint\b[^}]*\} from ["']\.\/glass\.js["']/, file);
    }
  }
});
