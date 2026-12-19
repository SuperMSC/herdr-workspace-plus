// Review order: the files of a diff list in the order the list draws them.
import { fileTree } from "./git-model.js";
import { reviewFileKey } from "./review-model.js";

/** Files of each section, in list order. Tree mode orders like the tree, ignoring folded folders. */
export function reviewOrder(files, sections, listMode = "tree") {
  const ordered = [];
  for (const section of sections) {
    const group = files.filter(file => (file.group ?? file.section) === section);
    ordered.push(...(listMode === "tree" ? fileTree(group).filter(row => !row.directory) : group));
  }
  return ordered;
}

/** How many of `ordered` are viewed. */
export function viewedProgress(ordered, viewed) {
  let count = 0;
  for (const file of ordered) if (viewed(file)) count++;
  return { viewed: count, total: ordered.length };
}

/**
 * The next file after `current` that is not viewed, wrapping to the top; the current file is
 * never returned. Without a current file, the first unviewed one. Null when every other file is viewed.
 */
export function nextUnviewed(ordered, current, viewed) {
  const key = current ? reviewFileKey(current) : null;
  const at = key === null ? -1 : ordered.findIndex(file => reviewFileKey(file) === key);
  for (let step = 1; step <= ordered.length; step++) {
    const file = ordered[(at + step + ordered.length) % ordered.length];
    if (key !== null && reviewFileKey(file) === key) continue;
    if (!viewed(file)) return file;
  }
  return null;
}
