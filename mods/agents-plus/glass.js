// Glass layouts paint each card once, on the layout node, and set glass_side and glass_rim as extra
// theme colors. A mod filling the same card again would darken it and square off its corners.
import { div, svg, image, PathBuilder, Background } from "gpui-kit";
import { TYPE } from "./type-scale.js";
import { HoverCard, h_flex, v_flex } from "gpui-base";
import { openOverlay as showOverlay, theme, settings, spaces, panes, appHome, readTextFile, layout, layoutOptions, checking, props } from "herdr";

/** A card's own fill: the theme background, or nothing where the layout already painted the glass. */
export const cardFill = t => t.glass_side ? "#00000000" : t.background;

/** Whether the lists lie on cards of their own. A fill nobody can see leaves them on the window's glass, without an edge. */
export const hasCards = t => !/^#[\da-f]{6}00$/i.test(t.glass_side ?? "");

/** The color of the line under a panel's header. Lists on the window's own glass have no edges, so theirs cannot be seen. */
export const headerRule = t => hasCards(t) ? t.border : "#00000000";

/** Whether the layout has the pack's glass look. */
export const onGlass = t => Boolean(t.glass_side && t.glass_rim);

export const tint = (color, alpha) => color.slice(0, 7) + alpha;

/** The whole labelled row handles the change. Draw the same track at any zoom and in any palette. */
export function switchTrack(t, on) {
  return h_flex().w(36).h(20).flex_none().p(2).rounded(10).items_center()
    .bg(on ? t.accent : t.border).when(on, el => el.justify_end())
    .child(div().size(16).flex_none().rounded(8).bg(on ? t.accent_foreground : t.muted));
}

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
    "bottom left": () => path().move_to(at(0.5), "0%").cubic_bezier_to("100%", at(far), at(0.5), at(bend), at(r - bend), at(far)),
    "bottom right": () => path().move_to(at(far), "0%").cubic_bezier_to("0%", at(far), at(far), at(bend), at(bend), at(far)),
  })[place]().build());
  return div().absolute().size(r).child(globalThis.window.paint_path(arcs.get(key), color).absolute().top(0).left(0).size_full());
}

/**
 * Light falling on a whole glass card from an upper corner: the light runs out along both of its sides,
 * and the far corner returns some of it. `r` is the corner radius of the line, one less inside a 1px border.
 */
