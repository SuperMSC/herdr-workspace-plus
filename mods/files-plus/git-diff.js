import { hoverHint, emptyState } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_virtual_list } from "gpui-base";

// VS Code's diff weights: a line at ~20%, its gutter a little stronger, the changed
// characters at ~40%, and a solid bar at the edge so a change reads at a glance.
const LINE = "33", GUTTER = "47", MARK = "66", BAR = "e6", ROUND = 6;
const tone = (row, t) => row?.kind === "+" ? t.ansi2 : row?.kind === "-" ? t.ansi1 : null;
const number = (value, size) => String(value ?? "").padStart(size);

// Lines that changed together are one block. It is round at its outer corners and flat where red meets green.
const corners = (el, { first, last }, radius = ROUND) => el.when(first, e => e.rounded_t(radius)).when(last, e => e.rounded_b(radius));
const inlineKind = row => row?.kind === "+" || row?.kind === "-" ? "changed" : "";
const cellKind = (row, before) => !row || row.header ? "" : (before ? row.before : row.after) ? inlineKind(before ? row.before : row.after) : "empty";
const endsOf = (kind, previous, next) => ({ first: previous !== kind, last: next !== kind });

// A hunk reads "@@ -380,6 +380,7 @@ SOURCE_DATA": the range dim, the enclosing context brighter.
function header(row, t, active = null) {
  const file = /^diff --git a\/.* b\/(.+)$/.exec(row.text), strip = h_flex().w_full().px(10).h(20).flex_none().items_center().overflow_hidden().rounded(ROUND).border_1();
  if (file) return strip.bg(t.raised).border_color(t.border)
    .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().font_semibold().text_color(t.foreground).child(file[1]));
  const hunk = /^(@@ [^@]* @@)(.*)$/.exec(row.text);
  return strip.gap(8).bg(t.accent + "12").border_color(hunk && active === row.text ? t.accent : "#00000000")
    .child(div().flex_none().text_color(t.dim).child(hunk ? hunk[1] : row.text))
    .when(Boolean(hunk?.[2]?.trim()), e => e.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(hunk[2].trim())));
}

function reviewLine(element, row, side, review, t) {
  const mark = review?.line?.(row, side);
  if (!mark) return element;
  // Item renderers only paint. The virtual list owns all interaction handlers.
  element.cursor_pointer();
  if (mark.selected) element.border_y(1).border_color(t.accent);
  return mark.commented ? element.child(hoverHint(t, `comment-${side}-${row?.old}-${row?.next}`, div().w(12).text_color(t.accent).child("●"),
    "Existing comment on this line · open Review to edit it", div().w(12).h_full().flex_none())) : element;
}

function reviewPress(event) {
  return { modifiers: { shift: Boolean(event?.modifiers?.shift), alt: Boolean(event?.modifiers?.alt) },
    x: event?.local_position?.x, width: event?.bounds?.width };
}

function pickReviewRow(view, rows, request, mode, key, cx, event = null, comment = false) {
  if (view.disposed || view.diffRequest !== request || view.diffMode !== mode) return;
  const prefix = `${request}:${mode}:`;
  if (typeof key !== "string" || !key.startsWith(prefix)) return;
  const index = Number(key.slice(prefix.length));
  if (!Number.isSafeInteger(index) || String(index) !== key.slice(prefix.length) || index < 0 || index >= rows.length) return;
  const press = event ? reviewPress(event) : view.diffReviewPress?.request === request && view.diffReviewPress?.mode === mode ? view.diffReviewPress.event : null;
  view.diffReviewPress = null;
  let row = rows[index], side;
  if (mode === "split") {
    if (row.header) { if (row.header.text?.startsWith("@@ ")) view.selectHunkHeader?.(row.header.text, cx); return; }
    side = Number.isFinite(press?.x) && Number.isFinite(press?.width) && press.width > 0
      ? press.x < press.width / 2 ? "before" : "after" : row.after ? "after" : "before";
    row = row[side];
  } else {
    side = row.kind === "-" || (row.kind === " " && press?.modifiers?.alt) ? "before" : "after";
  }
  if (row?.kind === "@") { view.selectHunkHeader?.(row.text, cx); return; }
  if (!row || ![" ", "+", "-"].includes(row.kind)) return;
  const mark = view.reviewLineState?.(row, side);
  if (!mark?.enabled) return;
  view.selectReviewLine(row, side, { modifiers: press?.modifiers || {} }, cx);
  if (comment) { cx.stop_propagation(); view.addComment(cx); }
}

// The line numbers, in one text because the font is monospaced. Beside a change they carry its bar, which runs the length of
// the block. The rounded corner does not clip what is in it, so the bar keeps clear of it.
function gutter(text, width, t, color, { first, last }) {
  const cell = div().w(width).flex_none().whitespace_nowrap().text_color(color ? t.foreground : t.dim);
  if (!color) return cell.child(text);
  return cell.h_full().relative().bg(color + GUTTER).when(first, e => e.rounded_tl(ROUND)).when(last, e => e.rounded_bl(ROUND))
    .child(corners(div().absolute().left(3).w(3).top(first ? 4 : 0).bottom(last ? 4 : 0).bg(color + BAR), { first, last }, 1.5)).child(text);
}

