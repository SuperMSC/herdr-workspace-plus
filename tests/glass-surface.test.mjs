import assert from "node:assert/strict";
import test from "node:test";
import { glassFixture } from "./helpers/ui-function.mjs";

function element() {
  const node = { calls: [], kids: [] };
  const self = new Proxy(node, { get(_, key) {
    if (key in node) return node[key];
    if (key === "child") return kid => { node.kids.push(kid); return self; };
    if (key === "children") return kids => { node.kids.push(...kids); return self; };
    if (key === "when") return (on, then) => { if (on) then(self); return self; };
    return (...args) => { node.calls.push([key, ...args]); return self; };
  } });
  return self;
}
const all = node => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const last = (node, key) => node.calls.findLast(call => call[0] === key)?.[1];
const file = path => element().file(path);
// The frosted look: the window's own color lets everything through, and the lists have no cards.
const FROSTED = { background: "#1a1f2900", popover: "#28303c", foreground: "#eeeeef", accent: "#96b2d7", hover: "#ffffff12", working: "#e5c07b",
  glass_side: "#00000000", glass_rim: "#ffffff99" };
const CARDS = { ...FROSTED, background: "#0e131b", glass_side: "#0d111866" };

function surfaces(t, painted = true, { layout, layoutOptions, props, settings, size = { width: 2000, height: 1125 }, pointer = { x: 0, y: 0 }, opened } = {}) {
  const paths = [], builder = () => { const path = { ops: [] }; return new Proxy(path, { get: (own, key, self) => key in own ? own[key] : key === "build" ? () => own : (...args) => { own.ops.push([key, ...args]); return self; } }); };
  const previous = globalThis.window;
  t.after(() => { globalThis.window = previous; });
  globalThis.window = painted ? { paint_path: (path, fill) => { paths.push({ path, fill }); return element(); }, viewport_size: () => size, mouse_position: () => pointer } : undefined;
  const glass = glassFixture(element, { fill: builder, stroke: builder }, { linear_gradient: (angle, from, to) => [angle, from, to] }, element, settings, { svg: file, image: file, layout, layoutOptions, props, theme: () => FROSTED, openOverlay: opened });
  return { ...glass, paths };
}

test("the lists have cards unless the layout leaves them clear, and only a card gets a lit edge", t => {
  const { hasCards, panelEdges, paths } = surfaces(t);
  for (const theme of [CARDS, { background: "#1c2029" }, { glass_side: "#2a313d" }]) assert.equal(hasCards(theme), true);
  assert.equal(hasCards(FROSTED), false);
  panelEdges(FROSTED); assert.equal(paths.length, 0);
});

test("a notification follows Herdr's inner corners without a second rim or shadow", t => {
  const { toastSurface, paths } = surfaces(t);
  for (const theme of [FROSTED, CARDS, { popover: "#f8f8fa" }]) {
    const toast = toastSurface(theme, element());
    assert.equal(last(toast, "rounded"), 7);
    assert.equal(last(toast, "bg"), theme.background?.slice(0, 7) ?? theme.popover);
    assert.ok(!all(toast).some(el => el.calls.some(([name]) => /^(shadow|border)/.test(name))));
  }
  assert.equal(paths.length, 2, "only a wash of light on each glass toast");
});

test("switch geometry stays fixed as the current palette and state change", t => {
  const { switchTrack } = surfaces(t);
  const palettes = [
    { ...FROSTED, accent_foreground: "#101216", border: "#364152", muted: "#adbed1" },
    { accent: "#681794", accent_foreground: "#ffffff", border: "#dfdae1", muted: "#625567" },
  ];
  for (const palette of palettes) for (const on of [true, false]) {
    const track = switchTrack(palette, on), [thumb] = track.kids;
    assert.deepEqual(["w", "h", "p", "rounded"].map(key => last(track, key)), [36, 20, 2, 10]);
    assert.deepEqual(["size", "rounded"].map(key => last(thumb, key)), [16, 8]);
    assert.equal(track.calls.some(([name]) => name === "justify_end"), on);
    assert.equal(last(track, "bg"), on ? palette.accent : palette.border);
    assert.equal(last(thumb, "bg"), on ? palette.accent_foreground : palette.muted);
  }
});