export function edges(t, r = 13, right = false) {
  const near = t.glass_rim, far = tint(near, Math.round(parseInt(near.slice(7) || "ff", 16) * 0.45).toString(16).padStart(2, "0"));
  const clear = tint(near, "00"), side = () => div().absolute().top(r).bottom(r).w(1), end = () => div().absolute().left(r).right(r).h(1);
  const start = right ? "right" : "left", finish = right ? "left" : "right", across = right ? 270 : 90;
  return div().absolute().top(0).left(0).size_full()
    .child(corner(r, "top " + start, near).top(0)[start](0))
    .child(end().top(0).child(strip(across, near, clear).top(0)[start](0).h_full().w("75%")))
    .child(side()[start](0).child(strip(180, near, clear).top(0).left(0).w_full().h("42%")))
    .child(corner(r, "bottom " + finish, far).bottom(0)[finish](0))
    .child(end().bottom(0).child(strip(across, clear, far).top(0)[finish](0).h_full().w("50%")))
    .child(side()[finish](0).child(strip(180, clear, far).bottom(0).left(0).w_full().h("30%")));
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
function light(t, height, r = 14, alpha = "16") {
  const arc = height === 168 || r < 14 ? 3 : 6, key = arc + "," + r;
  if (!sheens.has(key)) sheens.set(key, PathBuilder.fill().move_to(0, r).curve_to(arc + "%", 0, 0, 0)
    .line_to(100 - arc + "%", 0).curve_to("100%", r, "100%", 0).line_to("100%", "100%").line_to(0, "100%").close().build());
  const accent = t.accent || t.glass_rim;
  const wash = Background.linear_gradient(180, tint(accent, alpha), tint(accent, "00"));
  return div().absolute().top(0).left(0).right(0).h(height).max_h("100%")
    .child(globalThis.window.paint_path(sheens.get(key), wash).absolute().top(0).left(0).size_full());
}

// Herdr cannot blur what is behind a card. But on frosted glass that is little more than the pack's own picture, under the
// lists as well as under the terminals. So what floats there takes the picture's color at its place in the window, and
// looks like a thicker piece of the same glass. This is `deep-blue.jpg` in 12 by 7 averages. Nothing in it is smaller than that.
const PICTURE = [
  "1732541226420e1d330d1a2c0b17270b14230b14230b15240c17290e1b2f12243d173051",
  "1328440f20370d1a2d0c18290b16260b15240b14240b15250c17280d192b0f1f35142945",
  "0e1c2e0d192b0c17280b16260b15240b14230b14230b14240b16260c17280d1a2c101f33",
  "0a141f0b15230b15260b15240b14230b14230b14230b14230b15250b16260b16250c1724",
  "0a131f0b14220b15250b14240b14230b14230b15240b15250b16260b16270b16260b1623",
  "0c192a0b17270b16270b15250b15250b16260b17280c18290c192b0d192c0e1c300f1f34",
  "0d1b2d0c18280b16260b15240b16250d18290e1b2d101e3212213713233a172b451b3250",
];

// Match the alpha mask in frost-background.mjs after scaling the picture to cover
// the viewport. Keep the tint bounded so even 100% leaves labels readable.
function transmission(u, v, level) {
  const ramp = (value, start, end) => {
    const t = Math.min(1, Math.max(0, (Math.min(value, 1 - value) - start) / (end - start)));
    return t * t * (3 - 2 * t);
  };
  const local = level * (1 - ramp(u, .06, .2) * (.06 + .54 * ramp(v, 0, .19)));
  return .76 * local / (local + 14);
}

/** Approximate the local diffuse light without reading the desktop or sampling terminal text. */
function glassAt(x, y, { width, height, level, illumination = 1 }) {
  const scale = Math.max(width / 16, height / 9), within = (value, most) => Math.min(Math.max(value, 0), most);
  const u = (x - width / 2) / (16 * scale) + .5, v = (y - height / 2) / (9 * scale) + .5;
  const column = within(u * 12 - .5, 11), row = within(v * 7 - .5, 6), trace = transmission(u, v, level) * illumination;
  const left = Math.min(Math.floor(column), 10), top = Math.min(Math.floor(row), 5), a = column - left, b = row - top;
  const part = (r, c, i) => parseInt(PICTURE[r].slice(c * 6 + i * 2, c * 6 + i * 2 + 2), 16);
  return [0, 1, 2].map(i => ((part(top, left, i) * (1 - a) + part(top, left + 1, i) * a) * (1 - b)
    + (part(top + 1, left, i) * (1 - a) + part(top + 1, left + 1, i) * a) * b) * (1 - .45 * trace) + 61 * trace);
}
const hex = color => "#" + color.map(value => Math.round(Math.min(Math.max(value, 0), 255)).toString(16).padStart(2, "0")).join("");
const zoomed = ({ width, height }) => { const zoom = Number(settings().zoom) || 1; return { width: width * zoom, height: height * zoom }; };

// Every row and control asks, and the answer means reading the whole layout. One answer serves a whole render.
let known = { at: -Infinity };
/** The size of the window and how much of what is behind it shows, or null where the pack's picture is not behind everything. */
function glassArea(t) {
  const now = Date.now();
  if (Math.abs(now - known.at) > 200) known = { at: now, area: measureGlass(t) };
  return known.area;
}
function measureGlass(t) {
  const size = globalThis.window?.viewport_size?.(), root = onGlass(t) && !hasCards(t) && size ? layout() : null;
  if (!root) return null;
  const image = root.background?.image ?? "";
  const custom = /^data\/agent-workspace-glass\/deep-blue-([1-9]\d?|100)\.webp$/.exec(image);
  if (image && !custom && !/^mods\/files-plus\/glass\/deep-blue(?:\.jpg|-(?:clear|soft)\.webp)$/.test(image)) return null;
  // An old layout still chooses its picture via Settings. New ones name it directly.
  const preset = layoutOptions().frosted;
  const level = custom ? Number(custom[1]) : preset === "off" ? 0 : preset === "clear" ? 16 : preset === "soft" ? 8
    : image.endsWith("-clear.webp") ? 16 : image.endsWith("-soft.webp") ? 8 : 0;
  return { ...size, level };
}

// `openOverlay` tells a menu where it lies. Those of the terminals, the tab bar and the machines are opened by others, so they
// give their size and go by the pointer when they are first drawn. Other dialogs open in the middle.
let own = {};
function menuPlace(size = null) {
  const { overlay, workspaceAt } = props() ?? {};
  if (size && overlay && own.overlay !== overlay) own = { overlay, at: placeOf(size) };
  const at = size || !workspaceAt ? overlay && own.overlay === overlay ? own.at : null : workspaceAt;
  return at && size ? { ...at, ...zoomed(size) } : at;
}
/** The fill of a card that lies there: its color, and how that changes from one edge to the other. */
function glassOver(area, { x, y, width, height }) {
  const zoom = Number(settings().zoom) || 1;
  const [nw, ne, sw, se] = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([x, y]) => glassAt(x, y, area));
  const across = nw.map((v, i) => (ne[i] + se[i] - v - sw[i]) / 2), down = nw.map((v, i) => (sw[i] + se[i] - v - ne[i]) / 2);
  const sum = color => color.reduce((all, v) => all + v, 0), angle = Math.atan2(sum(across), -sum(down)), center = nw.map((v, i) => (v + ne[i] + sw[i] + se[i]) / 4);
  const half = across.map((v, i) => (v * Math.sin(angle) - down[i] * Math.cos(angle)) / 2);
  return { fill: hex(center), from: hex(center.map((v, i) => v - half[i])), to: hex(center.map((v, i) => v + half[i])),
    angle: (Math.round(angle * 180 / Math.PI) + 360) % 360, right: x + width / 2 > area.width / 2, width: width / zoom, height: height / zoom };
}
// Menus and notifications sit against the undimmed window. Reduce the simulated
// daylight and highlights together, keeping the original picture, rim and text.
const reducedLight = area => area && { ...area, illumination: .25 };
function menuGlass(area, size) {
  const at = area && menuPlace(size);
  return at ? glassOver(area, at) : null;
}

