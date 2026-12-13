import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { uiFunction } from './helpers/ui-function.mjs';
import { containerGroups } from '../mods/sessions-plus/docker-model.js';
import * as launcherModel from '../mods/sessions-plus/launcher-model.js';
import { dialogScroll } from '../mods/sessions-plus/dialog-scroll.js';
import * as perf from '../mods/sessions-plus/perf-model.js';
import * as overviewModel from '../mods/sessions-plus/git-overview-model.js';
import { COMMANDS_KEY } from '../mods/sessions-plus/commands-model.js';
import { PRESETS_KEY, presetState } from '../mods/sessions-plus/presets-model.js';

function element() {
  const node = { childNodes: [], attrs: {}, events: {} };
  const el = new Proxy(node, { get(target, key) {
    if (key === 'child') return value => { node.childNodes.push(value); return el; };
    if (key === 'children') return values => { node.childNodes.push(...values); return el; };
    if (key === 'when') return (condition, fn) => condition ? fn(el) : el;
    if (key in target) return target[key];
    if (key.startsWith('on_')) return (...args) => { node.events[key] = args.at(-1); return el; };
    return value => { node.attrs[key] = value; return el; };
  } }); return el;
}
const nodes = tree => typeof tree !== 'object' || !tree ? [] : [tree, ...tree.childNodes.flatMap(nodes)];
const find = (tree, id) => nodes(tree).find(n => n.attrs.id === id);
function load(path, deps) {
  const source = readFileSync(new URL('../mods/' + path + '.js', import.meta.url), 'utf8').replace(/^import [\s\S]*?;\n/gm, '').replace('export default class', 'return class');
  return uiFunction(...Object.keys(deps), source)(...Object.values(deps));
}
function fixture() {
  const calls = [], tasks = [], stored = new Map(), inputs = [], state = { spaces: [{ id: 's1', name: 'Project', folder: '/repo', machine: null, tabs: [] }, { id: 'remote/s1', name: 'Remote', folder: '/srv/repo', machine: 'remote', tabs: [] }], agents: [], terminals: [], props: { overlay: 'dialog', dialog: true } };
  const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), timer: { every() {} }, spawn(fn) { tasks.push(fn(cx)); } };
  const deps = { ...launcherModel, COMMANDS_KEY, PRESETS_KEY, View: class {}, div: element, image: element, svg: element, h_flex: element, v_flex: element,
    Input: { new: element }, InputState: { new(options) { let value = options?.value || ''; const events = {}; const input = { value: () => value, on: (key, fn) => { events[key] = fn; }, set_value: v => { value = v; }, focus() {}, release() {}, type(v) { value = v; events.change?.({}, cx); }, submit() { events.submit?.({}, cx); } }; inputs.push(input); return input; } },
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    theme: () => ({ border: '#333333', dim: '#777777' }), window: () => ({ platform: 'macos' }), privacyGuard: () => null,
    spaces: () => state.spaces, agents: () => state.agents, terminals: () => state.terminals, panes: () => [], props: () => state.props, focused: () => ({ pane: 'original-pane' }), projectContext: () => ({ cwd: '/repo', on: null }),
    shared: key => stored.get(key), setShared: (key, value) => stored.set(key, value), setAgentOrder: order => calls.push(['order', order]),
    run: (...args) => calls.push(['run', ...args]), closeOverlay: id => calls.push(['close', id]), openOverlay: spec => calls.push(['open', spec]),
    knownAgents: async options => { calls.push(['known', options]); return [{ key: 'agent', name: 'Agent', installed: true, run: ['/bin/agent', '--flag'] }, { key: 'missing', name: 'Missing', installed: false, run: ['/bin/missing'] }]; },
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) }, layout: () => ({ id: 'sidebar', size: { px: 44 }, hidden: true }) };
  return { calls, state, stored, cx, deps, inputs, async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); } };
}

