// Glass layouts paint each card once, on the layout node, and set glass_side and glass_rim as extra
// theme colors. A mod filling the same card again would darken it and square off its corners.
import { div, svg, image, PathBuilder, Background } from "gpui-kit";
import { TYPE } from "./type-scale.js";
import { HoverCard, h_flex, v_flex } from "gpui-base";
import { openOverlay as showOverlay, theme, settings, spaces, panes, appHome, readTextFile, layout, layoutOptions, checking } from "herdr";

/** A card's own fill: the theme background, or nothing where the layout already painted the glass. */
export const cardFill = t => t.glass_side ? "#00000000" : t.background;

/** Whether the lists lie on cards of their own. A fill nobody can see leaves them on the window's glass, without an edge. */
export const hasCards = t => !/^#[\da-f]{6}00$/i.test(t.glass_side ?? "");

/** The color of the line under a panel's header. Lists on the window's own glass have no edges, so theirs cannot be seen. */
export const headerRule = t => hasCards(t) ? t.border : "#00000000";

/** Whether the layout has the pack's glass look. */
export const onGlass = t => Boolean(t.glass_side && t.glass_rim);

const tint = (color, alpha) => color.slice(0, 7) + alpha;

let bar; // One rectangle for every strip, drawn like the overflow fade in Herdr's tab bar.
function strip(angle, from, to) {
  bar ??= PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
  return globalThis.window.paint_path(bar, Background.linear_gradient(angle, from, to)).absolute();
}

/** The lit top edge of a glass card, brightest a third of the way in and gone before the corners. */
export function rim(t, inset = 14) {
  const light = t.glass_rim, clear = tint(light, "00");
  return div().absolute().top(0).left(inset).right(inset).h(1)
    .child(strip(90, clear, light).top(0).h_full().left(0).w("35%")).child(strip(90, light, clear).top(0).h_full().left("35%").w("65%"));
}

// A quarter of the edge's ring, which straight strips cannot follow. In percentages, so it fits its box at any zoom.
const arcs = new Map(), BEND = 0.5523;
function corner(r, place, color) {
  const key = r + place, far = r - 0.5, bend = BEND * far, at = px => (px / r * 100).toFixed(2) + "%", path = () => PathBuilder.stroke(1);
  if (!arcs.has(key)) arcs.set(key, ({
    "top left": () => path().move_to(at(0.5), "100%").cubic_bezier_to("100%", at(0.5), at(0.5), at(r - bend), at(r - bend), at(0.5)),
    "top right": () => path().move_to("0%", at(0.5)).cubic_bezier_to(at(far), "100%", at(bend), at(0.5), at(far), at(r - bend)),
    "bottom right": () => path().move_to(at(far), "0%").cubic_bezier_to("0%", at(far), at(far), at(bend), at(bend), at(far)),
  })[place]().build());
  return div().absolute().size(r).child(globalThis.window.paint_path(arcs.get(key), color).absolute().top(0).left(0).size_full());
}

/**
 * Light falling on a whole glass card from the top left: that corner is lit, the light runs out along both of its sides,
 * and the far corner returns some of it. `r` is the corner radius of the line, one less inside a 1px border.
 */
export function edges(t, r = 13) {
  const near = t.glass_rim, far = tint(near, Math.round(parseInt(near.slice(7) || "ff", 16) * 0.45).toString(16).padStart(2, "0"));
  const clear = tint(near, "00"), side = () => div().absolute().top(r).bottom(r).w(1), end = () => div().absolute().left(r).right(r).h(1);
  return div().absolute().top(0).left(0).size_full()
    .child(corner(r, "top left", near).top(0).left(0))
    .child(end().top(0).child(strip(90, near, clear).top(0).left(0).h_full().w("75%")))
    .child(side().left(0).child(strip(180, near, clear).top(0).left(0).w_full().h("42%")))
    .child(corner(r, "bottom right", far).bottom(0).right(0))
    .child(end().bottom(0).child(strip(90, clear, far).top(0).right(0).h_full().w("50%")))
    .child(side().right(0).child(strip(180, clear, far).bottom(0).left(0).w_full().h("30%")));
}