const centerColor = area => hex(glassAt(area.width / 2, area.height / 2, area));
/** Hints within an overlay take its colour wherever the pointer goes. */
function floating(t, point) {
  const area = glassArea(t);
  if (!area) return t;
  const { overlay, workspaceFrame } = props() ?? {};
  if (!overlay) return { ...t, float: hex(glassAt(...point(area, Number(settings().zoom) || 1), area)) };
  const menu = reducedLight(area);
  return { ...t, float: menuGlass(menu)?.fill ?? centerColor(workspaceFrame === "popup" ? menu : area) };
}

const sheets = new Map();
/** A card's rounded shape. Every point is a share of its box, so it is made for the size the card opens with. */
function sheet(width, height, r) {
  const key = [width, height, r].map(Math.round).join(), px = (value, most) => (value / most * 100).toFixed(2) + "%";
  const x = value => px(value, width), y = value => px(value, height), bend = r * (1 - BEND);
  if (sheets.size > 200) sheets.clear();
  if (!sheets.has(key)) sheets.set(key, PathBuilder.fill().move_to(x(r), "0%").line_to(x(width - r), "0%").cubic_bezier_to("100%", y(r), x(width - bend), "0%", "100%", y(bend))
    .line_to("100%", y(height - r)).cubic_bezier_to(x(width - r), "100%", "100%", y(height - bend), x(width - bend), "100%").line_to(x(r), "100%")
    .cubic_bezier_to("0%", y(height - r), x(bend), "100%", "0%", y(height - bend)).line_to("0%", y(r)).cubic_bezier_to(x(r), "0%", "0%", y(bend), x(bend), "0%").close().build());
  return sheets.get(key);
}

// Paint the local colour first, then reflect the theme accent from the nearest
// side. Both layers use the same contour so no light escapes at the corners.
function reflection(t, el, glass, r, alpha) {
  const shape = sheet(glass.width, glass.height, r);
  const layer = (angle, from, to) => globalThis.window.paint_path(shape, Background.linear_gradient(angle, from, to))
    .absolute().top(0).left(0).size_full();
  const accent = t.accent || t.glass_rim;
  return el.child(layer(glass.angle, glass.from, glass.to))
    .child(layer(glass.right ? 222 : 138, tint(accent, alpha), tint(accent, "00")));
}

