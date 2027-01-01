import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";
import { hideNamesKeys } from "../configure-launcher.mjs";
import { planAutoTitles } from "../mods/sessions-plus/live-model.js";
import * as launcherModel from "../mods/sessions-plus/launcher-model.js";
import { COMMANDS_KEY } from "../mods/sessions-plus/commands-model.js";
import { PRESETS_KEY } from "../mods/sessions-plus/presets-model.js";

const HOME = "/Users/me";
const fresh = () => namesFixture(true, HOME).createAliases();

function element() {
  const node = { childNodes: [], attrs: {}, events: {} };
  const el = new Proxy(node, { get(target, key) {
    if (key === "child") return value => { node.childNodes.push(value); return el; };
    if (key === "children") return values => { node.childNodes.push(...values); return el; };
    if (key === "when") return (condition, fn) => condition ? fn(el) : el;
    if (key in target) return target[key];
    if (String(key).startsWith("on_")) return (...args) => { node.events[key] = args.at(-1); return el; };
    return value => { node.attrs[key] = value; return el; };
  } });
  return el;
}
const nodes = tree => typeof tree !== "object" || !tree ? [] : [tree, ...tree.childNodes.flatMap(nodes)];
const find = (tree, id) => nodes(tree).find(node => node.attrs.id === id);
const shown = tree => nodes(tree).flatMap(node => [...node.childNodes.filter(child => typeof child === "string"), ...(typeof node.attrs.tooltip === "string" ? [node.attrs.tooltip] : [])]).join("\n");
function load(path, deps) {
  const source = readFileSync(new URL(`../mods/${path}.js`, import.meta.url), "utf8").replace(/^import [\s\S]*?;\n/gm, "").replace("export default class", "return class");
  return uiFunction(...Object.keys(deps), source)(...Object.values(deps));
}

test("aliases are stable per kind, case-insensitive and identical in every mod's registry", () => {
  const a = fresh(), b = fresh();
  for (const value of ["agent-workspace", "Client Acme", "herdr"]) assert.equal(a.name(value), b.name(value));
  assert.equal(a.name("Agent-Workspace"), a.name("agent-workspace"));
  assert.match(a.name("agent-workspace"), /^[a-z]+-[a-z]+-\d{2}$/);
  assert.notEqual(a.name("agent-workspace"), "agent-workspace");
  assert.equal(a.title("Fix the login bug"), b.title("Fix the login bug"));
  assert.match(a.title("Fix the login bug"), /^[A-Z][a-z]+( [a-z]+)? .+ \d{2}$/);
  assert.equal(a.machine("vps-prod"), b.machine("vps-prod"));
  for (const empty of ["", "~", "/"]) assert.equal(a.name(empty), empty);
  // Labels keep what identifies no one: tab numbers, shells and agent programs.
  for (const plain of ["2", "zsh", "claude", "Codex"]) assert.equal(a.label(plain), plain);
  assert.equal(a.label("Claude Code", "Claude Code"), "Claude Code");
  assert.equal(a.label("api server"), a.title("api server"));
  for (const local of ["", "local", "This computer"]) assert.equal(a.machine(local), local);
  assert.match(a.machine("vps-prod"), /^[a-z-]+-\d{2}$/);
});

test("two real names never share an alias: colliding candidates step to the next one", () => {
  const first = new Map();
  let pair = null;
  for (let i = 0; i < 4000 && !pair; i++) {
    const name = "project-" + i, candidate = fresh().name(name);
    if (first.has(candidate)) pair = [first.get(candidate), name];
    else first.set(candidate, name);
  }
  assert(pair, "the word space should collide within 4000 names");
  const registry = fresh(), [one, two] = pair;
  const aliasOne = registry.name(one), aliasTwo = registry.name(two);
  assert.notEqual(aliasOne, aliasTwo);
  assert.equal(aliasOne, fresh().name(one), "the first name keeps its deterministic alias");
  assert.equal(registry.name(two), aliasTwo, "the stepped alias stays stable within the session");
  const seen = new Set(), many = fresh();
  for (let i = 0; i < 3000; i++) seen.add(many.name("repo-" + i));
  assert.equal(seen.size, 3000);
  const titles = new Set(), registry2 = fresh();
  for (let i = 0; i < 2500; i++) titles.add(registry2.title("Session " + i));
  assert.equal(titles.size, 2500, "titles stay distinct even past the verb × object table");
});