/** The light on the right panel's card, whose corners a layout may round differently. */
export function panelEdges(t) {
  if (!hasCards(t)) return div().absolute();
  const radius = layout()?.options?.pane_gaps?.set?.[layoutOptions().pane_gaps]?.panel?.radius;
  return edges(t, Math.max(1, (Number.isFinite(radius) ? radius : 14) - 1));
}

// A gradient fills only a path, and a path stretches with its box. So each rounded end of something with any width is a
// box of its own, and a plain strip fills the space between the two.
const ends = new Map();
function end(r, h, right) {
  const key = r + "," + h + right, x = part => ((right ? part : 1 - part) * 100).toFixed(2) + "%", y = px => (px / h * 100).toFixed(2) + "%";
  if (!ends.has(key)) ends.set(key, PathBuilder.fill().move_to(x(0), "0%").cubic_bezier_to(x(1), y(r), x(BEND), "0%", x(1), y(r - BEND * r))
    .line_to(x(1), y(h - r)).cubic_bezier_to(x(0), "100%", x(1), y(h - r + BEND * r), x(BEND), "100%").close().build());
  return ends.get(key);
}

const glow = (t, alpha) => tint(t.glass_rim || t.foreground, alpha);
const ring = (t, r, alpha) => div().absolute().top(0).left(0).size_full().rounded(r).border_1().border_color(glow(t, alpha));
/** Light along the upper edge of something raised, running out around both of its corners. */
function crown(t, el, r, lit) {
  const shine = Background.linear_gradient(180, glow(t, lit), glow(t, "00"));
  return el.child(corner(r, "top left", shine).top(0).left(0)).child(corner(r, "top right", shine).top(0).right(0))
    .child(div().absolute().top(0).left(r).right(r).h(1).bg(glow(t, lit)));
}

/**
 * Raise what is selected from the glass: a pale fill, lighter towards its top, with light on the upper edge. `h` is the
 * height the element has. Call it before adding the element's own children, which go on top.
 */
export function raised(t, el, h, r = 13, strong = false) {
  const [fill, sheen, lit, line] = strong ? ["1f", "17", "52", "1a"] : ["18", "0e", "33", "12"];
  el.rounded(r).bg(glow(t, fill)).shadow_md();
  if (!globalThis.window?.paint_path) return el.child(ring(t, r, line));
  const fall = Background.linear_gradient(180, glow(t, sheen), glow(t, "00"));
  const side = right => globalThis.window.paint_path(end(r, h, right), fall).absolute().top(0).w(r).h(h);
  return crown(t, el.child(side(false).left(0)).child(strip(180, glow(t, sheen), glow(t, "00")).top(0).left(r).right(r).h(h)).child(side(true).right(0))
    .child(ring(t, r, line)), r, lit);
}

/** Secondary facts, each in a pill of its own. */
export const pill = (t, el, lit = false) => el.h(19).px(8).rounded(9.5).line_height("19px").text_size(TYPE.xs).bg(glow(t, lit ? "1c" : "11"));

const blend = (color, over, part) => "#" + [1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - part) + over * part).toString(16).padStart(2, "0")).join("");
let square; // One rounded square for every size, because the corners are a part of it.

