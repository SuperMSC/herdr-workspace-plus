// A list that draws only the rows in sight. Herdr stops a render after 50 ms, which a few hundred rows take.
import { div } from "gpui-kit";
import { Scrollbar, v_virtual_list } from "gpui-base";
import { settings } from "herdr";

// Rows drawn during layout cannot have handlers of their own. The list tells which row a press was on, and the box around it where.
let pressed = null, taken = null;
const spot = press => press?.position ? press.position.x + "," + press.position.y : null;

/**
 * `rows` are `{ key, height, draw, click, menu, tail }`. `draw()` returns the row, `height` high and without handlers.
 * `click(cx)` and `menu(press, cx)` answer the two mouse buttons; `tail(cx)` answers a click on the control that takes the
 * last `TAIL` of the row. `menu` of the list itself answers the right button beside the rows.
 */
export const TAIL = 34;
export function rowList(id, rows, { left = 5, right = 16, pad = 5, menu = null } = {}) {
  const all = [{ key: "list-start", height: pad }, ...rows, { key: "list-end", height: pad }], find = key => rows.find(row => row.key === key);
  return div().flex_1().min_h(0).min_w(0).relative().pl(left).pr(right)
    .on_mouse_down("left", press => { pressed = press; })
    .on_mouse_down("right", (press, cx) => {
      const done = taken && spot(press) === taken.spot && Date.now() - taken.time < 100; taken = null;
      if (!done) menu?.(press, cx);
    })
    .child(v_virtual_list(id, all.length, all.map(row => row.height), index => all[index].key,
      range => all.slice(range.start, range.end).map(row => row.draw ? row.draw() : div().w_full().h(row.height)))
      .on_item_click((key, cx) => {
        const row = find(key), box = pressed?.bounds, zoom = Number(settings().zoom) || 1;
        const end = box && pressed.position.x >= box.x + box.width - (right + TAIL) * zoom;
        pressed = null;
        if (end && row?.tail) row.tail(cx); else row?.click?.(cx);
      })
      .on_item_secondary_click((key, press, cx) => {
        const row = find(key);
        // The same press reaches the box around the list next.
        if (row?.menu) { taken = { spot: spot(press), time: Date.now() }; row.menu(press, cx); }
      })
      .size_full())
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}
