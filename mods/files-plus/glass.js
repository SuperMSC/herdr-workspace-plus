// Glass layouts paint each card once, on the layout node, and set glass_side and glass_rim as extra
// theme colors. A mod filling the same card again would darken it and square off its corners.
import { div, PathBuilder, Background } from "gpui-kit";
import { TYPE } from "./type-scale.js";
import { HoverCard, v_flex } from "gpui-base";
import { openOverlay as showOverlay, theme, settings, spaces, panes, appHome, readTextFile, layout, layoutOptions } from "herdr";

/** A card's own fill: the theme background, or nothing where the layout already painted the glass. */
export const cardFill = t => t.glass_side ? "#00000000" : t.background;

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
const arcs = new Map();
function corner(r, last, color) {
  const key = r + (last ? "b" : "a"), far = r - 0.5, bend = 0.5523 * far, at = px => (px / r * 100).toFixed(2) + "%";
  if (!arcs.has(key)) arcs.set(key, (last
    ? PathBuilder.stroke(1).move_to(at(far), "0%").cubic_bezier_to("0%", at(far), at(far), at(bend), at(bend), at(far))
    : PathBuilder.stroke(1).move_to(at(0.5), "100%").cubic_bezier_to("100%", at(0.5), at(0.5), at(r - bend), at(r - bend), at(0.5))).build());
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
    .child(corner(r, false, near).top(0).left(0))
    .child(end().top(0).child(strip(90, near, clear).top(0).left(0).h_full().w("75%")))
    .child(side().left(0).child(strip(180, near, clear).top(0).left(0).w_full().h("42%")))
    .child(corner(r, true, far).bottom(0).right(0))
    .child(end().bottom(0).child(strip(90, clear, far).top(0).right(0).h_full().w("50%")))
    .child(side().right(0).child(strip(180, clear, far).bottom(0).left(0).w_full().h("30%")));
}

/** The light on the right panel's card, whose corners a layout may round differently. */
export function panelEdges(t) {
  const radius = layout()?.options?.pane_gaps?.set?.[layoutOptions().pane_gaps]?.panel?.radius;
  return edges(t, Math.max(1, (Number.isFinite(radius) ? radius : 14) - 1));
}

// GPUI clips children to a rectangle. Round the light itself so it cannot
// paint little square corners outside the card.
const sheens = new Map();
function light(t, height) {
  const arc = height === 168 ? 3 : 6;
  if (!sheens.has(arc)) sheens.set(arc, PathBuilder.fill().move_to(0, 14).curve_to(arc + "%", 0, 0, 0)
    .line_to(100 - arc + "%", 0).curve_to("100%", 14, "100%", 0).line_to("100%", "100%").line_to(0, "100%").close().build());
  const accent = t.accent || t.glass_rim;
  const glow = Background.linear_gradient(180, tint(accent, "26"), tint(accent, "00"));
  return div().absolute().top(0).left(0).right(0).h(height).max_h("100%")
    .child(globalThis.window.paint_path(sheens.get(arc), glow).absolute().top(0).left(0).size_full());
}

// Floating cards use a denser tint than the sidebar so terminal text stays behind them. They are as dark as the
// terminals they cover, where a shadow hardly shows, so a thin ring marks their edge.
// A native terminal menu already has a frame, even on a glass layout.
function floatingCard(t, body, dialog, framed) {
  body.relative().rounded(framed ? 7 : 14).bg(tint(t.background, dialog ? "f9" : "f5"));
  if (!framed) body.shadow_xl();
  return body.when(Boolean(globalThis.window?.paint_path), el => el.child(light(t, dialog ? 168 : 100))
    .when(!framed, el => el.child(div().absolute().top(0).left(0).size_full().rounded(14).border_1().border_color(tint(t.glass_rim, "24")))
      .child(edges(t, 14))));
}

// The frame choice belongs to the opener. Never remove Herdr's frame from a
// foreign mod, an ordinary layout, or a floating window.
export function openOverlay(spec) {
  const t = theme();
  if (!t.glass_side || !t.glass_rim || spec.frame || !["dialog", "popup"].includes(spec.kind) ||
      !["files-plus", "sessions-plus", "project-spaces", "agents-plus"].includes(spec.mod)) return showOverlay(spec);
  return showOverlay({ ...spec, frame: "none", props: { ...spec.props, workspaceFrame: spec.kind } });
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

// Keep every row the same width and show selection with a single soft fill.
// A disabled command has neither pointer feedback nor a keyboard highlight.
export function menuRow(t, row, selected, disabled = false, danger = false) {
  if (!t.glass_side) {
    return row.rounded(7).when(!disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
      .when(selected && !disabled, el => el.bg(t.selected));
  }
  const tone = (danger ? t.ansi1 : t.accent) || t.glass_rim || t.glass_side;
  row.rounded(8);
  if (disabled) return row.cursor_default();
  row.cursor_pointer();
  if (selected) return row.bg(tint(tone, "2b")).font_medium();
  return row.hover(s => s.bg(danger ? tint(tone, "1c") : t.hover));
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
  return hoverDetails(t, "hint-" + id, trigger, text, anchor, slot, anchor === "top_right" ? "row" : null);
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

/** Details of a whole row: the card starts at the row's left edge and stops at its right one. */
export function rowDetails(t, id, row, text, fit = id, slot = null) {
  if (t?.glass_side && t.glass_rim && text) measureRow(fit, row);
  return hoverDetails(t, id, row, text, "top_left", slot, fit, ROW_DETAILS_DELAY);
}

function hoverBody(t, id, text, limit = Infinity) {
  const [title, ...lines] = String(text).split("\n");
  if (!lines.length) {
    return div().px(9).py(5).max_w(Math.min(316, limit)).min_w(0).rounded(8).shadow_lg()
      .bg(tint(t.popover || t.background, "fb")).text_color(t.foreground).text_size(TYPE.sm)
      .line_height("17px").whitespace_normal()
      .when(title.length > 240, el => el.id(id + "-text").max_h(310).overflow_y_scroll())
      .child(title);
  }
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
export function hoverDetails(t, id, trigger, text, anchor = "top_left", slot = null, fit = null, delay = 500) {
  if (text == null) return trigger;
  if (!t?.glass_side || !t.glass_rim) return trigger.tooltip(text);
  if (!text) return trigger;
  if (slot) trigger.w_full();
  const key = "workspace-hover-" + id;
  const card = HoverCard.new(key).anchor(anchor).open_delay(delay).close_delay(70)
    .trigger(trigger).content(hoverBody(t, key, text, rowWidths.get(fit)));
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