/** A small square in one color, shaded as a key lit from above. Call it before adding what it shows. */
export function keycap(el, size, color, shades = null) {
  const r = size * 0.3, solid = /^#[\da-f]{6}$/i.test(color);
  el.size(size).flex_none().rounded(r).items_center().justify_center();
  if (!globalThis.window?.paint_path || !shades && !solid) return el.bg(shades?.[1] ?? color);
  square ??= PathBuilder.fill().move_to("30%", "0%").line_to("70%", "0%").cubic_bezier_to("100%", "30%", "86.57%", "0%", "100%", "13.43%")
    .line_to("100%", "70%").cubic_bezier_to("70%", "100%", "100%", "86.57%", "86.57%", "100%").line_to("30%", "100%")
    .cubic_bezier_to("0%", "70%", "13.43%", "100%", "0%", "86.57%").line_to("0%", "30%").cubic_bezier_to("30%", "0%", "0%", "13.43%", "13.43%", "0%").close().build();
  const [from, to] = shades ?? [blend(color, 255, 0.2), blend(color, 0, 0.12)];
  return el.shadow_sm().child(globalThis.window.paint_path(square, Background.linear_gradient(180, from, to)).absolute().top(0).left(0).size_full())
    .child(div().absolute().top(0).left(0).size_full().rounded(r).border_1().border_color("#ffffff24"))
    .child(div().absolute().top(0).left(r * 0.7).right(r * 0.7).h(1).bg("#ffffff4d"));
}

// Herdr puts most agents on one near-black tile. Here each stands on the shades of its own brand, or on graphite where
// the brand has none. The glyph is in one color, `ink` where Herdr's own file has more. Without it such an icon keeps
// its colors. `fit` is the glyph's share of the tile, because the files leave very different margins.
const PLAIN = "#1c1d21", GRAPHITE = ["#3a424e", "#181c23"], WHITE = "#ffffff";
const BRANDS = {
  claude: { shades: ["#f39a72", "#d2603a"], ink: WHITE },
  // Herdr's file has a white square of its own, which would be a tile in a tile.
  codex: { shades: ["#979cff", "#474aec"], ink: WHITE, glyph: "mods/sessions-plus/icons/codex.svg", fit: 0.72 },
  amp: { shades: ["#ff8172", "#d63c2d"], ink: WHITE, fit: 0.6 },
  "dsh-tui": { shades: ["#7e96ff", "#3b57e4"], fit: 0.72 },
  gemini: { tile: "#8e75b2", shades: ["#a9a2f2", "#6d56c4"], fit: 0.72 },
  muse: { shades: ["#58a4ff", "#0d62dc"], fit: 0.72 },
  crush: { shades: ["#a33a6c", "#5e1a3d"] },
  pig: { shades: ["#2c6a52", "#143629"], fit: 0.72 },
  // This file is a purple square already. It fills the tile.
  kiro: { shades: ["#9046ff", "#9046ff"], fit: 0.94 },
  pi: { fit: 0.95 },
  omp: { fit: 0.8 },
  shell: { tile: "#16241a", ink: "#7ee2a8" },
};

/** A program's icon on its lit tile, with a dot on the corner while its agent works, waits for you or is done. */
export function iconTile(t, program, { size = 18, status = null, move = dot => dot } = {}) {
  const brand = BRANDS[/^icons\/([\w-]+)\.svg$/.exec(program.icon)?.[1]] ?? {}, tile = brand.tile ?? PLAIN;
  // A tile of another color comes from your own programs.json, so it keeps that color and the icon as it is.
  const known = (program.tile || tile) === tile ? brand : null, file = known?.glyph ?? program.icon;
  const glyph = Math.round(size * (brand.fit ?? 0.66)), ink = known?.ink ?? (program.tint ? program.color || t.foreground : null);
  return keycap(h_flex(), size, program.tile, known && (known.shades ?? GRAPHITE))
    .child(ink ? svg(file).size(glyph).text_color(ink) : image(file).size(glyph))
    .when(["working", "blocked", "done"].includes(status), el => el.child(move(div().absolute().top(-3).right(-3).size(9).rounded(4.5)
      .border_1().border_color(t.background.slice(0, 7)).bg(t[status]))));
}