test("collisions are rare enough that registries agree regardless of the order names arrive in", () => {
  // 30 names: the widened alias space keeps every one distinct, so a reversed order gives the same aliases.
  for (let round = 0; round < 50; round++) {
    const names = Array.from({ length: 30 }, (_, i) => `client-${round}-${i}`);
    const forward = fresh(), backward = fresh();
    const one = names.map(name => forward.name(name)), two = names.slice().reverse().map(name => backward.name(name)).reverse();
    assert.deepEqual(one, two, `round ${round}`);
    assert.equal(new Set(one).size, names.length);
  }
  // Similar names do not share their word picks: about one shared alias in 4000 names per 1e6 slots.
  const seen = new Set();
  let shared = 0;
  for (let i = 0; i < 4000; i++) { const alias = fresh().name("project-" + i); if (seen.has(alias)) shared++; seen.add(alias); }
  assert(shared < 30, `${shared} shared aliases`);
});

test("an alias is never aliased again, by this registry or another mod's", () => {
  const a = fresh(), b = fresh();
  const title = a.title("Acme billing"), name = a.name("acme-portal"), branch = a.branch("feat/acme-billing"), machine = a.machine("vps-prod");
  // The same registry remembers what it drew.
  assert.equal(a.title(title), title); assert.equal(a.label(title), title); assert.equal(a.name(name), name);
  assert.equal(a.branch(branch), branch); assert.equal(a.machine(machine), machine);
  // A fresh registry (another mod) recognizes the shapes: a tab Sessions Plus renamed stays as it is.
  assert.equal(b.label(title), title); assert.equal(b.title(title.toUpperCase()), title.toUpperCase());
  assert.equal(b.name(name), name); assert.equal(b.branch(branch), branch); assert.equal(b.branch("origin/" + branch), "origin/" + branch);
  assert.equal(b.machine(machine), machine);
  assert.equal(b.path(`${HOME}/clients/${name}`, { home: HOME }), `~/clients/${name}`);
  // Real names that only resemble an alias are still aliased.
  for (const real of ["Fix login redirect", "amber-falcon", "Fix login redirect 7", "devbox"]) assert.notEqual(b.label(real), real, real);
});

test("paths keep their shape: home becomes ~, identifying folders are aliased, project files stay readable", () => {
  const a = fresh(), root = `${HOME}/Program/HerdrMods/agent-workspace`;
  const [program, mods, project] = ["Program", "HerdrMods", "agent-workspace"].map(part => a.name(part));
  assert.equal(a.path(HOME, { home: HOME }), "~");
  assert.equal(a.path(root, { home: HOME }), `~/${program}/${mods}/${project}`);
  assert.equal(a.path("~/Program/HerdrMods/agent-workspace", { home: HOME }), `~/${program}/${mods}/${project}`);
  assert.equal(a.path(`${root}/mods/files-plus/main.js`, { home: HOME, root }), `~/${program}/${mods}/${project}/mods/files-plus/main.js`);
  // Without a root, every identifying folder is aliased; generic containers and dot folders stay.
  assert.equal(a.path(`${HOME}/projects/acme/src/app`, { home: HOME }), `~/projects/${a.name("acme")}/src/${a.name("app")}`);
  assert.equal(a.path(`${HOME}/.config/herdr-app`, { home: HOME }), `~/.config/${a.name("herdr-app")}`);
  // Another user's home or a remote machine: no ~, the user folder is aliased.
  assert.equal(a.path("/home/ubuntu/acme", { home: HOME }), `/home/${a.name("ubuntu")}/${a.name("acme")}`);
  assert.equal(a.path("C:\\Users\\bob\\acme"), `C:\\Users\\${a.name("bob")}\\${a.name("acme")}`);
  // A project rooted at home cannot make every path under home readable.
  assert.equal(a.path(`${HOME}/secret/plan`, { home: HOME, root: HOME }), `~/${a.name("secret")}/${a.name("plan")}`);
  // The project folder is aliased even when its name is generic.
  assert.equal(a.path(`${HOME}/project/src/deep`, { home: HOME, root: `${HOME}/project` }), `~/${a.name("project")}/src/deep`);
  // Inside a project, a segment that is a project's name is still aliased.
  a.name("client-acme");
  assert.equal(a.path("vendor/client-acme/README.md", { inside: true }), `vendor/${a.name("client-acme")}/README.md`);
  assert.equal(a.path("src/index.ts", { inside: true }), "src/index.ts");
  assert.equal(a.path(""), ""); assert.equal(a.path(null), null);
});