// On a bright patch the two highlights can add up to 32% accent. Reduce
// both before they wash out a shortcut or the second line of a menu row.
function shine(t, glass) {
  const brightness = color => [1, 3, 5].reduce((sum, i, j) => sum + parseInt(color.slice(i, i + 2), 16) * [.21, .72, .07][j], 0);
  const base = Math.max(brightness(glass.from), brightness(glass.to));
  const lift = brightness(t.accent || t.glass_rim) - base;
  return Math.min(1, Math.max(0, (82 - base) / Math.max(1, .32 * lift)));
}

// Keep underlying text out of the card, even at maximum window transparency.
// Native terminal menus and notifications already have a frame, even on a glass layout.
function floatingCard(t, body, { dialog = false, framed = false, glass, area = glassArea(t) }) {
  const r = framed ? 7 : 14;
  const strength = (area?.illumination ?? 1) * (glass ? shine(t, glass) : 1);
  const highlight = max => Math.round(strength * max).toString(16).padStart(2, "0");
  const wash = highlight(glass ? 34 : area ? 56 : 22);
  body.relative().rounded(r).bg(glass?.fill || t.float || (area ? centerColor(area) : t.background.slice(0, 7)));
  if (!framed) body.shadow_xl();
  return body.when(Boolean(globalThis.window?.paint_path), el => el
    .when(Boolean(glass), el => reflection(t, el, glass, r, highlight(52)))
    .child(light(t, dialog ? 168 : 100, r, wash))
    .when(!framed && Boolean(area), el => el.child(ring(t, r, "21")).child(edges({ glass_rim: glow(t, "62") }, r, glass?.right)))
    .when(!framed && !area, el => crown(t, el.child(ring(t, r, "18")), r, "38")));
}

// The frame choice belongs to the opener. Never remove Herdr's frame from a
// foreign mod, an ordinary layout, or a floating window.
export function openOverlay(spec) {
  const t = theme();
  if (!t.glass_side || !t.glass_rim || spec.frame || !["dialog", "popup"].includes(spec.kind) ||
      !["files-plus", "sessions-plus", "project-spaces", "agents-plus"].includes(spec.mod)) return showOverlay(spec);
  const area = glassArea(t);
  const place = spec.kind === "popup" && area && (!props()?.overlay || menuPlace()) ? { workspaceAt: placeOf(spec) } : {};
  if (spec.kind === "dialog" && area && spec.width > 1 && spec.height > 1)
    place.workspaceSize = { width: spec.width, height: spec.height };
  return showOverlay({ ...spec, frame: "none", props: { ...spec.props, ...place, workspaceFrame: spec.kind } });
}

/** Where a menu will lie. Herdr opens it at the pointer unless told otherwise, and moves it back into the window. */
function placeOf({ at, width, height }) {
  const window = globalThis.window, size = window?.viewport_size?.(), point = at?.x === undefined ? window?.mouse_position?.() : at;
  if (!size || !point) return null;
  return inside(size, { ...point, ...zoomed({ width, height }) });
}
const inside = (size, { x, y, width, height }) => ({ x: Math.max(0, Math.min(x, size.width - width)), y: Math.max(0, Math.min(y, size.height - height)), width, height });

/**
 * The theme for what a panel opens: a list under its head lies on the `"left"` or `"right"` of the window, or in the
 * `"middle"`. What a row or a control shows takes its color from the pointer instead.
 */
export const onSide = (t, side) => floating(t, ({ width }, zoom) => [side === "left" ? 134 * zoom : side === "right" ? width - 184 * zoom : width / 2, 150 * zoom]);

/** The theme for a card above the footer, whose middle is `x` from the window's left edge, or from its right one if negative. */
export const aboveFooter = (t, x) => floating(t, ({ width, height }, zoom) => [x < 0 ? width + x * zoom : x * zoom, height - 220 * zoom]);

// The card of a row or a control opens beside the pointer. A long list asks for every row, so the last answer is kept.
let pointed = {};
function atPointer(t) {
  const at = globalThis.window?.mouse_position?.();
  if (!at) return t;
  const { x, y } = at, overlay = props()?.overlay;
  if (pointed.t !== t || pointed.x !== x || pointed.y !== y || pointed.overlay !== overlay) pointed = { t, x, y, overlay, theme: floating(t, () => [x, y]) };
  return pointed.theme;
}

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
  const area = glassArea(t), size = p.workspaceSize && zoomed(p.workspaceSize);
  const glass = area && size && glassOver(area, { ...size, x: (area.width - size.width) / 2, y: (area.height - size.height) / 2 });
  // Paint behind the existing root, preserving focus and all child scroll indexes.
  return floatingCard(t, div().size_full().min_h(0).min_w(0), { dialog: true, glass, area }).child(body.bg("#00000000"));
}