/** The tile of a split tab's first program, with the next pane's looking out from behind it. */
export function iconPair(t, program, behind, options) {
  const front = iconTile(t, program, options);
  if (!behind?.icon) return front;
  return div().relative().w(27).h(18).flex_none().child(iconTile(t, behind, { size: 16 }).absolute().top(1).left(11)).child(front.absolute().top(0).left(0));
}

/**
 * The one way to show a program beside its name: 18 in a row or a tab, 16 where the line is lower, 24 beside two lines.
 * Layouts without the glass look keep the bare icon, `bare` high and in `ink` if it has only one color.
 */
export function programIcon(t, program, size = 18, bare = size, ink = null) {
  if (onGlass(t)) return iconTile(t, program, { size });
  const icon = (program.tint ? svg(program.icon) : image(program.icon)).size(bare).flex_none();
  return program.tint && ink ? icon.text_color(ink) : icon;
}

// GPUI clips children to a rectangle. Round the light itself so it cannot
// paint little square corners outside the card.
const sheens = new Map();
function light(t, height) {
  const arc = height === 168 ? 3 : 6;
  if (!sheens.has(arc)) sheens.set(arc, PathBuilder.fill().move_to(0, 14).curve_to(arc + "%", 0, 0, 0)
    .line_to(100 - arc + "%", 0).curve_to("100%", 14, "100%", 0).line_to("100%", "100%").line_to(0, "100%").close().build());
  const accent = t.accent || t.glass_rim;
  const wash = Background.linear_gradient(180, tint(accent, "16"), tint(accent, "00"));
  return div().absolute().top(0).left(0).right(0).h(height).max_h("100%")
    .child(globalThis.window.paint_path(sheens.get(arc), wash).absolute().top(0).left(0).size_full());
}

// Floating cards are solid. Herdr cannot blur what is behind them, and on cards this dark even a faint trace of text
// shows. They are lit like everything else that is raised from the glass, only without letting it through.
// A native terminal menu already has a frame, even on a glass layout.
function floatingCard(t, body, dialog, framed) {
  body.relative().rounded(framed ? 7 : 14).bg(t.background.slice(0, 7));
  if (!framed) body.shadow_xl();
  return body.when(Boolean(globalThis.window?.paint_path), el => el.child(light(t, dialog ? 168 : 100))
    .when(!framed, el => crown(t, el.child(ring(t, 14, "18")), 14, "38")));
}

// The frame choice belongs to the opener. Never remove Herdr's frame from a
// foreign mod, an ordinary layout, or a floating window.
export function openOverlay(spec) {
  const t = theme();
  if (!t.glass_side || !t.glass_rim || spec.frame || !["dialog", "popup"].includes(spec.kind) ||
      !["files-plus", "sessions-plus", "project-spaces", "agents-plus"].includes(spec.mod)) return showOverlay(spec);
  return showOverlay({ ...spec, frame: "none", props: { ...spec.props, workspaceFrame: spec.kind } });
}

/**
 * Keeps a side panel's menu on that panel. Herdr opens a menu at the pointer and lets it grow to the right, which from the
 * left sidebar put it on top of the terminal. `press` is the mouse-down on something as wide as the panel, such as a row:
 * the menu moves back to end where that ends, and gets narrower if it must. A sidebar folded to a rail has no room for a
 * menu, so there it still opens beside the pointer.
 */
export function withinPanel(press, spec, inset = 0) {
  const box = press?.bounds, at = press?.position, zoom = Number(settings().zoom) || 1;
  const room = box ? Math.floor(box.width / zoom) - 2 * inset : 0;
  if (!at || !(room >= 160)) return spec;
  const width = Math.min(spec.width, room);
  const x = Math.max(box.x + inset * zoom, Math.min(at.x, box.x + box.width - (inset + width) * zoom));
  return { ...spec, width, at: { x: Math.round(x), y: at.y } };
}

/** The theme for a panel beside the terminal, `"left"` or `"right"` of it. The panel's hints then open away from the terminal. */
export const onSide = (t, side) => ({ ...t, hints: side === "left" ? "top_right" : "top_left" });