test("branch aliases keep long-lived names, conventional prefixes and remotes", () => {
  const a = fresh();
  for (const kept of ["main", "master", "develop", "HEAD", "detached", "3f9a2b1c"]) assert.equal(a.branch(kept), kept);
  const feature = a.branch("feat/acme-billing");
  assert.match(feature, /^feat\/branch-[0-9a-f]{4}$/);
  assert.equal(a.branch("origin/feat/acme-billing"), "origin/" + feature);
  assert.equal(a.branch("origin/main"), "origin/main");
  assert.match(a.branch("roger/acme-spike"), /^branch-[0-9a-f]{4}$/);
  assert.notEqual(a.branch("feat/acme-billing"), a.branch("feat/acme-payroll"));
  assert.equal(fresh().branch("feat/acme-billing"), feature);
});

test("free text replaces whole words only, longest name first, with explicit pairs", () => {
  const a = fresh();
  const out = a.text("Close tab · acme / api server (acme-web)", ["acme", "acme-web", ["api server", "Tab one"]]);
  assert.equal(out, `Close tab · ${a.name("acme")} / Tab one (${a.name("acme-web")})`);
  assert.equal(a.text("macmeta stays", ["acme"]), "macmeta stays");
});

test("the draw-time helpers pass real text through while off and toggle the shared key", () => {
  const names = namesFixture(false, HOME);
  assert.equal(names.hn.name("acme"), "acme"); assert.equal(names.hn.path(`${HOME}/acme`), `${HOME}/acme`);
  assert.equal(names.hn.branch("feat/x"), "feat/x"); assert.deepEqual(names.hn.pairs([{ name: "acme", tabs: [] }]), []);
  names.namesToggle();
  assert.equal(names.namesHidden(), true); assert.equal(names.HIDE_NAMES_KEY, "agent-workspace.hide-names.v1");
  assert.notEqual(names.hn.name("acme"), "acme"); assert.equal(names.hn.path(`${HOME}/acme`), `~/${names.hn.name("acme")}`);
  assert.deepEqual(names.hn.pairs([{ name: "acme", machine: "vps", tabs: [{ name: "2" }, { name: "api" }] }]).map(([real]) => real), ["acme", "vps", "api"]);
});

test("every mod ships the same names.js", () => {
  const source = mod => readFileSync(new URL(`../mods/${mod}/names.js`, import.meta.url), "utf8");
  for (const mod of ["files-plus", "project-spaces", "agents-plus"]) assert.equal(source(mod), source("sessions-plus"));
});

