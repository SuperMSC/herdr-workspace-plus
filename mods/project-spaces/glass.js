// Glass layouts paint each card once, on the layout node, and set glass_side and glass_rim as extra
// theme colors. A mod filling the same card again would darken it and square off its corners.
import { div, PathBuilder, Background } from "gpui-kit";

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