/** One line of the inline view. `previous` and `next` are the rows around it, which say where its block ends. */
export function inlineDiffRow(row, t, review = null, previous = null, next = null) {
  if (![" ", "+", "-"].includes(row.kind)) return header(row, t, review?.hunk);
  const color = tone(row, t), ends = endsOf("changed", inlineKind(previous), inlineKind(next)), line = h_flex().w_full().h(20).flex_none().line_height("20px");
  if (color) corners(line.bg(color + LINE), ends);
  return reviewLine(line.child(gutter(number(row.old, 5) + number(row.next, 6), 84, t, color, ends)).child(sign(row, color)).child(lineText(row, color)),
    row, row.kind === "-" ? "before" : "after", review, t);
}

const sign = (row, color) => { const cell = div().w(16).flex_none(); return color ? cell.pl(4).text_color(color).child(row.kind) : cell; };

// The line, with its changed span (when paired) on a stronger tint.
function lineText(line, color) {
  if (!line) return div().flex_1();
  const [start, end] = line.mark ?? [];
  if (!color || !Number.isFinite(start)) return div().flex_1().min_w(0).truncate().child(line.text);
  return h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap()
    .when(start > 0, e => e.child(div().flex_none().child(line.text.slice(0, start))))
    .when(end > start, e => e.child(div().flex_none().rounded(3).bg(color + MARK).child(line.text.slice(start, end))))
    .child(div().flex_1().min_w(0).truncate().child(line.text.slice(end)));
}

function splitCell(line, before, t, id, review, ends) {
  const color = tone(line, t), wide = (line?.text.length ?? 0) > 36, cell = h_flex().id(id).flex_1().min_w(0).h_full().overflow_hidden();
  // The half with fewer lines is filled up faintly, so that both halves stay level.
  if (!line) return corners(cell.bg(t.dim + "0f"), ends);
  if (color) corners(cell.bg(color + LINE), ends);
  reviewLine(cell.child(gutter(number(before ? line.old : line.next, 5), 44, t, color, ends)).child(sign(line, color)).child(lineText(line, color)),
    line, before ? "before" : "after", review, t);
  return wide ? hoverHint(t, id, cell, line.text, div().flex_1().min_w(0).h_full()) : cell;
}

/** Both halves share one row, so they cannot drift; each half is exactly half the view. */
export function splitDiffRow(row, t, review = null, previous = null, next = null, index = 0) {
  if (row.header) return header(row.header, t, review?.hunk);
  const cell = (line, before) => splitCell(line, before, t, `split-${index}-${before ? "before" : "after"}`, review,
    endsOf(cellKind(row, before), cellKind(previous, before), cellKind(next, before)));
  return h_flex().w_full().h(20).flex_none().line_height("20px").child(cell(row.before, true)).child(div().w(1).h_full().flex_none().bg(t.border)).child(cell(row.after, false));
}

/** Column titles over the split view, in the same halves as its rows. */
export function splitHeader(counts, t) {
  const title = (label, count, color, sign) => h_flex().flex_1().min_w(0).px(10).gap(6).items_center()
    .child(div().child(label)).when(count > 0, e => e.child(div().text_color(color).child(`${sign}${count}`)));
  return h_flex().h(22).flex_none().pl(6).pr(16).items_center().text_size(TYPE.xs).text_color(t.dim).border_b(1).border_color(t.border)
    .child(title("Before", counts.removed, t.ansi1, "−"))
    .child(div().w(1).h_full().flex_none().bg(t.border))
    .child(title("After", counts.added, t.ansi2, "+"));
}

export function diffView(view, t, font) {
  const side = view.diffMode === "split", rows = side ? view.split : view.rows;
  const request = view.diffRequest, mode = view.diffMode;
  const draw = range => {
    // Read once for every row in sight. The list asks for them again whenever it is laid out.
    const review = { line: view.reviewLines?.(), hunk: view.hunkData?.hunks?.[view.activeHunk]?.header };
    return rows.slice(range.start, range.end).map((row, i) => {
      const at = range.start + i;
      return side ? splitDiffRow(row, t, review, rows[at - 1], rows[at + 1], at) : inlineDiffRow(row, t, review, rows[at - 1], rows[at + 1]);
    });
  };
  // Inline scrolls sideways for long lines; split halves fit the view and truncate (hover shows the line).
  return div().flex_1().min_h(0).relative().pl(6).pr(16).text_size(TYPE.sm)
    .on_mouse_down("left", event => { view.diffReviewPress = { request, mode, event: reviewPress(event) }; })
    .on_size_change((size, cx) => { if (Math.abs((view.diffViewport || 0) - size.width) > 2) { view.diffViewport = size.width; cx.notify(); } })
    .child(div().id("changes-diff-x").size_full().font_family(font).when(!side, e => e.overflow_x_scrollbar())
      .child(div().w_full().when(!side, e => e.min_w(view.diffWidth)).h_full().child(v_virtual_list("changes-diff", rows.length, 20, i => `${request}:${mode}:${i}`, draw)
        .on_item_click((key, cx) => pickReviewRow(view, rows, request, mode, key, cx))
        .on_item_secondary_click((key, event, cx) => pickReviewRow(view, rows, request, mode, key, cx, event, true))
        .track_scroll(view.diffScroll).size_full())))
    .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
    .when(!rows.length, e => e.child(div().absolute().inset_0().text_size(TYPE.md)
      .child(view.diffLoading ? emptyState(t, null, "Loading diff…") : emptyState(t, "mods/workspace-chrome/git-compare.svg", "Select a file to view its diff"))));
}