test("automatic tab titles switch to aliases, restore when off, and keep user renames", () => {
  const NOW = 1800000000000, a = fresh(), alias = value => a.title(value);
  const identity = { provider: "claude", store: "/store/claude", id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", title: "Acme billing" };
  const term = { address: "t1", state: "live", tab: "tab", agent: true, identity };
  const space = name => [{ id: "space", machine: null, tabs: [{ id: "tab", name, named: name !== "1" }] }];
  const plan = (prior, changes = {}) => planAutoTitles(prior, { terminals: [term], spaces: space("1"), ready: true, now: NOW, ...changes });
  // A new title goes straight to its alias.
  const fresh1 = plan({}, { alias });
  assert.deepEqual(fresh1, { registry: { tab: { name: "Acme billing", alias: alias("Acme billing") } }, actions: [{ id: "tab", name: alias("Acme billing") }] });
  // Turning Hide names on renames an existing owned title, even with no agent left.
  const on = plan({ tab: { name: "Acme billing" } }, { spaces: space("Acme billing"), terminals: [], alias });
  assert.deepEqual(on.actions, [{ id: "tab", name: alias("Acme billing") }]);
  // Steady state: no rename and no registry change.
  const steady = plan(on.registry, { spaces: space(alias("Acme billing")), alias });
  assert.deepEqual(steady, { registry: on.registry, actions: [] });
  // Turning it off restores the real title.
  const off = plan(on.registry, { spaces: space(alias("Acme billing")) });
  assert.deepEqual(off, { registry: { tab: { name: "Acme billing" } }, actions: [{ id: "tab", name: "Acme billing" }] });
  // Renaming the aliased tab yourself takes it over.
  const user = plan(on.registry, { spaces: space("Mine"), alias });
  assert.deepEqual(user, { registry: { tab: { name: "Acme billing", user: true } }, actions: [] });
  // Screenshot mode still clears, then restores into the alias while names stay hidden.
  const cleared = plan(on.registry, { spaces: space(alias("Acme billing")), screenshot: true, alias });
  assert.deepEqual(cleared.actions, [{ id: "tab", name: "" }]);
  assert.deepEqual(cleared.registry, { tab: { name: "Acme billing", hidden: true } });
  const back = plan(cleared.registry, { alias });
  assert.deepEqual(back.actions, [{ id: "tab", name: alias("Acme billing") }]);
  assert.deepEqual(back.registry, on.registry);
});

test("the footer timer re-renames owned titles when Hide names flips and the command toggles it", async () => {
  const names = namesFixture(false, HOME), state = new Map(), commands = [], tasks = [];
  let tick, command = null;
  const live = await import("../mods/sessions-plus/live-model.js"), model = await import("../mods/sessions-plus/model.js");
  const workspace = { id: "space", machine: null, tabs: [{ id: "tab", name: "Acme billing", named: true }] };
  state.set(live.AUTO_TITLES_KEY, { tab: { name: "Acme billing" } });
  const Footer = load("sessions-plus/footer", { ...live, ...model, terminals: () => [], spaces: () => [workspace], panes: () => [], agents: () => [], machines: () => [{ name: null, layout: "ready" }],
    privacyEnabled: () => false, hn: names.hn, namesHidden: names.namesHidden, namesToggle: names.namesToggle,
    shared: key => state.get(key), setShared: (key, value) => state.set(key, value), run: (...args) => commands.push(args),
    nextCommand: async () => { const next = command; command = null; if (!next) await new Promise(() => {}); return next; },
    ZEN_INTERVAL: 1000, reconcileZen() {}, checking: () => false, window: () => ({ active: true }), layout: () => ({}), StatusBar: class { init() {} }, Resources: class { init() {} } });
  const footer = new Footer(), cx = { spawn: task => tasks.push(task), timer: { every(_ms, callback) { tick = callback; } } };
  command = "hide-names";
  footer.init({ stores: {} }, cx);
  await tasks[1](cx);
  void tasks[2]?.(cx); await new Promise(resolve => setImmediate(resolve));
  assert.equal(names.namesHidden(), true, "the hide-names command toggles the shared key");
  footer.titleTimes = new Map(); // past the per-tab rename interval
  tick();
  const alias = names.hn.title("Acme billing");
  assert.deepEqual(commands, [["tab.rename", { id: "tab", name: alias }]]);
  assert.deepEqual(state.get(live.AUTO_TITLES_KEY), { tab: { name: "Acme billing", alias } });
  workspace.tabs[0] = { id: "tab", name: alias, named: true };
  tick(); assert.equal(commands.length, 1, "no repeat while the tab shows the alias");
  footer.titleTimes = new Map();
  names.namesToggle(); tick();
  assert.deepEqual(commands.at(-1), ["tab.rename", { id: "tab", name: "Acme billing" }]);
  footer.close();
});

test("configure-launcher binds Hide names only with the footer and never over another binding", () => {
  const layout = { id: "root", children: [{ id: "status", type: "block", content: { mod: "sessions-plus", props: { role: "footer" } } }] };
  const mac = hideNamesKeys({}, "Agent-Workspace", layout, "darwin");
  assert.deepEqual(mac.keys, { "layout:Agent-Workspace": { "cmd-shift-h": "sessions-plus.hide-names" } }); assert.equal(mac.changed, true);
  assert.equal(hideNamesKeys(mac.keys, "Agent-Workspace", layout, "darwin").changed, false);
  assert.equal(hideNamesKeys({}, "Agent-Workspace", layout, "linux").shortcut, "ctrl-shift-h");
  assert.equal(hideNamesKeys({}, "Agent-Workspace", { id: "root", children: [] }, "darwin").unavailable, true);
  const taken = { global: { "cmd-shift-h": "app.hide" } };
  assert.deepEqual(hideNamesKeys(taken, "Agent-Workspace", layout, "darwin"), { keys: taken, changed: false, shortcut: "cmd-shift-h", conflict: "global" });
});

test("Tools lists Hide names after Screenshot mode, shows its state and toggles without opening anything", () => {
  const names = namesFixture(false, HOME), overlays = [];
  const Tools = load("sessions-plus/tools", { globalThis: { window: { viewport_size: () => ({ width: 1200, height: 900 }) } }, div: element, h_flex: element, v_flex: element, theme: () => ({}),
    openOverlay: spec => overlays.push(spec), closeOverlay() {}, settings: () => ({ zoom: 1 }), privacyToggle() {}, shared: () => undefined, setShared() {},
    privacyEnabled: () => false, namesHidden: names.namesHidden, namesToggle: names.namesToggle, AUTO_TITLES_ENABLED: "titles" });
  const view = new Tools(); view.init({}, { focus_handle: () => ({ focus() {} }) });
  let tree = view.render();
  const row = find(tree, "tool-hide-names");
  assert(shown(row).includes("Hide names")); assert.equal(row.attrs.accessibility_label, "Hide names, off"); assert.match(row.attrs.tooltip, /not aliased; use Screenshot mode/);
  row.events.on_click(); assert.equal(names.namesHidden(), true); assert.equal(overlays.length, 0);
  tree = view.render(); assert.equal(find(tree, "tool-hide-names").attrs.accessibility_label, "Hide names, on");
});

test("Agents and the quick launcher draw aliases while activation keeps the real target", () => {
  const names = namesFixture(true, HOME), a = names.createAliases(), calls = [], stored = new Map();
  const state = { spaces: [{ id: "s1", name: "acme-portal", folder: `${HOME}/clients/acme-portal`, machine: null, active: true, tabs: [{ id: "tab1", name: "billing fix" }] }],
    agents: [{ address: "t1", pane: "p1", space: "s1", space_name: "acme-portal", tab: "tab1", tab_name: "billing fix", title: "Acme invoice export", program: { name: "Claude Code" }, status: "blocked", seq: 1 }],
    terminals: [{ address: "t1", state: "live", created_ms: 5 }] };
  const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), spawn() {} };
  const input = { new: () => ({ value: () => "", on() {}, set_value() {}, focus() {}, release() {} }) };
  const deps = { ...launcherModel, COMMANDS_KEY, PRESETS_KEY, div: element, image: element, svg: element, h_flex: element, v_flex: element, Input: { new: element }, InputState: input, ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    theme: () => ({}), spaces: () => state.spaces, agents: () => state.agents, terminals: () => state.terminals, focused: () => null, panes: () => [],
    shared: key => stored.get(key), setShared: (key, value) => stored.set(key, value), run: (...args) => calls.push(["run", ...args]), closeOverlay: id => calls.push(["close", id]), openOverlay() {},
    knownAgents: async () => [], keys: () => [], projectContext: () => ({ cwd: `${HOME}/clients/acme-portal`, on: null }), hn: names.hn };
  const Agents = load("sessions-plus/live-agents", deps), agentsView = new Agents(); agentsView.init({ overlay: "dialog" }, cx);
  let text = shown(agentsView.render(cx));
  assert(!/acme|billing/i.test(text), text);
  assert(text.includes(a.title("Acme invoice export"))); assert(text.includes(a.name("acme-portal")));
  find(agentsView.render(cx), "live-agent-t1").events.on_click();
  assert.deepEqual(calls.at(-1), ["run", "agent.focus", { terminal: "t1" }]);
  const Launcher = load("sessions-plus/launcher", deps), launcher = new Launcher(); launcher.init({ overlay: "launcher" }, cx);
  const tree = launcher.render(); text = shown(tree);
  assert(!/acme|billing/i.test(text), text);
  assert(text.includes(a.name("acme-portal"))); assert(text.includes(`local · ~/clients/${a.name("acme-portal")}`));
  names.namesToggle(); assert(shown(launcher.render()).includes("acme-portal"));
});
