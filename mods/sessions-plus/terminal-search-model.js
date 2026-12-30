// Text search across local terminals: what to read, what matches, and where a match is on the grid.
// The dialog, its Node helper and the tests share this file. Terminal text is never stored.
import { clip, tail } from "./text-safe.js";

export const TERMINAL_SEARCH = { query: 200, terminals: 60, lines: 2000, hits: 8, key: 400, bytes: 4 * 1024 * 1024, parallel: 6, deadline: 8000, delay: 220 };
const ROWS = 128, SLACK = 64;
const plain = value => String(value ?? "").replace(/[\x00-\x1f\x7f]/g, " ");
const count = value => Number.isSafeInteger(value) && value > 0;

export const searchQuery = value => clip(plain(value).trim(), TERMINAL_SEARCH.query);
/** One ASCII letter matches nearly every line, so it starts no search. */
export const searchable = query => query.length > 1 || /[^\x00-\x7f]/.test(query);
const pattern = query => new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "iu");

/** Local live terminals: the focused one first, then in space and tab order, then those without a tab. */
export function searchTargets({ terminals, panes, spaces, focus }) {
  const places = new Map(), tabs = new Map(), scrolls = new Map();
  spaces.forEach((space, at) => (space.tabs ?? []).forEach((tab, index) => tabs.set(tab.id, { space: space.name, tab: tab.name, order: at * 1000 + index })));
  for (const pane of panes) if (pane.terminal && tabs.has(pane.tab) && !places.has(pane.terminal)) {
    places.set(pane.terminal, tabs.get(pane.tab)); scrolls.set(pane.terminal, pane.scroll);
  }
  const first = focus?.shown || focus?.terminal, order = target => target.address === first ? -1 : target.place?.order ?? Infinity;
  const found = terminals.filter(item => item.state === "live" && typeof item.address === "string" && !item.address.includes("/") && count(item.created_ms)).map(item => ({
    address: item.address, created: item.created_ms, pid: item.foreground?.pid ?? null, shell: item.program?.shell === true, program: item.program ?? null,
    title: clip(plain(item.title || item.name || item.program?.name || item.address).trim(), 160), place: places.get(item.address) ?? null, history: scrolls.get(item.address)?.total > scrolls.get(item.address)?.len }));
  found.sort((a, b) => order(a) === order(b) ? 0 : order(a) - order(b));
  const targets = found.slice(0, TERMINAL_SEARCH.terminals);
  return { targets, left: found.length - targets.length };
}

/**
 * hc reads the history of a full-screen program by scrolling it, which would disturb the agent in it.
 * A shell prompt is not one, and neither is a program whose pane reports scrollback: that is null on the
 * alternate screen. Another program in the foreground by now may be one, so the process must be the same.
 */
export const readsHistory = (target, terminal) => (target.shell === true || target.history === true) && count(target.pid) && terminal.foreground?.pid === target.pid;

/** The newest matching lines first. A line that programs drew again counts once. */
export function searchText(text, query) {
  const lines = String(text ?? "").split("\n"), match = pattern(query), seen = new Set(), hits = [];
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index].trimEnd(), found = match.exec(line);
    if (!found) continue;
    const same = line.trim();
    if (seen.has(same)) continue;
    seen.add(same);
    if (hits.length >= TERMINAL_SEARCH.hits) continue;
    const start = found.index, length = found[0].length;
    hits.push({ line: clip(line, TERMINAL_SEARCH.key), start, fromEnd: lines.length - 1 - index,
      before: tail(plain(clip(line, start)).trimStart(), 48, "…"), match: found[0], after: clip(plain(tail(line, line.length - start - length)), 240, "…") });
  }
  return { hits, total: seen.size };
}

function cellAt(rows, index) {
  let offset = 0;
  for (const { row, cells } of rows) {
    let col = 0;
    for (const cell of cells) {
      offset += (cell.text || " ").length;
      if (offset > index) return { row, col };
      col += cell.wide ? 2 : 1;
    }
  }
  return null;
}

/**
 * Find a matched line again in the terminal's view and return the cells of the match, or null. `read(from, count)`
 * is terminalRows for that terminal. Output may have moved the line since the search, so its text decides, from the
 * newest row it can be on upwards. When a program drew the line differently, one with the same match is close enough.
 */
export async function locateLine(read, hit, pause = async () => {}) {
  const total = read(0, 1)?.total;
  if (!count(total)) return null;
  // Counted in lines, because a long one fills many rows of a narrow pane.
  let end = Math.max(0, total - Math.max(0, hit.fromEnd - SLACK)), left = TERMINAL_SEARCH.lines * 2, rows = [], near = null;
  const check = () => {
    const text = rows.flatMap(({ cells }) => cells.map(cell => cell.text || " ")).join("").trimEnd();
    const exact = clip(text, TERMINAL_SEARCH.key) === hit.line && text.startsWith(hit.match, hit.start), start = exact ? hit.start : near ? -1 : text.indexOf(hit.match);
    if (start < 0) return null;
    const at = cellAt(rows, start), to = cellAt(rows, start + hit.match.length - 1);
    if (!at || !to) return null;
    if (exact) return { at, to };
    near = { at, to };
    return null;
  };
  while (end > 0) {
    const from = Math.max(0, end - ROWS), page = read(from, end - from)?.rows;
    if (!page?.length) return near;
    for (let index = page.length - 1; index >= 0; index--) {
      // A row that does not wrap onto the next one ends the line below it.
      const found = rows.length && !page[index].wrapped ? check() : null;
      if (found) return found;
      if (rows.length && !page[index].wrapped) { rows = []; if (!--left) return near; }
      rows.unshift({ row: from + index, cells: page[index].cells });
    }
    end = from;
    await pause();
  }
  return rows.length && check() || near;
}