test("menus, dialogs and hover cards stay solid over a window that lets everything through", t => {
  const { menuSurface, popoverSurface, glassDialog, hoverDetails } = surfaces(t), body = () => element();
  for (const surface of [menuSurface(FROSTED, body()), menuSurface(FROSTED, body(), true), popoverSurface(FROSTED, body())]) assert.equal(last(surface, "bg"), "#1a1f29");
  for (const text of ["Title\nmore", element().id("mine")]) assert.equal(last(hoverDetails(FROSTED, "x", element(), text).hoverContent, "bg"), "#1a1f29");
  assert.equal(last(hoverDetails(FROSTED, "x", element(), "One line").hoverContent, "bg"), "#28303c");
  // A dialog draws nothing of its own unless the pack opened it without Herdr's frame.
  const plain = body(); assert.equal(glassDialog({}, plain), plain);
});

// The window of the tests below lies on the pack's picture.
const screen = (image = "mods/files-plus/glass/deep-blue.jpg") => () => ({ background: { image } });
const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), light = color => rgb(color).reduce((a, b) => a + b);
const filled = paths => paths.find(({ fill }) => fill[1].length === 7);

test("menus, hover cards, centered dialogs and framed toasts respond to the percentage at their own location", t => {
  const draw = image => {
    const { hoverDetails, glassDialog, toastSurface, menuSurface } = surfaces(t, true, {
      layout: screen(image), pointer: { x: 70, y: 46 },
    });
    return [last(hoverDetails(FROSTED, "agent", element(), "Agent\nWorking").hoverContent, "bg"),
      last(glassDialog({ workspaceFrame: "dialog" }, element()), "bg"),
      last(toastSurface(FROSTED, element()), "bg"), last(menuSurface(FROSTED, element()), "bg")];
  };
  const soft = draw("mods/files-plus/glass/deep-blue-soft.webp");
  const clear = draw("mods/files-plus/glass/deep-blue-clear.webp");
  const custom = draw("data/agent-workspace-glass/deep-blue-42.webp");
  for (const i of [0, 1, 2, 3]) {
    assert.notEqual(soft[i], clear[i]);
    assert.notEqual(clear[i], custom[i]);
  }
  assert.notEqual(custom[0], custom[1]); assert.notEqual(custom[2], custom[1]);
});