test('Docker keeps every container reachable and uses independent refresh icons for the list and logs', () => {
  const { deps, cx } = fixture(), calls = [];
  const Docker = load('sessions-plus/docker', { ...deps, containerGroups, Editor: { new: element } });
  const view = new Docker();
  view.rows = Array.from({ length: 7 }, (_, i) => ({
    id: String(i), name: 'service-' + i, status: 'running', project: i < 2 ? 'database' : 'gts', ports: []
  }));
  view.stats = new Map();
  view.query = { value: () => '' };
  view.refresh = () => calls.push('refresh');
  view.details = (row, logs) => calls.push([row.id, logs]);
  const tree = view.render(), refresh = find(tree, 'docker-refresh');
  assert.equal(nodes(find(tree, 'docker-list')).filter(n => n.attrs.id?.startsWith('docker-row-')).length, 7);
  const list = find(tree, 'docker-list');
  const frame = nodes(tree).find(node => node.childNodes.includes(list));
  assert.equal(tree.attrs.p + frame.attrs.mr, 0);
  assert.equal(list.attrs.mr, undefined);
  assert.equal(list.attrs.pr, 16);
  assert.equal(refresh.attrs.size, 24);
  assert.equal(refresh.attrs.accessibility_label, 'Refresh containers');
  assert.equal(find(tree, 'docker-refresh-icon').attrs.size, 14);
  assert.equal(refresh.childNodes.some(child => typeof child === 'string'), false);
  refresh.events.on_click({}, cx);
  view.loading = true;
  assert.equal(find(view.render(), 'docker-refresh-icon').attrs.spin, 850);
  find(view.render(), 'docker-refresh').events.on_click({}, cx);
  view.loading = false; view.busy = true;
  find(view.render(), 'docker-refresh').events.on_click({}, cx);
  view.busy = false; view.row = view.rows[1]; view.logs = true;
  find(view.render(), 'docker-reload').events.on_click({}, cx);
  view.loadingLogs = true;
  const reading = view.render();
  assert.equal(find(reading, 'docker-reload-icon').attrs.spin, 850);
  assert.equal(find(reading, 'docker-refresh-icon').attrs.spin, undefined);
  find(reading, 'docker-reload').events.on_click({}, cx);
  const actions = tree => find(tree, 'docker-detail-header').childNodes.slice(1).map(n => n.attrs.id);
  assert.deepEqual(actions(reading), ['docker-draft', 'docker-reload', 'docker-hide']);
  const close = find(reading, 'docker-hide');
  assert.equal(close.attrs.size, find(reading, 'docker-reload').attrs.size);
  assert.equal(close.attrs.accessibility_label, 'Close logs');
  assert.equal(close.childNodes[0].attrs.size, 14);
  view.generation = 1;
  close.events.on_click({}, cx);
  assert.equal(view.row, null);
  assert.equal(view.generation, 2);
  view.logs = false; view.row = { ...view.rows[1], mounts: [] };
  const inspect = view.render();
  assert.deepEqual(actions(inspect), ['docker-hide']);
  find(inspect, 'docker-hide').events.on_click({}, cx);
  assert.equal(view.row, null);
  assert.deepEqual(calls, ['refresh', ['1', true]]);
});

test('Files and Sessions use the same refresh control and SVG in their private mod directories', () => {
  for (const file of ['refresh-button.js', 'refresh.svg']) {
    const read = mod => readFileSync(new URL('../mods/' + mod + '/' + file, import.meta.url), 'utf8');
    assert.equal(read('files-plus').replaceAll('mods/files-plus/', 'mods/sessions-plus/'), read('sessions-plus'));
  }
});

test('dialog lists offset only their own outer padding and keep one gutter in split views', () => {
  const read = mod => readFileSync(new URL('../mods/' + mod + '/dialog-scroll.js', import.meta.url), 'utf8');
  assert.equal(read('sessions-plus'), read('files-plus'));
  for (const inset of [0, 14, 16]) {
    const list = element(), frame = dialogScroll(element(), list, inset);
    assert.equal(frame.attrs.mr + inset, 0);
    assert.equal(frame.childNodes[0], list);
    assert.equal(frame.attrs.pr, undefined);
    assert.equal(list.attrs.mr, undefined);
    assert.equal(list.attrs.pr, 16);
    assert(Object.hasOwn(list.attrs, 'overflow_y_scrollbar'));
  }
});

test('resource headings use the same right edges as group and process values, including the scrollbar gutter', () => {
  const f = fixture(), Resources = load('sessions-plus/resources', { ...f.deps, ...perf });
  const view = new Resources(), process = { count: 1, memory: 123456789, cpu: 20 };
  view.folded = new Set(); view.history = [];
  view.snapshot = { ...process, app: process, core: process, herdr: process, terminalCpu: 20, terminalMemory: process.memory,
    terminals: [{ ...process, processes: 3, label: 'Worker' }] };
  const panel = view.panel({}), header = find(panel, 'resources-columns'), list = find(panel, 'resources-list');
  assert.equal(list.attrs.pr, undefined);
  assert.equal(header.attrs.pr, 24);
  const edges = row => {
    const pair = row.childNodes.at(-1), [cpu, memory] = pair.childNodes;
    const right = row.attrs.pr;
    assert(Object.hasOwn(cpu.attrs, 'text_right') && Object.hasOwn(memory.attrs, 'text_right'));
    return [right + memory.attrs.w + (pair.attrs.gap || 0), right];
  };
  for (const group of list.childNodes) for (const row of group.childNodes) {
    assert.deepEqual(edges(row), edges(header));
    if (row.attrs.h === 24) assert.equal(row.attrs.pl, header.attrs.pl);
  }
});