/** `size` is that of a menu which nobody tells its place: see `menuPlace`. */
export function menuSurface(t, body, framed = false, size = null) {
  if (!t.glass_side || !t.glass_rim) return body.bg(t.popover || t.surface);
  const area = reducedLight(glassArea(t));
  return floatingCard(t, body, { framed, glass: menuGlass(area, size), area }).p(5);
}

export function popoverSurface(t, body, radius = 8, fill = t.popover || t.surface, glass = null) {
  if (!t.glass_side || !t.glass_rim) return body.border_1().border_color(t.border).rounded(radius).bg(fill);
  return floatingCard(t, body, { glass });
}

/** Herdr draws the toast's outer border and shadow. Follow its inside corners, even for auto-height text. */
export function toastSurface(t, body) {
  if (!onGlass(t)) return body.rounded(7).bg(t.popover || t.surface);
  const area = reducedLight(glassArea(t)), zoom = Number(settings().zoom) || 1;
  const float = area && hex(glassAt(area.width - 186 * zoom, area.height - 51 * zoom, area));
  return floatingCard(float ? { ...t, float } : t, body, { framed: true, area });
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
export function hoverHint(t, id, trigger, text, slot = null, anchor = "top_center") {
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
  return v_flex().px(9).py(5).gap(1).max_w(Math.min(text.length > 120 ? 316 : 232, limit)).min_w(0).rounded(8).shadow_lg()
    .bg((t.float || t.popover || t.background).slice(0, 7)).border_1().border_color(glow(t, "18")).text_color(t.foreground).text_size(TYPE.sm)
    .line_height("16px").whitespace_normal()
    .when(text.length > 240, el => el.id(id + "-text").max_h(310).overflow_y_scroll())
    .child(more ? div().min_w(0).child(title) : title)
    .when(Boolean(more), el => el.child(div().min_w(0).text_color(t.dim).text_size(TYPE.xs).line_height("15px").child(more)));
}

// A details card is as high as its text, which is known once it has been drawn. Until then it has a single color. It stays
// open while the pointer moves onto it, so it keeps the place it opened at. Far from there it is another opening.
const cards = new Map();
function detailsCard(t, id, body) {
  const area = glassArea(t), at = globalThis.window?.mouse_position?.();
  if (!area || !at || props()?.overlay) return popoverSurface(t, body);
  const here = (card, { y }) => card && Math.abs(card.y - y) <= 400 ? card : null, card = here(cards.get(id), at);
  body.id(id + "-card").on_size_change(({ width, height }, cx) => {
    const now = globalThis.window.mouse_position(), known = here(cards.get(id), now);
    if (known && Math.abs(known.width - width) <= 1 && Math.abs(known.height - height) <= 1) return;
    if (cards.size > 200) cards.clear();
    cards.set(id, { x: known?.x ?? now.x, y: known?.y ?? now.y, width, height }); cx.notify();
  });
  return popoverSurface(t, body, undefined, undefined, card && glassOver(area, inside(area, { ...card, x: card.x - card.width / 2, y: card.y + 16 })));
}

function hoverBody(t, id, text, limit = Infinity, small = false) {
  // A row may bring a drawing of its own. Its lines are cut to the card, so the card needs a width.
  if (typeof text === "object") return detailsCard(t, id, v_flex().w(Math.min(364, limit)).min_w(0)).text_color(t.foreground).text_size(TYPE.md).child(text);
  const [title, ...lines] = String(text).split("\n");
  if (small || !lines.length) return hintBody(t, id, String(text), limit);
  // Only the text scrolls. The light would leave the card's edge with it.
  return detailsCard(t, id, v_flex().max_w(Math.min(364, limit)).max_h(350).min_w(0))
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
    .trigger(trigger).content(near ? hoverBody(atPointer(t), key, text, rowWidths.get(fit), small) : div());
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