/**
 * Draws a view, and asks for it once more when Herdr stopped it. Herdr allows a render 50 ms by the clock, which an ordinary
 * one can miss while the Mac is busy; the view then keeps its last picture under a notice until something changes. Nothing
 * after a stopped render runs, not even `finally`, so a timer set before it looks whether it came to its end.
 */
export function withRetry(view, cx, draw) {
  const state = view.redraw ??= { tries: 0 };
  if (!checking()) state.timer ??= cx.timer.after(400 * 2 ** state.tries, cx => {
    state.timer = null;
    if (!state.drawing) return;
    state.drawing = false;
    if (state.tries++ < 5) cx.notify();
  });
  state.drawing = true;
  try {
    const tree = draw();
    state.tries = 0;
    return tree;
  } finally { state.drawing = false; }
}

export function glassDialog(p, body) {
  if (p?.workspaceFrame !== "dialog") return body;
  const t = theme();
  if (!t.glass_side || !t.glass_rim) return body;
  // Paint behind the existing root, preserving focus and all child scroll indexes.
  return floatingCard(t, div().size_full().min_h(0).min_w(0), true, false).child(body.bg("#00000000"));
}

export function menuSurface(t, body, framed = false) {
  if (!t.glass_side || !t.glass_rim) return body.bg(t.popover || t.surface);
  return floatingCard(t, body, false, framed).p(5);
}

export function popoverSurface(t, body, radius = 8, fill = t.popover || t.surface) {
  if (!t.glass_side || !t.glass_rim) return body.border_1().border_color(t.border).rounded(radius).bg(fill);
  return floatingCard(t, body, false, false);
}

/**
 * Keep every row the same width and show the chosen one with a single soft fill. `enter` chooses the row the pointer moves
 * over, as the arrow keys do, so that a list never marks two of them. It answers movement only: a list that the keyboard
 * scrolls must not jump to wherever the pointer rests. A disabled command has neither pointer feedback nor a highlight.
 */
export function menuRow(t, row, selected, disabled = false, danger = false, enter = null) {
  const glass = Boolean(t.glass_side), tone = (danger ? t.ansi1 : t.accent) || t.glass_rim || t.glass_side;
  row.rounded(glass ? 8 : 7);
  if (disabled) return glass ? row.cursor_default() : row;
  row.cursor_pointer();
  if (enter) row.on_mouse_move((_event, cx) => { if (!selected) { enter(); cx.notify(); } });
  if (selected) return row.bg(glass ? tint(tone, "2b") : t.selected);
  return enter ? row : row.hover(s => s.bg(glass && danger ? tint(tone, "1c") : t.hover));
}

/** Where an arrow key moves to in a list. A menu opens with no row chosen, so from there up starts at the end. */
export const stepRow = (at, by, count) => at < 0 ? (by > 0 ? 0 : count - 1) : (at + by + count) % count;

/** The mark before the option in force, or the space for it. */
export const tick = (t, on) => div().size(13).flex_none().when(Boolean(on), el => el.child(svg("mods/workspace-chrome/check.svg").size(13).text_color(t.accent)));

/**
 * Whether a line of text surely fits, at this type size and in this width. A hint that repeats a label is worth showing
 * only where the label may be cut. Letters are counted a little wider than they are.
 */
export const fits = (text, size, width) => [...String(text)].reduce((sum, c) => sum + (c > "\u2e7f" ? 1 : /[A-Zmw@%&—…]/.test(c) ? 0.9 : 0.62), 0) * size <= width;

/** The box of a text field: a pale patch of the glass around it. `on` while it has the keyboard. Other layouts keep a plain box. */
export function field(t, el, on = false, fill = null) {
  if (onGlass(t)) return el.rounded(8).border_1().border_color(on ? tint(t.accent, "8c") : glow(t, "12")).bg(glow(t, "0d"));
  el.rounded(5).border_1().border_color(on ? t.accent : t.input || t.border);
  return fill ? el.bg(fill) : el;
}