test('launcher reserves one scrollbar gutter without adding outer right padding', () => {
  const f = fixture(), Launcher = load('sessions-plus/launcher', f.deps), view = new Launcher();
  view.init({ overlay: 'launcher' }, f.cx);
  const tree = view.render(), list = find(tree, 'launcher-results');
  const frame = nodes(tree).find(node => node.childNodes.includes(list));
  assert.equal(tree.attrs.p + frame.attrs.mr, 0);
  assert.equal(list.attrs.mr, undefined);
  assert.equal(tree.attrs.p, 14);
  assert.equal(list.attrs.pr, 16);
  assert.equal(list.attrs.track_scroll, view.scroll);
  assert(Object.hasOwn(list.attrs, 'overflow_y_scrollbar'));
});

test('launcher opens a captured command for review, never runs it, and rejects stale selections', () => {
  const f = fixture(); f.stored.set(COMMANDS_KEY, { projects: [{ key: 'p', context: { root: '/other', on: 'remote' }, commands: [{ id: 'c', title: 'Build', cwd: '/other', argv: ['make'], version: 1 }], runs: [] }] });
  const Launcher = load('sessions-plus/launcher', f.deps), view = new Launcher(); view.init({ overlay: 'launcher' }, f.cx);
  const row = view.rows().find(r => r.kind === 'command'); view.activate(row, f.cx);
  assert.deepEqual(f.calls[0], ['run', 'pane.focus', { pane: 'original-pane' }]); assert.deepEqual(f.calls[1], ['close', 'launcher']);
  const spec = f.calls[2][1]; assert.equal(spec.props.role, 'commands'); assert.equal(spec.props.commandId, 'c'); assert.deepEqual(spec.props.context, { root: '/other', on: 'remote' });
  f.calls.length = 0; f.stored.get(COMMANDS_KEY).projects[0].commands[0].version++;
  view.activate(row, f.cx); assert.match(view.error, /changed/); assert.equal(f.calls.length, 0);
});

test('launcher discovers installed agents on the chosen machine and preserves literal launch arguments', async () => {
  const f = fixture(), Launcher = load('sessions-plus/launcher', f.deps), view = new Launcher(); view.init({ overlay: 'launcher' }, f.cx);
  view.activate(view.rows().find(r => r.action === 'new-agent'), f.cx); view.activate(view.rows().find(r => r.id === 'remote/s1'), f.cx); await f.settle();
  assert.deepEqual(f.calls[0], ['known', { on: 'remote' }]); assert.equal(view.rows().length, 1); assert(find(view.render(), 'launcher-row-agent'));
  view.activate(view.rows()[0], f.cx); assert.deepEqual(f.calls.at(-1), ['run', 'tab.new', { space: 'remote/s1', argv: ['/bin/agent', '--flag'] }]);
});

test('agents dialog keeps the full list when the sidebar is hidden/narrow and closes before focusing a live agent', () => {
  const f = fixture(); f.state.agents = [{ address: 't1', pane: 'p1', space: 's1', space_name: 'Project', tab: 'tab1', title: 'Build', program: { name: 'Agent' }, status: 'blocked', seq: 1 }];
  f.state.terminals = [{ address: 't1', state: 'live' }];
  const Agents = load('sessions-plus/live-agents', f.deps), view = new Agents(); view.init({ overlay: 'dialog' }, f.cx); const tree = view.render(f.cx);
  assert.equal(find(tree, 'agents-dialog-close'), undefined); assert.equal(find(tree, 'collapse'), undefined); assert.equal(f.calls.length, 0);
  find(tree, 'live-agent-t1').events.on_click(); assert.deepEqual(f.calls, [['close', 'dialog'], ['run', 'agent.focus', { terminal: 't1' }]]);
  f.calls.length = 0; f.state.agents = []; find(tree, 'live-agent-t1').events.on_click(); assert.deepEqual(f.calls, []);
});

test('Git overview includes the captured local working folder and honors an explicitly empty saved selection', async () => {
  const f = fixture(), deps = { ...f.deps, ...overviewModel, presetState, appHome: () => '/app',
    exec: async () => ({ code: 0, stdout: JSON.stringify({ rows: [], warnings: [], limited: false, scannedAt: 1 }) }) };
  const Overview = load('sessions-plus/git-overview', deps), view = new Overview(); view.init({ context: { root: '/focused', on: null } }, f.cx); await f.settle();
  assert.deepEqual(view.roots, ['/focused', '/repo']); assert.equal(view.error, ''); assert(find(view.render(), 'overview-repos')); assert.equal(find(view.render(), 'overview-close'), undefined);
  f.stored.set(overviewModel.GIT_OVERVIEW_KEY, { roots: [] }); const empty = new Overview(); empty.init({ context: { root: '/focused' } }, f.cx); await f.settle();
  assert.deepEqual(empty.roots, []); view.close(); empty.close();
});
