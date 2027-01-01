import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";
import { AUTO_TITLES_KEY, writtenAlias, LIVE_LIMITS } from "../mods/sessions-plus/live-model.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FILTER_KEY } from "../mods/project-spaces/model.js";
import { INBOX_STATE, inboxSnapshot, updateInbox } from "../mods/sessions-plus/inbox-state.js";
import * as perf from "../mods/sessions-plus/perf-model.js";

function element() {
  const value = { nodes: [], attributes: {}, events: {} };
  const proxy = new Proxy(value, { get(target, name) {
    if (name === "child") return child => { target.nodes.push(child); return proxy; };
    if (name === "children") return children => { target.nodes.push(...children); return proxy; };
    if (name === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
    if (name.startsWith("on_")) return (...args) => { target.events[name] = args.at(-1); return proxy; };
    if (name in target) return target[name];
    return argument => { target.attributes[name] = argument; return proxy; };
  } });
  return proxy;
}

const descendants = node => !node || typeof node !== "object" ? [] : [node, ...node.nodes.flatMap(descendants)];
const find = (tree, id) => descendants(tree).find(node => node.attributes.id === id);
const text = node => typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" ");

function fixture({ spaces = [], navigation = false, agents = [], bindings = [], platform = "macos", props = {}, unified = false, hidden = false, width = 268, extra = {} } = {}) {
  const state = { spaces, agents, bindings, platform, values: {}, tree: { id: "sidebar", hidden, size: { px: width }, children: unified ? [{ type: "block", content: { mod: "project-spaces", props: { unified: true } } }] : [] } }, calls = [], initialized = [], instances = [], resources = [];
  let renders = 0;
  const dependencies = {
    terminals: () => [], shared: key => state.values[key], setShared: (key, value) => { state.values[key] = value; }, layout: () => state.tree,
    div: element, svg: element, h_flex: element, theme: () => ({}),
    ...(navigation ? { focused: () => state.focus, panes: () => state.panes, v_flex: element,
      Popover: { new: id => {
        const popup = element().id(id);
        popup.trigger = node => popup.child(node);
        popup.content = node => popup.child(node);
        return popup;
      } },
    } : {}),
    spaces: () => state.spaces, agents: () => state.agents.map((agent, index) => ({ address: `t${index}`, ...agent })), keys: () => state.bindings,
    window: () => ({ platform: state.platform }), run: (...args) => calls.push(args), openOverlay: spec => calls.push(['overlay', spec]),
    Resources: class {
      init(p, cx) { resources.push({ props: p, cx }); }
      render() { return element().id("fixture-resources").child("324 MB · 3"); }
    },
    StatusBar: class {
      constructor() { instances.push(this); }
      init(p, cx) { initialized.push({ instance: this, props: p, cx }); }
      render() { renders++; return element().id("fixture-statusbar").child("quota data"); }
    },
    ...extra,
  };
  const source = readFileSync(new URL("../mods/sessions-plus/footer.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const Footer = uiFunction(...Object.keys(dependencies), source)(...Object.values(dependencies));
  const footer = new Footer(), cx = { notify() {}, spawn() {} };
  footer.init(props, cx);
  return { footer, state, calls, initialized, instances, resources, cx, render: () => footer.render(), renders: () => renders };
}

test("footer arrows traverse visits and right-click lists other live panes by space and tab", () => {
  const f = fixture({ navigation: true, spaces: [{ id: "s", active: true, name: "Repo", tabs: [{ id: "t", name: "Main" }] }] });
  const cx = { ...f.cx, stop_propagation() {} };
  f.state.panes = ["left", "right", "notes"].map(pane => ({ pane, tab: "t", name: pane, terminal: null }));
  const focus = pane => { f.state.focus = { pane, tab: "t", space: "s" }; return f.render(); };
  assert.equal(find(focus("left"), "visit-Back").events.on_click, undefined);
  focus("right");
  find(focus("notes"), "visit-Back").events.on_click({}, cx);
  find(focus("right"), "visit-Forward").events.on_click({}, cx);
  find(focus("notes"), "visit-Back").events.on_mouse_down({}, cx);
  const recent = f.render();
  assert.equal(text(find(recent, "visit-entry-0")), "Repo / Main · left");
  assert.equal(find(recent, "visit-entry-2"), undefined);
  assert.equal(find(recent, "visit-entries").attributes.h, 31 * find(recent, "visit-entries").nodes.length);
  find(recent, "visit-entry-0").events.on_click({}, cx);
  assert.deepEqual(f.calls, ["right", "notes", "left"].map(pane => ["pane.focus", { pane }]));
  assert.equal(f.footer.recentOpen, false);
});

test("with Hide names on, the visit history shows a tab's auto-title alias as is instead of aliasing it again", () => {
  // The registry's alias is what was written into the tab, whatever format produced it (here an older one).
  const names = namesFixture(true), alias = "Tidy cache layer";
  const f = fixture({ navigation: true, spaces: [{ id: "s", active: true, name: "Repo", tabs: [{ id: "t", name: alias }, { id: "u", name: "Billing notes" }] }],
    extra: { hn: names.hn, namesHidden: names.namesHidden, AUTO_TITLES_KEY, writtenAlias } });
  f.state.values[AUTO_TITLES_KEY] = { t: { name: "Acme billing", alias }, u: { name: "Billing notes", alias: "Fix cache layer", user: true } };
  const cx = { ...f.cx, stop_propagation() {} };
  f.state.panes = [{ pane: "a", tab: "t", name: alias, terminal: null }, { pane: "b", tab: "u", name: "Billing notes", terminal: null }];
  for (const pane of ["a", "b", "a"]) { f.state.focus = { pane, tab: pane === "a" ? "t" : "u", space: "s" }; f.render(); }
  find(f.render(), "visit-Back").events.on_mouse_down({}, cx);
  const shown = text(find(f.render(), "visit-entry-1"));
  assert.equal(shown, `${names.hn.name("Repo")} / ${names.hn.label("Billing notes")} · ${names.hn.label("Billing notes")}`, "a tab someone renamed is aliased");
  const back = find(f.render(), "visit-Back").attributes.tooltip;
  assert.equal(back, `Back · ${names.hn.name("Repo")} / ${names.hn.label("Billing notes")} · ${names.hn.label("Billing notes")} · Right-click for history`);
  f.state.focus = { pane: "b", tab: "u", space: "s" }; f.render();
  assert.match(find(f.render(), "visit-Back").attributes.tooltip, new RegExp(`/ ${alias} · ${alias} ·`), "the written alias is shown once, not re-aliased");
});

test("the footer keeps its zero-agent context without an active space", () => {
  const f = fixture(), context = text(find(f.render(), "workspace-status-context"));
  assert.match(context, /0 agents/);
  assert.doesNotMatch(context, /needs you|undefined|null/);
});

test("footer Inbox shortcut follows unread events and the existing live tick only writes on transitions", () => {
  const agents = [{ address: "t0", status: "done", since: 100 }, { address: "t1", status: "blocked", since: 110 }];
  const terminals = agents.map((item, i) => ({ address: item.address, created_ms: i + 1, state: "live" }));
  let saved, writes = 0, active = true;
  const f = fixture({ agents, navigation: true, extra: {
    terminals: () => terminals, window: () => ({ active }), privacyEnabled: () => false,
    shared: key => key === INBOX_STATE ? saved : undefined,
    setShared: (key, value) => { assert.equal(key, INBOX_STATE); saved = value; writes++; },
    argvIdentity: () => null, liveKey: () => "", LIVE_LIMITS,
  } });
  const timers = [];
  const service = f.footer.live;
  service.publish = () => {}; service.onTick = () => {};
  service.init({}, { timer: { every: (ms, fn) => timers.push([ms, fn]) } });
  assert.deepEqual(timers.map(([ms]) => ms), [20000]);
  assert.equal(writes, 1);
  const tree = f.render();
  assert.equal(text(find(tree, "workspace-inbox")).trim(), "Inbox 2");
  find(tree, "workspace-inbox").events.on_click();
  assert.equal(f.calls[0][1].props.inbox, true);
  timers[0][1]();
  assert.equal(writes, 1, "stable renders and polls are read only");
  const data = inboxSnapshot({ agents, terminals, saved });
  saved = updateInbox(data, "1h", data.cards);
  assert.equal(find(f.render(), "workspace-inbox"), undefined);
  assert.doesNotMatch(text(find(f.render(), "workspace-agents")), /needs you/);
  assert.match(text(find(f.render(), "workspace-agents-menu-inbox")), /Agent inbox 0/);
  agents[1].since++;
  active = false; timers[0][1](); assert.equal(writes, 1);
  active = true; timers[0][1](); assert.equal(writes, 2);
  assert.match(text(find(f.render(), "workspace-inbox")), /Inbox 1/);
});

test("the branch follows the active space while blocked-agent counts remain visible, and the sidebar foot names the machine", () => {
  const f = fixture({
    spaces: [
      { active: false, machine: "ignored-host", branch: "ignored-branch" },
      { active: true, machine: "remote-host", branch: "feature/sessions" },
    ],
    agents: [{ status: "blocked" }, { status: "working" }, { status: "blocked" }, { status: "done" }],
  });
  let context = text(find(f.render(), "workspace-status-context"));
  assert.match(context, /feature\/sessions/); assert.match(context, /4 agents/); assert.match(context, /2 needs you/);
  assert.doesNotMatch(context, /remote-host|ignored-host|ignored-branch|This computer/);
  f.state.spaces = [{ active: true, machine: null, branch: "main" }];
  f.state.agents = [{ status: "idle" }];
  context = text(find(f.render(), "workspace-status-context"));
  assert.match(context, /main/); assert.match(context, /1 agents/);
  assert.doesNotMatch(context, /feature\/sessions|needs you/);
});

test("command labels follow the current global binding instead of a hardcoded shortcut", () => {
  const f = fixture({ bindings: [
    { section: "mod:example", action: "app.palette", keys: "cmd-x" },
    { section: "global", action: "app.palette", keys: "cmd-shift-p" },
  ] });
  assert.equal(text(find(f.render(), "workspace-commands")), "Commands ⇧⌘P");
  f.state.bindings = [{ section: "global", action: "app.palette", keys: "ctrl--" }];
  assert.equal(text(find(f.render(), "workspace-commands")), "Commands ⌃-");
  f.state.platform = "linux";
  f.state.bindings = [{ section: "global", action: "app.palette", keys: "ctrl-shift-p" }];
  assert.equal(text(find(f.render(), "workspace-commands")), "Commands Ctrl+Shift+P");
  f.state.bindings = [];
  assert.equal(text(find(f.render(), "workspace-commands")), "Commands");
});

test("Launch and Commands share one form: a capitalized name, then the bound shortcut in the dim color", () => {
  const f = fixture({ bindings: [
    { section: "global", action: "app.palette", keys: "shift-cmd-p" },
    { section: "layout:Agent-Workspace", action: "sessions-plus.launcher", keys: "cmd-alt-p" },
  ] });
  let tree = f.render();
  assert.equal(text(find(tree, "workspace-launcher-button")), "Launch ⌥⌘P");
  assert.equal(text(find(tree, "workspace-commands")), "Commands ⇧⌘P");
  for (const id of ["workspace-launcher-button", "workspace-commands"]) assert(Object.hasOwn(find(tree, id + "-key").attributes, "text_color"), id);
  f.state.bindings = [];
  tree = f.render();
  assert.equal(text(find(tree, "workspace-launcher-button")), "Launch");
  assert.equal(find(tree, "workspace-launcher-button-key"), undefined);
});

test("the commands control opens the palette even when no shortcut is bound", () => {
  const f = fixture();
  find(f.render(), "workspace-commands").events.on_click();
  assert.deepEqual(f.calls, [["app.palette"]]);
});

test("the footer initializes one embedded StatusBar and forwards helper properties without mutating them", () => {
  const props = { role: "footer", node: "/fixture/node", stores: { claude: "/fixture/claude" }, embedded: false, custom: { preserve: true } };
  const before = structuredClone(props), f = fixture({ props });
  for (let count = 0; count < 3; count++) {
    const tree = f.render();
    assert(find(find(tree, "workspace-quota-inline"), "fixture-statusbar"));
    assert.match(text(tree), /quota data/);
  }
  assert.equal(f.instances.length, 1);
  assert.equal(f.initialized.length, 1);
  assert.equal(f.initialized[0].instance, f.footer.status);
  assert.equal(f.initialized[0].cx, f.cx);
  assert.deepEqual(f.initialized[0].props, { ...props, embedded: true });
  assert.deepEqual(props, before);
  assert.equal(f.renders(), 3);
});


test("the agent count opens a dialog without expanding or changing the unified sidebar", () => {
  const f = fixture({ agents: [{ address: "t1", status: "blocked", seq: 4 }], unified: true, hidden: true, width: 76 });
  f.state.values["sidebar.width"] = 310;
  const control = find(f.render(), "workspace-agents");
  assert.equal(control.attributes.tooltip, "Open agents in a dialog");
  control.events.on_click();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][0], 'overlay'); assert.equal(f.calls[0][1].mod, 'sessions-plus');
  assert.deepEqual(f.calls[0][1].props, { role: 'live-agents' }); assert.equal(f.calls[0][1].kind, 'dialog');
  assert.equal(f.state.values[FILTER_KEY], undefined); assert.equal(f.state.tree.hidden, true); assert.equal(f.state.tree.size.px, 76);
});