test("a menu has the color of the glass where it opens, and changes across like the glass", t => {
  const menu = (x, y, options = {}) => { const { menuSurface, paths } = surfaces(t, true, { layout: screen(options.image), layoutOptions: () => ({ frosted: options.frosted ?? "soft" }), props: () => ({ overlay: "o1", workspaceAt: { x, y, width: 200, height: 300 } }) });
    return { fill: last(menuSurface(options.theme ?? FROSTED, element()), "bg"), sheet: filled(paths)?.fill }; };
  const corner = menu(20, 60), low = menu(20, 600), right = menu(1700, 500), middle = menu(900, 500);
  assert.match(corner.fill, /^#[\da-f]{6}$/);
  // The picture is bluest in the corner. It is even and grayer half way down, on both sides and over the terminals.
  assert(light(corner.fill) > light(low.fill) + 30); assert(rgb(corner.fill)[2] - rgb(corner.fill)[0] > rgb(low.fill)[2] - rgb(low.fill)[0] + 10);
  for (const other of [right, middle]) { assert(other.sheet); assert(Math.abs(light(low.fill) - light(other.fill)) < 25); }
  // In the corner it gets lighter to the left and up, so the sheet runs that way and the fill is its middle.
  const [angle, from, to] = corner.sheet; assert(angle > 270 && angle < 360, String(angle)); assert(light(from) < light(corner.fill) && light(corner.fill) < light(to));
  // On the soft preset the darker center should gain only a couple of steps per channel.
  const gain = light(middle.fill) - light(menu(900, 500, { frosted: "off" }).fill);
  assert(gain >= 3 && gain <= 9, String(gain));
  // Over cards and over a picture of your own the solid color stays.
  assert.deepEqual(menu(20, 60, { theme: CARDS }), { fill: "#0e131b", sheet: undefined }); assert.deepEqual(menu(20, 60, { image: "/pictures/mine.jpg" }), { fill: "#1a1f29", sheet: undefined });
});

test("a frosted notification keeps the lower-right tint with the same soft light as a menu", t => {
  const draw = image => {
    const { toastSurface, paths } = surfaces(t, true, { layout: screen(image) });
    const toast = toastSurface(FROSTED, element());
    assert.equal(last(toast, "hover"), undefined);
    assert.equal(paths.length, 1);
    assert.deepEqual(paths[0].fill, [180, FROSTED.accent + "0e", FROSTED.accent + "00"]);
    return rgb(last(toast, "bg"));
  };
  const opaque = draw(), current = draw("data/agent-workspace-glass/deep-blue-18.webp");
  const clear = draw("data/agent-workspace-glass/deep-blue-100.webp");
  for (let i = 0; i < 3; i++) {
    assert(current[i] > opaque[i] && current[i] <= opaque[i] + 6);
    assert(clear[i] > current[i] && clear[i] <= opaque[i] + 11);
  }
});

test("the two-row Agent menu keeps the dark sidebar color under both highlights", t => {
  const draw = (image, framed = false) => {
    const workspaceAt = { x: 150, y: 550, width: 196, height: 74 };
    const { menuSurface, hoverHint, paths } = surfaces(t, true, { layout: screen(image),
      props: () => ({ overlay: "o1", role: "agent-menu", workspaceAt }) });
    const fill = last(menuSurface(FROSTED, element(), framed), "bg");
    const hint = hoverHint(FROSTED, "agent-option-preview", element(), "Unavailable");
    assert.equal(last(hint.hoverContent, "bg"), fill);
    const highlights = paths.filter(p => p.fill[1]?.startsWith(FROSTED.accent));
    assert.equal(highlights.length, 2);
    const alpha = highlights.reduce((a, p) => a + (1 - a) * parseInt(p.fill[1].slice(-2), 16) / 255, 0);
    assert(alpha > 0 && alpha <= .09, "combined accent opacity " + alpha);
    return rgb(fill);
  };
  const opaque = draw(), current = draw("data/agent-workspace-glass/deep-blue-18.webp");
  const clear = draw("data/agent-workspace-glass/deep-blue-100.webp", true);
  for (let i = 0; i < 3; i++) {
    assert(current[i] > opaque[i] && current[i] <= opaque[i] + 6);
    assert(clear[i] > current[i] && clear[i] <= opaque[i] + 11);
  }
});

test("a popup opened from a dialog dims its own centered fill and hint without dimming the dialog", t => {
  const layout = screen("data/agent-workspace-glass/deep-blue-18.webp");
  const { menuSurface, glassDialog, hoverHint, paths } = surfaces(t, true, { layout,
    props: () => ({ overlay: "o1", workspaceFrame: "popup" }) });
  const menu = last(menuSurface(FROSTED, element()), "bg");
  assert.equal(last(hoverHint(FROSTED, "disabled", element(), "Unavailable").hoverContent, "bg"), menu);
  assert.equal(filled(paths), undefined);
  const wash = () => paths.find(p => p.fill[1]?.startsWith(FROSTED.accent)).fill[1];
  assert.equal(wash(), FROSTED.accent + "0e");
  paths.length = 0;
  const dialog = last(glassDialog({ workspaceFrame: "dialog" }, element()), "bg");
  assert(light(dialog) > light(menu));
  assert.equal(wash(), FROSTED.accent + "38");
});

test("the accent reflection mirrors across the window and dims over bright glass without changing the outline", t => {
  const draw = (x, level, framed = false) => {
    const { menuSurface, paths } = surfaces(t, true, { layout: screen("data/agent-workspace-glass/deep-blue-" + level + ".webp"),
      props: () => ({ overlay: "o1", workspaceAt: { x, y: 0, width: 200, height: 180 } }) });
    const card = menuSurface(FROSTED, element(), framed);
    const base = filled(paths), light = paths.find(p => p !== base && p.path === base.path);
    assert.ok(light);
    assert.equal(light.fill[1].slice(0, 7), FROSTED.accent);
    assert.equal(light.fill[2], FROSTED.accent + "00");
    assert.equal(last(card, "rounded"), framed ? 7 : 14);
    return { direction: light.fill[0], intensity: parseInt(light.fill[1].slice(-2), 16) };
  };
  const left = draw(0, 2), right = draw(1800, 2, true);
  assert(left.direction < 180 && right.direction > 180);
  assert.equal(left.direction + right.direction, 360);
  assert(draw(0, 100).intensity < left.intensity);
});

test("a centered dialog passes its size through the opener and paints behind the existing root at any zoom", t => {
  let spec;
  const { glassOverlay, glassDialog, paths } = surfaces(t, true, { layout: screen(), settings: () => ({ zoom: 1.5 }), opened: s => { spec = s; } });
  glassOverlay({ kind: "dialog", mod: "sessions-plus", width: 400, height: 280, props: { role: "stats-settings" } });
  assert.deepEqual(spec.props.workspaceSize, { width: 400, height: 280 });
  assert.equal(spec.props.workspaceAt, undefined);
  const content = element(), panel = glassDialog(spec.props, content), backdrop = filled(paths);
  assert(panel.kids.includes(content));
  assert.deepEqual(backdrop.path.ops[0], ["move_to", "3.50%", "0%"]);
  assert.equal(paths.filter(item => item.path === backdrop.path).length, 2);
});

test("a menu that was opened by others goes by its size and the pointer it opened at", t => {
  let pointer = { x: 20, y: 60 }, overlay = "o1", zoom = 1;
  const draw = framed => { const { menuSurface, paths } = tool; paths.length = 0; const body = menuSurface(FROSTED, element(), framed, { width: 200, height: 100 }); return { fill: last(body, "bg"), rounded: last(body, "rounded"), ops: filled(paths).path.ops }; };
  const tool = surfaces(t, true, { layout: screen(), props: () => ({ overlay }), settings: () => ({ zoom }) }); globalThis.window.mouse_position = () => pointer;
  const first = draw(false); pointer = { x: 900, y: 600 };
  assert.equal(draw(false).fill, first.fill, "It stays where it opened"); assert.equal(first.rounded, 14); assert.deepEqual(first.ops[0], ["move_to", "7.00%", "0%"]);
  // Herdr's frame around a terminal menu has smaller corners, and so has all that is drawn in it.
  overlay = "o2"; const framed = draw(true); assert.notEqual(framed.fill, first.fill); assert.equal(framed.rounded, 7); assert.deepEqual(framed.ops[0], ["move_to", "3.50%", "0%"]);
  assert.deepEqual(tool.paths.map(({ path }) => path.ops[0]).find(op => op[1] === 0), ["move_to", 0, 7]);
});

test("lists, cards and hints follow their position, with a centered sample inside dialogs", t => {
  const at = (pointer, options = {}) => { const { onSide, aboveFooter, popoverSurface, hoverDetails } = surfaces(t, true, { layout: screen(), pointer, props: () => options.props ?? {} }), theme = options.theme ?? FROSTED;
    const hover = text => last(hoverDetails(theme, "x", element(), text).hoverContent, "bg"), list = t => last(popoverSurface(t, element()), "bg");
    return { left: list(onSide(theme, "left")), middle: list(onSide(theme, "middle")), card: hover("Title\nmore"), hint: hover("One line"), footer: list(aboveFooter(theme, -360)) }; };
  const top = at({ x: 40, y: 40 }), low = at({ x: 900, y: 600 });
  assert.equal(top.card, top.hint); assert(light(top.card) > light(low.card) + 30); assert.equal(top.left, low.left, "A list stays put while the pointer moves");
  assert(light(top.left) > light(top.middle)); assert.notEqual(top.footer, "#1a1f29");
  const dialog = at({ x: 40, y: 40 }, { props: { overlay: "o1" } });
  assert.equal(new Set(Object.values(dialog)).size, 1);
  assert.notEqual(dialog.card, top.card);
  assert.deepEqual(at({ x: 40, y: 40 }, { theme: CARDS }), { left: "#0e131b", middle: "#0e131b", card: "#0e131b", hint: "#28303c", footer: "#0e131b" });
  // What a menu shows has the menu's own color, wherever the pointer is.
  const menu = at({ x: 900, y: 600 }, { props: { overlay: "o1", workspaceAt: { x: 0, y: 0, width: 200, height: 100 } } }); assert.equal(menu.hint, menu.left); assert(light(menu.hint) > light(low.hint) + 30);
});

test("a details card changes across like the glass once its size is known, and holds its place under a moving pointer", t => {
  let pointer = { x: 100, y: 40 }, asked = 0; const cx = { notify() { asked++; } };
  const tool = surfaces(t, true, { layout: screen(), props: () => ({}) }); globalThis.window.mouse_position = () => pointer;
  const draw = (id = "a") => { tool.paths.length = 0; const body = tool.hoverDetails(FROSTED, id, element(), "Title\nmore").hoverContent; return { body, fill: last(body, "bg"), sheet: filled(tool.paths) }; };
  const first = draw(); assert.equal(first.sheet, undefined); assert.match(first.fill, /^#[\da-f]{6}$/); assert.notEqual(first.fill, "#1a1f29");
  last(first.body, "on_size_change")({ width: 250, height: 200 }, cx); assert.equal(asked, 1);
  const known = draw(); assert.deepEqual(known.sheet.path.ops[0], ["move_to", "5.60%", "0%"]); last(known.body, "on_size_change")({ width: 250, height: 200.5 }, cx); assert.equal(asked, 1);
  pointer = { x: 220, y: 200 }; assert.equal(draw().fill, known.fill);
  draw("b"); assert.equal(draw().fill, known.fill, "The other rows of a list draw theirs too");
  pointer = { x: 220, y: 900 }; assert.notEqual(draw().fill, known.fill); assert.equal(draw("b").sheet, undefined);
});

test("a card that a menu shows has its color, not a sheet of the menu's size", t => {
  const { hoverDetails, popoverSurface, paths } = surfaces(t, true, { layout: screen(), props: () => ({ overlay: "o1", workspaceAt: { x: 0, y: 0, width: 200, height: 100 } }) });
  hoverDetails(FROSTED, "x", element(), "Title\nmore"); popoverSurface(FROSTED, element()); assert.equal(filled(paths), undefined);
});

test("a menu is told where Herdr puts it, unless a dialog opens it", t => {
  const open = (spec, props = {}, layout = screen()) => { let got; surfaces(t, true, { layout, props: () => props, pointer: { x: 1990, y: 1100 }, opened: spec => { got = spec; } }).glassOverlay({ mod: "sessions-plus", kind: "popup", width: 200, height: 300, ...spec }); return got; };
  assert.deepEqual(open({ at: { x: 30, y: 80 }, props: { role: "menu" } }).props, { role: "menu", workspaceAt: { x: 30, y: 80, width: 200, height: 300 }, workspaceFrame: "popup" });
  // Without a place of its own it opens at the pointer, and never outside the window.
  const first = open({}).props; assert.deepEqual(first.workspaceAt, { x: 1800, y: 825, width: 200, height: 300 });
  assert(open({}, { overlay: "o1", ...first }).props.workspaceAt, "A menu may open another");
  for (const props of [open({}, { overlay: "o1" }).props, open({ kind: "dialog" }).props, open({}, {}, () => null).props]) assert.equal(props.workspaceAt, undefined);
});

test("a drawing of the row's own gets a hover card as wide as the row", t => {
  const { rowDetails } = surfaces(t), drawing = element(), row = element(), draw = () => rowDetails(FROSTED, "a", row, drawing, "row");
  assert.equal(last(draw().hoverContent, "w"), 364);
  last(row, "on_size_change")({ width: 300 }, { notify() {} });
  assert.equal(last(draw().hoverContent, "w"), 300); assert(draw().hoverContent.kids.includes(drawing));
});

test("what is raised gets its light in shapes that fit any width, and a plain edge where paths cannot be drawn", t => {
  const { raised, paths } = surfaces(t), row = raised(FROSTED, element().id("row"), 58);
  // Both ends and the strip between them carry the gradient from the top. Every point is a share of its box.
  assert(paths.length >= 3);
  for (const { path } of paths) for (const [, ...args] of path.ops) for (const value of args) assert.match(String(value), /^-?[\d.]+%$/);
  assert.equal(last(row, "rounded"), 13); assert.match(last(row, "bg"), /^#ffffff[\da-f]{2}$/);
  const { raised: flat, paths: none } = surfaces(t, false);
  assert(all(flat(FROSTED, element(), 58)).some(node => last(node, "border_color"))); assert.equal(none.length, 0);
});

test("a program's tile is lit, keeps a color of your own and shows only states worth a look", t => {
  const { iconTile, paths } = surfaces(t), claude = { icon: "icons/claude.svg", tile: "#1c1d21" };
  const fills = program => { paths.length = 0; const tile = iconTile(FROSTED, program); return { fill: paths[0].fill.slice(1), ink: all(tile).map(node => last(node, "text_color")).find(Boolean) }; };
  assert.deepEqual(fills(claude), { fill: ["#f39a72", "#d2603a"], ink: "#ffffff" });
  // Herdr lets you give a program another tile in programs.json.
  const own = fills({ ...claude, tile: "#204060" });
  assert.notDeepEqual(own.fill, ["#f39a72", "#d2603a"]); assert.equal(own.ink, undefined);
  assert.equal(fills({ icon: "icons/mine.svg", tile: "#204060", tint: true, color: "#abcdef" }).ink, "#abcdef");
  const dot = status => all(iconTile({ ...FROSTED, blocked: "#f0705f", done: "#76a8ff", idle: "#696a6d" }, claude, { status })).filter(node => last(node, "top") === -3).map(node => last(node, "bg"));
  assert.deepEqual(["working", "blocked", "done", "idle", "unknown", null].map(dot), [["#e5c07b"], ["#f0705f"], ["#76a8ff"], [], [], []]);
});

test("a list marks one row: the one under the pointer, or the one the arrow keys reached", t => {
  const { menuRow, stepRow, tick } = surfaces(t), marked = row => last(row, "bg") !== undefined, on = (row, name) => last(row, name);
  let entered = 0, asked = 0; const cx = { notify() { asked++; } }, enter = () => entered++;
  const other = menuRow(FROSTED, element(), false, false, false, enter), chosen = menuRow(FROSTED, element(), true, false, false, enter);
  assert.deepEqual([marked(other), marked(chosen)], [false, true]);
  // No fill of its own under the pointer, because moving there chooses the row.
  assert.equal(on(other, "hover"), undefined); assert.equal(on(chosen, "hover"), undefined);
  on(other, "on_mouse_move")({}, cx); on(chosen, "on_mouse_move")({}, cx); assert.deepEqual([entered, asked], [1, 1]);
  const off = menuRow(FROSTED, element(), true, true, false, enter); assert.equal(marked(off), false); assert.equal(on(off, "on_mouse_move"), undefined);
  assert.equal(typeof on(menuRow(FROSTED, element(), false), "hover"), "function");
  assert.deepEqual([[-1, 1], [-1, -1], [0, -1], [2, 1], [1, 1]].map(([from, by]) => stepRow(from, by, 3)), [0, 2, 2, 0, 2]);
  assert.deepEqual([tick(FROSTED, true).kids.length, tick(FROSTED, false).kids.length, last(tick(FROSTED, false), "size")], [1, 0, 13]);
});

test("a repeated name is only hinted at where it may be cut", t => {
  const { fits } = surfaces(t);
  assert.equal(fits("zsh", 12.5, 170), true); assert.equal(fits("agent-workspace", 12.5, 170), true);
  assert.equal(fits("检查 dmit 到 acebgp 的稳定性", 12.5, 170), false); assert.equal(fits("W".repeat(14), 12.5, 170), true); assert.equal(fits("W".repeat(16), 12.5, 170), false);
  assert.equal(fits("", 12.5, 0), true); assert.equal(fits("a", 12.5, 0), false);
});

test("a text field is a pale patch that lights up with the keyboard, and other layouts keep their box", t => {
  const { field } = surfaces(t), box = (theme, ...rest) => { const el = field(theme, element(), ...rest); return ["rounded", "border_color", "bg"].map(key => last(el, key)); };
  assert.deepEqual(box(FROSTED), [8, "#ffffff12", "#ffffff0d"]); assert.deepEqual(box(FROSTED, true), [8, "#96b2d78c", "#ffffff0d"]);
  const plain = { border: "#333333", input: "#444444", accent: "#5555ff" };
  assert.deepEqual(box(plain, false, "#111111"), [5, "#444444", "#111111"]); assert.deepEqual(box(plain, true), [5, "#5555ff", undefined]);
});

test("the choice between views shows all of them, and only another one can be picked", t => {
  const { segments, emptyState } = surfaces(t), picked = [], cx = {};
  const items = [["inline", true], ["split", false]].map(([id, on]) => ({ id, label: id, icon: id + ".svg", on, pick: cx => picked.push([id, cx]) }));
  const parts = all(segments(FROSTED, items)).filter(node => items.some(item => item.id === last(node, "id")));
  assert.equal(parts.length, 2); for (const part of parts) last(part, "on_click")({}, cx);
  assert.deepEqual(picked, [["split", cx]]); assert.deepEqual(parts.map(part => last(part, "accessibility_label")), ["inline", "split"]);
  const says = node => all(node).flatMap(item => item.kids).filter(kid => typeof kid === "string");
  assert.deepEqual(says(emptyState(FROSTED, "x.svg", "Nothing here", "Open a folder")), ["Nothing here", "Open a folder"]); assert.deepEqual(says(emptyState(FROSTED, null, "Loading…")), ["Loading…"]);
});

test("a panel's header line goes with its card", t => {
  const { headerRule } = surfaces(t);
  assert.equal(headerRule({ ...CARDS, border: "#333333" }), "#333333"); assert.equal(headerRule({ ...FROSTED, border: "#333333" }), "#00000000");
});
