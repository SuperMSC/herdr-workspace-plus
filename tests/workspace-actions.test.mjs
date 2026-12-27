import { test } from "node:test";
import { protectsTab, TAB_PINS } from "../mods/sessions-plus/tab-actions-model.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { uiFunction } from "./helpers/ui-function.mjs";
import { workspaceKeys } from "../configure-launcher.mjs";
import { VisitHistory, closePlan, markedAgents, reconcileUnread, UNREAD_KEY } from "../mods/sessions-plus/workspace-model.js";
import { quotaForecast } from "../mods/sessions-plus/quota-model.js";

const spaces = [{ id: "s", name: "Local", tabs: [{ id: "a", name: "API" }, { id: "b", name: "Review" }] },
  { id: "remote/s", name: "Remote", tabs: [{ id: "remote/c", name: "Build" }] }];
const panes = [
  { pane: "p1", tab: "a", terminal: "t1" }, { pane: "p2", tab: "a", terminal: "t2" },
  { pane: "p3", tab: "b", terminal: null }, { pane: "p4", tab: "remote/c", terminal: "remote/t1" },
];
const focus = index => ({ ...panes[index], space: index === 3 ? "remote/s" : "s" });
const agents = [
  { address: "t1", pane: "p1", tab: "a", status: "working" },
  { address: "t2", pane: "p2", tab: "a", status: "idle", since: 5 },
  { address: "remote/t1", pane: "p4", tab: "remote/c", status: "blocked" },
];
const terminals = agents.map((a, i) => ({ address: a.address, state: "live", created_ms: i + 1, foreground: { pid: i + 10 } }));

test("navigation records split panes, file tabs and remote spaces, truncating forward history on a new visit", () => {
  const history = new VisitHistory();
  const visit = i => history.observe(focus(i), panes, spaces);
  [0, 0, 1, 2, 3].forEach(visit);
  assert.equal(history.entries.length, 4);
  assert(history.move(history.entries[1], panes, spaces));
  visit(1);
  assert.equal(history.entries.length, 4);
  assert(history.move(history.entries[2], panes, spaces));
  visit(2);
  visit(0);
  assert.deepEqual(history.entries.map(e => e.pane), ["p1", "p2", "p3", "p1"]);
  const stale = history.entries[1];
  const changed = panes.map(p => p === panes[1] ? { ...p, terminal: "replacement" } : p);
  assert.equal(history.move(stale, changed, spaces), false);
  history.observe(focus(0), changed, spaces);
  assert.equal(history.entries.includes(stale), false);
  for (let i = 0; i < 90; i++) visit(i % 3);
  assert.equal(history.entries.length, 50);
});

test("an unread mark survives marking the active pane, clears on revisit or replacement, and never overrides a blocker", () => {
  const mark = { "t2@2": { waitForLeave: true, since: 5, pid: 11 } };
  const focused = [{ ...agents[1], focused: true }];
  assert.deepEqual(reconcileUnread(mark, focused, terminals), mark);
  const away = reconcileUnread(mark, agents, terminals);
  assert.equal(away["t2@2"].waitForLeave, false);
  assert.equal(markedAgents(agents, terminals, away)[1].status, "done");
  assert.deepEqual(reconcileUnread(away, focused, terminals), {});
  for (const replacement of [{ status: "working" }, { status: "blocked" }, { since: 6 }]) {
    assert.deepEqual(reconcileUnread(away, [{ ...agents[1], ...replacement }], terminals), {});
  }
  assert.deepEqual(reconcileUnread(away, agents, [{ ...terminals[1], created_ms: 3 }]), {});
  assert.deepEqual(reconcileUnread(away, agents, [{ ...terminals[1], foreground: { pid: 88 } }]), {});
});