/** A choice between a few views with all of them in sight: a shallow groove, and the one in force raised from it. */
export function segments(t, items) {
  return h_flex().h(24).p(2).gap(2).flex_none().items_center().rounded(8).bg(t.hover).children(items.map(({ id, label, icon, on, hint, pick }) => {
    const part = h_flex().id(id).h(20).flex_none().items_center().justify_center().rounded(6).text_size(TYPE.sm).accessibility_label(label)
      .when(Boolean(icon), el => el.w(26)).when(!icon, el => el.px(9)).text_color(on ? t.foreground : t.muted)
      .on_click((_event, cx) => { if (!on) pick(cx); });
    if (!on) part.cursor_pointer().hover(s => s.text_color(t.foreground));
    else if (onGlass(t)) raised(t, part, 20, 6);
    else part.bg(t.selected);
    return hoverHint(t, id, part.child(icon ? svg(icon).size(14) : label), hint ?? (icon ? label : null));
  }));
}

/** What a list says in its middle while it has nothing to show. Without an icon it is a passing word, such as "Loading…". */
export function emptyState(t, icon, title, detail = "") {
  return v_flex().size_full().min_h(0).items_center().justify_center().p(20).gap(4)
    .when(Boolean(icon), el => el.child(h_flex().size(40).flex_none().mb(6).items_center().justify_center().rounded(12).bg(t.hover).child(svg(icon).size(18).text_color(t.dim))))
    .child(div().max_w(240).text_center().text_color(icon ? t.muted : t.dim).child(title))
    .when(Boolean(detail), el => el.child(div().max_w(220).text_center().text_size(TYPE.sm).line_height("16px").text_color(t.dim).child(detail)));
}

// Keep Herdr's own commands for ordinary closes. Ask only where a confirmation or name is needed.
export function workspaceDialog(action, args, activePane = false) {
  const t = theme();
  if (!t.glass_side || !t.glass_rim) return false;
  const targetId = action.startsWith("pane.") ? args?.pane : args?.id;
  if (!targetId) return false;
  const rename = ["space.rename", "tab.rename", "pane.rename"].includes(action);
  if (action === "tab.close" || action === "pane.close") {
    const all = panes(), tab = action === "tab.close" ? targetId : all.find(p => p.pane === targetId)?.tab;
    if (!activePane && (!spaces().some(s => s.tabs.length === 1 && s.tabs[0].id === tab) ||
        action === "pane.close" && all.filter(p => p.tab === tab).length !== 1)) return false;
  } else if (!rename && action !== "space.close") return false;
  openOverlay({ mod: "sessions-plus", kind: "dialog", width: 380, height: rename ? 182 : 148,
    props: { role: "workspace-dialog", action, targetId } });
  return true;
}

// HoverCard owns its trigger's outer box. Pass a slot when a label must grow,
// shrink or share a row with trailing actions. Keep events on the original control.
// Beside a sidebar's right edge pass "top_right": the hint opens into the sidebar and wraps to its "row" width.
// A panel drawn with `onSide` does so by itself.
export function hoverHint(t, id, trigger, text, slot = null, anchor = t?.hints || "top_center") {
  return hoverDetails(t, "hint-" + id, trigger, text, anchor, slot, anchor === "top_right" ? "row" : null, 500, true, true);
}

// A sidebar can be dragged to any width, so its rows report their own. Rows drawn at the
// same width share a key: the first report redraws the list and the rest change nothing.
const rowWidths = new Map();
export function measureRow(key, row) {
  return row.on_size_change((size, cx) => {
    // Sizes arrive in window pixels, while the card is laid out before zoom.
    const width = size.width / (Number(settings().zoom) || 1);
    if (Math.abs((rowWidths.get(key) ?? 0) - width) <= 1) return;
    rowWidths.set(key, width);
    cx.notify();
  });
}

