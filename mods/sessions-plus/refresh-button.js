import { hoverHint } from "./glass.js";
import { div, svg } from "gpui-kit";

// Herdr resolves imports within each mod. Keep both copies in sync.
export function refreshButton(t, id, label, action, { loading = false, disabled = false, hint = "" } = {}) {
  const blocked = Boolean(loading || disabled);
  const title = loading ? label + "…" : label;
  return hoverHint(t, id, div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(4)
    .text_color(loading ? t.accent : disabled ? t.dim : t.muted).accessibility_label(label).disabled(blocked)
    .when(!blocked, el => el.cursor_pointer().hover(h => h.bg(t.hover).text_color(t.foreground)))
    .on_click((_event, cx) => { cx.stop_propagation(); if (!blocked) action(cx); })
    .child(svg("mods/sessions-plus/refresh.svg").id(id + "-icon").size(14).flex_none().when(loading, el => el.spin(850))), hint ? title + "\n" + hint : title);
}
