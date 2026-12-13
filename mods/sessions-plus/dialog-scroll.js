// Herdr paints the native bar on a wrapper around the scrollable element.
// Extend its parent to the edge. Keep the gutter inside the scrolling list.
export function dialogScroll(frame, content, rightInset = 14) {
  return frame.mr(-rightInset).child(content.overflow_y_scrollbar().pr(16));
}
