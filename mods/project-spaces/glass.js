// Glass layouts paint each card once, on the layout node, and set glass_side and glass_rim as extra
// theme colors. A mod filling the same card again would darken it and square off its corners.
import { div, PathBuilder, Background } from "gpui-kit";
import { openOverlay as showOverlay, theme } from "herdr";

/** A card's own fill: the theme background, or nothing where the layout already painted the glass. */
export const cardFill = t => t.glass_side ? "#00000000" : t.background;

let bar; // One rectangle for every strip, drawn like the overflow fade in Herdr's tab bar.
/** The lit top edge of a glass card, brightest a third of the way in and gone before the corners. */
export function rim(t, inset = 14) {
  bar ??= PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
  const light = t.glass_rim, clear = light.slice(0, 7) + "00";
  const strip = (from, to) => globalThis.window.paint_path(bar, Background.linear_gradient(90, from, to)).absolute().top(0).h_full();
  return div().absolute().top(0).left(inset).right(inset).h(1)
    .child(strip(clear, light).left(0).w("35%")).child(strip(light, clear).left("35%").w("65%"));
}

// Floating cards use a denser tint than the sidebar so terminal text stays behind
// them. A native terminal menu already has a frame, even on a glass layout.
function tint(color, alpha) {
  return color.slice(0, 7) + alpha;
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

function floatingCard(t, body, dialog, framed) {
  body.relative().rounded(framed ? 7 : 14).bg(tint(t.background, dialog ? "f9" : "f5"));
  if (!framed) body.shadow_xl();
  return body.when(Boolean(globalThis.window?.paint_path), el => el.child(light(t, dialog ? 168 : 100)));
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