test("agent menu marks the intended idle terminal and refuses a stale selection", () => {
  const state = {}, row = { ...agents[1], focused: true };
  const terminal = structuredClone(terminals[1]);
  const source = readFileSync(new URL("../mods/sessions-plus/agent-menu.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const deps = { agents: () => [row], terminals: () => [terminal], liveIdentity: () => null, LIVE_KEY: "live",
    liveKey: t => t.address + "@" + t.created_ms, shared: key => state[key], setShared: (key, value) => state[key] = value,
    closeOverlay() {} };
  const AgentMenu = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const open = () => {
    const view = new AgentMenu();
    view.init({ address: row.address, created: terminal.created_ms }, { focus_handle: () => ({ focus() {} }) });
    return view;
  };
  open().choose("unread");
  assert.deepEqual(state[UNREAD_KEY], { "t2@2": { waitForLeave: true, since: 5, pid: 11 } });
  open().choose("read");
  assert.deepEqual(state[UNREAD_KEY], {});
  const old = open();
  terminal.foreground.pid++;
  old.choose("unread");
  assert.deepEqual(state[UNREAD_KEY], {});
  const newRow = open();
  row.status = "working";
  newRow.choose("unread");
  assert.deepEqual(state[UNREAD_KEY], {});
});

test("guard binds only stock keys within this layout and skips user customizations", () => {
  const layout = { id: "status", type: "block", content: { mod: "sessions-plus", props: { role: "footer" } } };
  const source = { global: { "cmd-w": "tab.close", "cmd-q": "app.quit", "cmd-shift-w": "pane.close" },
    terminal: { "cmd-shift-w": "terminal" }, "layout:Test": { "cmd-q": "custom.quit" } };
  const result = workspaceKeys(source, "Test", layout);
  assert.deepEqual(result.added, ["cmd-w"]);
  assert.deepEqual(result.skipped, ["cmd-shift-w", "cmd-q"]);
  assert.equal(result.keys["layout:Test"]["cmd-w"], "sessions-plus.close-tab");
  assert.equal(result.keys["layout:Test"]["cmd-q"], "custom.quit");
  assert.deepEqual(result.keys.global, source.global);
  assert.deepEqual(workspaceKeys(result.keys, "Test", layout).added, []);
  assert.deepEqual(workspaceKeys(source, "Test", {}).keys, source);
});

test("closing an idle pane skips the dialog, a busy tab is guarded, and a changed target cannot be confirmed", () => {
  const calls = [], overlays = [];
  let active = focus(1), current = terminals;
  const source = readFileSync(new URL("../mods/sessions-plus/close-guard.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export function", "function").replace("export default class", "class");
  const deps = { closePlan, protectsTab, TAB_PINS, shared: () => [], agents: () => agents, spaces: () => spaces, terminals: () => current,
    focused: () => active, panes: () => panes, openOverlay: spec => overlays.push(spec), closeOverlay() {},
    run: (...args) => calls.push(args) };
  const { requestClose, CloseGuard } = uiFunction(...Object.keys(deps), source + ";return {requestClose, CloseGuard};")(...Object.values(deps));
  requestClose("close-pane");
  assert.deepEqual(calls, [["pane.close", { pane: "p2" }]]);
  requestClose("close-tab");
  const view = new CloseGuard();
  view.init(overlays[0].props, { focus_handle: () => ({ focus() {} }) });
  active = focus(3);
  current = [{ ...terminals[0], created_ms: 90 }, ...terminals.slice(1)];
  view.confirm();
  assert.equal(calls.length, 1);
  requestClose("quit");
  assert.equal(overlays.length, 2);
  assert.equal(closePlan("quit", null, spaces, panes, agents, current).busy.length, 2);
  requestClose("close-tab");
  const valid = new CloseGuard();
  valid.init(overlays[2].props, { focus_handle: () => ({ focus() {} }) });
  valid.confirm();
  valid.confirm();
  assert.deepEqual(calls[1], ["tab.close", { id: "remote/c" }]);
  assert.equal(calls.length, 2);
});

test("quota forecast separates depletion from reset and suppresses unusable data", () => {
  const now = Date.now(), row = { used: 75, minutes: 300, resetAt: now + 150 * 60000 };
  assert.match(quotaForecast(row, now), /~50m/);
  assert.match(quotaForecast({ ...row, used: 20 }, now), /lasts to reset/);
  assert.match(quotaForecast({ ...row, used: 100 }, now), /exhausted/);
  assert.equal(quotaForecast(row, now, true), "");
  for (const patch of [{ used: 0 }, { minutes: null }, { resetAt: now }, { resetAt: now + 299 * 60000 }]) {
    assert.equal(quotaForecast({ ...row, ...patch }, now), "");
  }
});

test("pin protection also checks the last pane and a pin added after a busy confirmation opened", () => {
  const calls = [], overlays = [], warnings = [];
  let pins = ["b"], active = focus(2);
  const source = readFileSync(new URL("../mods/sessions-plus/close-guard.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export function", "function").replace("export default class", "class");
  const deps = { closePlan, protectsTab, TAB_PINS, shared: () => pins, notify: n => warnings.push(n),
    agents: () => agents, spaces: () => spaces, terminals: () => terminals, focused: () => active, panes: () => panes,
    openOverlay: spec => overlays.push(spec), closeOverlay() {}, run: (...args) => calls.push(args) };
  const { requestClose, CloseGuard } = uiFunction(...Object.keys(deps), source + ";return {requestClose, CloseGuard};")(...Object.values(deps));
  requestClose("close-tab"); requestClose("close-pane");
  assert.equal(warnings.length, 2); assert.equal(overlays.length, 0);
  active = focus(0); requestClose("close-tab");
  const dialog = new CloseGuard();
  dialog.init(overlays[0].props, { focus_handle: () => ({ focus() {} }) });
  pins = ["a"]; dialog.confirm();
  assert.equal(calls.length, 0);
  active = focus(1); requestClose("close-pane");
  assert.deepEqual(calls, [["pane.close", { pane: "p2" }]]);
});