// The pointer crosses rows on its way elsewhere, so a row's large card waits longer than a control's hint.
export const ROW_DETAILS_DELAY = 1000;

/**
 * Details of a whole row: the card starts at the row's left edge and stops at its right one. A long list that knows which
 * row the pointer is on says so with `near`, and the other cards stay empty. Herdr stops a render after 50 ms.
 */
export function rowDetails(t, id, row, text, fit = id, slot = null, near = true) {
  if (t?.glass_side && t.glass_rim && text) measureRow(fit, row);
  return hoverDetails(t, id, row, text, "top_left", slot, fit, ROW_DETAILS_DELAY, near);
}

// A control's hint stays small: its name, and below it in small print what else there is to know.
function hintBody(t, id, text, limit) {
  const [title, ...lines] = text.split("\n"), more = lines.join("\n").trimStart();
  // A side panel can be as narrow as 280.
  return v_flex().px(9).py(5).gap(1).max_w(Math.min(text.length > 120 ? t.hints ? 264 : 316 : 232, limit)).min_w(0).rounded(8).shadow_lg()
    .bg((t.popover || t.background).slice(0, 7)).border_1().border_color(glow(t, "18")).text_color(t.foreground).text_size(TYPE.sm)
    .line_height("16px").whitespace_normal()
    .when(text.length > 240, el => el.id(id + "-text").max_h(310).overflow_y_scroll())
    .child(more ? div().min_w(0).child(title) : title)
    .when(Boolean(more), el => el.child(div().min_w(0).text_color(t.dim).text_size(TYPE.xs).line_height("15px").child(more)));
}

function hoverBody(t, id, text, limit = Infinity, small = false) {
  // A row may bring a drawing of its own. Its lines are cut to the card, so the card needs a width.
  if (typeof text === "object") return popoverSurface(t, v_flex().w(Math.min(364, limit)).min_w(0)).text_color(t.foreground).text_size(TYPE.md).child(text);
  const [title, ...lines] = String(text).split("\n");
  if (small || !lines.length) return hintBody(t, id, String(text), limit);
  // Only the text scrolls. The light would leave the card's edge with it.
  return popoverSurface(t, v_flex().max_w(Math.min(364, limit)).max_h(350).min_w(0))
    .text_color(t.foreground).text_size(TYPE.md).whitespace_normal()
    .child(v_flex().id(id + "-details").min_w(0).min_h(0).px(13).py(11).gap(5).overflow_y_scroll()
      .child(div().min_w(0).font_semibold().line_height("18px").child(title))
      .child(div().min_w(0).text_color(t.muted).text_size(TYPE.sm)
        .line_height("17px").child(lines.join("\n").trimStart())));
}

// Native hints take only text. Use the same trigger and accessible name in both themes.
// `fit` names the measured row the card must not outgrow. Without one it keeps its full width,
// which the collapsed rail needs because its icons have no text of their own.
export function hoverDetails(t, id, trigger, text, anchor = "top_left", slot = null, fit = null, delay = 500, near = true, small = false) {
  if (text == null) return trigger;
  if (!t?.glass_side || !t.glass_rim) return trigger.tooltip(text);
  if (!text) return trigger;
  if (slot) trigger.w_full();
  const key = "workspace-hover-" + id;
  const card = HoverCard.new(key).anchor(anchor).open_delay(delay).close_delay(70)
    .trigger(trigger).content(near ? hoverBody(t, key, text, rowWidths.get(fit), small) : div());
  return slot ? slot.child(card) : card;
}

// The toolbar installer only creates private copies for recognized host templates.
export async function hasCompanion(name) {
  try {
    const root = appHome() + "/mods/agent-workspace-" + name;
    const manifest = JSON.parse(await readTextFile(root + "/mod.json"));
    return manifest?.title === "Agent Workspace " + name && Boolean(await readTextFile(root + "/main.js"));
  } catch { return false; }
}