test("agents and the launcher remain accessible without the unified sidebar", () => {
  const f = fixture(); find(f.render(), "workspace-agents").events.on_click();
  assert.equal(f.calls[0][1].props.role, 'live-agents'); assert.deepEqual(f.state.values, {});
  find(f.render(), 'workspace-launcher-button').events.on_click();
  assert.equal(f.calls[1][1].props.role, 'launcher');
});

test("resource use sits before the command hint and shares the footer's props", () => {
  const f = fixture({ props: { node: "/opt/node" } }), tree = f.render();
  const ids = tree.nodes.map(child => child.attributes.id);
  assert.deepEqual(ids.slice(-3), ["workspace-resources", "workspace-launcher-button", "workspace-commands"]);
  assert.match(text(find(tree, "workspace-resources")), /324 MB/);
  assert.equal(f.resources.length, 1); assert.equal(f.resources[0].props.node, "/opt/node");
});

test('footer context, agent count, commands and the real memory badge share centered 24px controls and a 16px line height',()=>{
 const f=fixture({spaces:[{active:true,machine:'server',branch:'feature/test'}],agents:[{status:'working'}]}),tree=f.render();
 for(const id of ['workspace-status-context','workspace-branch','workspace-agents','workspace-resources','workspace-commands']){
  const control=find(tree,id);assert(control,id);assert(Object.hasOwn(control.attributes,'items_center'),id);assert.equal(control.attributes.h,24,id);assert.equal(control.attributes.line_height,'16px',id);
 }
 for(const id of ['workspace-plus-footer','workspace-quota-inline'])assert(Object.hasOwn(find(tree,id).attributes,'items_center'),id);
 const deps={...perf,div:element,svg:element,h_flex:element},source=readFileSync(new URL('../mods/sessions-plus/resources.js',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export default class','return class'),Resources=uiFunction(...Object.keys(deps),source)(...Object.values(deps)),resources=new Resources();resources.snapshot=null;
 const badge=resources.trigger({});assert(Object.hasOwn(badge.attributes,'items_center'));assert.equal(badge.attributes.h,24);assert.equal(badge.attributes.line_height,'16px');
});

test("the footer follows the inset the layout gives both footers and draws no rule across the picture", () => {
  const inset = fixture({ props: { topInset: 4 } }).render();
  assert.equal(inset.attributes.pt, 4); assert.equal(inset.attributes.border_t, undefined);
  assert.equal(fixture().render().attributes.pt, 0);
  for (const id of ["fixture-statusbar", "fixture-resources", "workspace-launcher-button", "workspace-commands"]) assert(find(inset, id), id);
});

function commanded(options = {}) {
  const tasks = [], queue = [], waiting = []; let ticks = [];
  const f = fixture({ ...options, extra: { nextCommand: () => queue.length ? Promise.resolve(queue.shift()) : new Promise(done => waiting.push(done)), closeOverlay: id => f.calls.push(["close", id]), projectContext: () => ({ cwd: "/repo", on: null, space: "s" }),
    focused: () => ({ cwd: "/repo" }), panes: () => [], requestClose() {}, ...options.extra } });
  f.footer.close?.(); f.footer.disposed = false;
  f.footer.init(options.props ?? {}, { notify() {}, spawn: task => tasks.push(task), timer: { every: (_ms, tick) => ticks.push(tick) } });
  void tasks.at(-1)({ notify() {} });
  return { ...f, async send(command) { waiting.length ? waiting.shift()(command) : queue.push(command); await new Promise(resolve => setImmediate(resolve)); } };
}

test("every command palette entry is answered by the footer", async () => {
  const manifest = JSON.parse(readFileSync(new URL("../mods/sessions-plus/mod.json", import.meta.url), "utf8"));
  assert.equal(new Set(manifest.palette.map(item => item.command)).size, manifest.palette.length);
  const f = commanded({ props: { node: "/bin/node" }, extra: { namesToggle: () => f.calls.push(["names"]),
    StatsSettings: { open: () => f.calls.push(["overlay", { props: { role: "stats-settings" } }]) } } });
  for (const { title, command, group } of manifest.palette) {
    assert(title && group); assert.match(command, /^sessions-plus\.[a-z-]+$/);
    const before = f.calls.length; await f.send(command.slice("sessions-plus.".length));
    assert.equal(f.calls.length, before + 1, command);
  }
  const roles = Object.fromEntries(f.calls.filter(([kind]) => kind === "overlay").map(([, spec]) => [spec.props.role, spec.props]));
  assert.deepEqual(roles.notes, { role: "notes", context: { root: "/repo", on: null }, node: "/bin/node", stores: undefined });
  for (const role of ["live-agents", "recap", "prompt-queue", "commands", "presets", "stats-settings", "usage-stats", "git-overview", "docker"]) assert(roles[role], role);
});

test("the switch command opens the switcher on the previous agent, then moves it, and a stale one is replaced", async () => {
  const f = commanded({ agents: [{ focused: true }, {}, {}] }), overlays = () => f.calls.filter(([kind]) => kind === "overlay").map(([, spec]) => spec.props), key = "sessions-plus.switcher.v1";
  await f.send("switch-agent"); assert.equal(overlays().length, 1); assert.equal(overlays()[0].role, "switcher"); assert.equal(overlays()[0].owner, f.state.values[key].owner);
  assert.equal(f.state.values[key].index, 1); await f.send("switch-agent"); assert.equal(f.state.values[key].index, 2); await f.send("switch-agent-back"); assert.equal(f.state.values[key].index, 1);
  assert.equal(overlays().length, 1);
  f.state.values[key] = { ...f.state.values[key], owner: "an earlier run" }; await f.send("switch-agent-back"); assert.equal(overlays().length, 2); assert.equal(f.state.values[key].index, 2);
  const alone = commanded({ agents: [{ focused: true }] }); await alone.send("switch-agent"); assert.deepEqual(alone.calls, []);
});
