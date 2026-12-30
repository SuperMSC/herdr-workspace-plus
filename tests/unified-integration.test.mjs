import { uiFunction } from "./helpers/ui-function.mjs";
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as model from '../mods/project-spaces/model.js';

function fixture(props = { unified: true }, mode = 'project', overrides = {}) {
  const calls = [], shared = new Map([[model.STATE_KEY, { mode, groups: {}, assign: {}, folded: [] }]]);
  const spaces = [{ id: 's', name: 'Demo', folder: '/demo/repo', machine: null, active: true, status: 'working', tabs: [{ id: 'tab', name: 'Task', named: true }] }];
  const agents = [{ address: 't1', space: 's', tab: 'tab', pane: 'p', status: 'working' }], terminals = [{ address: 't1', state: 'live', created_ms: 1, argv: ['claude'], cwd: '/demo/repo' }], panes = [{ pane: 'p', terminal: 't1', tab: 'tab', cwd: '/demo/repo' }], focus = { space: 's', tab: 'tab', pane: 'p', terminal: 't1' };
  const input = { on() {}, release() { calls.push('release'); } }, layout = { id: 'sidebar', size: { px: 268 }, min: 44, max: 480 };
  const dependencies = { ...model, View: class {}, props: () => props, shared: key => shared.get(key), setShared: (key, value) => shared.set(key, value), privacyGuard: () => null,
    spaces: () => spaces, agents: () => agents, terminals: () => terminals, panes: () => panes, focused: () => focus, machines: () => [], layout: () => layout, home: () => '/demo', theme: () => ({}),
    InputState: { new: () => input }, UnifiedSidebar: class { init(p) { calls.push(['init', p]); } render(frame, owner, cx) { calls.push(['render', frame, owner, cx]); return 'UNIFIED'; } close() { calls.push('close'); } },
    Menu: class { init(p) { calls.push(['menu', p]); } render() { return 'MENU'; } }, Prompt: class {}, run: (...args) => calls.push(['run', ...args]), exec: () => { throw Error('No automatic execution'); }, openMenu: (...args) => calls.push(['open-menu', ...args]), menuRows: () => 1,
  };
  Object.assign(dependencies, overrides);
  const tooltipSource = readFileSync(new URL('../mods/project-spaces/menu-tooltip.js', import.meta.url), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replaceAll('export ', '');
  Object.assign(dependencies, uiFunction('shared', 'setShared', tooltipSource + '\nreturn { menuTooltipState, menuTooltipKey, endMenuTooltip };')(dependencies.shared, dependencies.setShared));
  const source = readFileSync(new URL('../mods/project-spaces/main.js', import.meta.url), 'utf8').replace(/^import[\s\S]*?;\n/gm, '').replace('export default class', 'return class');
  const Sidebar = uiFunction(...Object.keys(dependencies), source)(...Object.values(dependencies)), sidebar = new Sidebar(), cx = { timer: { every() {} }, notify() {} };
  sidebar.init({}, cx);
  return { sidebar, cx, calls, shared, spaces, agents, terminals, panes, focus, layout };
}

test('collapsed sidebar restores the remembered expanded width, bounds invalid values and clears native collapse state', () => {
  for (const [saved, expected] of [[352, 352], [undefined, 268], [76, 268], [NaN, 268], ['352', 268], [900, 480]]) {
    const f = fixture(); f.layout.size.px = 76;
    f.shared.set('sidebar.width', saved); f.shared.set('sidebar.collapsed', true);
    f.sidebar.expandSidebar();
    assert.deepEqual(f.calls.filter(c => c[0] === 'run'), [['run', 'layout.resize', { id: 'sidebar', px: expected }]]);
    assert.equal(f.shared.get('sidebar.collapsed'), false); assert.equal(f.shared.get('sidebar.width'), saved);
  }
});

test('the rail expands to the width the Fold button saved for this layout, not an older shared one', () => {
  const key = name => JSON.stringify(['sidebar.width', name]);
  for (const [own, expected] of [[278, 278], [undefined, 336], [44, 336]]) {
    const f = fixture(); f.layout.size.px = 44;
    f.shared.set('layout', 'Agent-Workspace'); f.shared.set('sidebar.width', 336); f.shared.set(key('main'), 200); f.shared.set(key('Agent-Workspace'), own);
    f.sidebar.expandSidebar();
    assert.deepEqual(f.calls.filter(c => c[0] === 'run'), [['run', 'layout.resize', { id: 'sidebar', px: expected }]]);
  }
});

test('unified main passes one complete machine-aware snapshot and canonical project groups in both views', () => {
  for (const mode of ['project', 'status']) {
    const f = fixture(undefined, mode), before = JSON.stringify(f.shared.get(model.STATE_KEY));
    assert.equal(f.sidebar.render(f.cx), 'UNIFIED');
    const [, frame, owner, cx] = f.calls.find(call => call[0] === 'render');
    assert.equal(owner, f.sidebar); assert.equal(cx, f.cx); assert.equal(frame.state.mode, mode);
    assert.equal(frame.groups[0].name, 'repo'); assert.equal(frame.fullGroups, frame.groups);
    assert.deepEqual(frame.snapshots, { spaces: f.spaces, agents: f.agents, terminals: f.terminals, panes: f.panes, focus: f.focus });
    assert.equal(frame.density, 'detailed'); assert.equal(f.sidebar.lastRows.length, 1); assert.equal(JSON.stringify(f.shared.get(model.STATE_KEY)), before);
    assert(!f.calls.some(call => call[0] === 'run'));
    f.sidebar.viewMenu(); assert.equal(f.calls.find(call => call[0] === 'open-menu')[2].unified, true);
    f.sidebar.close(f.cx); assert(f.calls.includes('close')); assert(f.calls.includes('release'));
  }
});

test('unified menu roles bypass sidebar initialization and legacy ungrouped mode migrates only its display preference', () => {
  const menu = fixture({ role: 'view-menu', unified: true }); assert.equal(menu.sidebar.render(menu.cx), 'MENU'); assert(!menu.calls.some(call => call[0] === 'init'));
  const legacy = fixture(undefined, 'none'); assert.equal(legacy.sidebar.state().mode, 'project'); assert.deepEqual(legacy.sidebar.state().assign, {});
});

test('the owning sidebar reads external Needs attention changes from its shared filter key', () => {
  const f = fixture(); f.shared.set(model.FILTER_KEY, 'attention');
  f.sidebar.render(f.cx); assert.equal(f.calls.filter(call => call[0] === 'render').at(-1)[1].filter, 'attention');
  f.shared.set(model.FILTER_KEY, 'all'); f.sidebar.render(f.cx); assert.equal(f.calls.filter(call => call[0] === 'render').at(-1)[1].filter, 'all');
});

test('unified group folding uses its tree callback while legacy groups retain persistent folding',()=>{
 const f=fixture();f.sidebar.render(f.cx);const group=f.sidebar.lastGroups[0],before=JSON.stringify(f.shared.get(model.STATE_KEY));let folded=0;
 f.sidebar.drag={kind:'group',id:group.key};f.sidebar.dropOnGroup({...group,onFold:cx=>{assert.equal(cx,f.cx);folded++;}},f.cx);assert.equal(folded,1);assert.equal(JSON.stringify(f.shared.get(model.STATE_KEY)),before);assert.equal(f.sidebar.drag,null);
 f.sidebar.drag={kind:'group',id:group.key};f.sidebar.dropOnGroup(group,f.cx);assert(f.sidebar.state().folded.includes(group.key));
});

test('the framed unified sidebar takes its gap and corners from the selected Pane gaps set', () => {
  const element = () => {
    const node = { attrs: {}, children: [] };
    const proxy = new Proxy(node, { get(target, name) {
      if (name === 'child') return child => { target.children.push(child); return proxy; };
      if (name === 'when') return (condition, callback) => condition ? callback(proxy) : proxy;
      if (name in target) return target[name];
      return value => { target.attrs[name] = value; return proxy; };
    } });
    return proxy;
  };
  const corners = radius => ({ radii: [radius, radius, radius, radius], outside: 'chrome' });
  const options = { pane_gaps: { set: {
    roomy: { sheet: { gap: 6 }, main: { content: { pane: { gap: 6, corners: corners(9) } } }, panel: { corners: corners(11), padding: 0 } },
    bare: { main: { content: { pane: { gap: 5, corners: corners(7) } } } },
    glass: { sheet: { gap: 8 }, panel: { radius: 14, corners: null, border: { width: 1, color: 'border' }, padding: 0 } },
  } } };
  const draw = (choice, theme = { background: '#101010' }, own = null) => {
    const frames = [], f = fixture(undefined, 'project', {
      v_flex: element, layoutOptions: () => ({ pane_gaps: choice }), theme: () => theme, edges: (_t, r) => ({ edges: r }),
      UnifiedSidebar: class { init() {} render(frame) { frames.push(frame); return element(); } close() {} },
    });
    Object.assign(f.layout, own ?? { options, children: [
      { id: 'sidebar-lists', type: 'column', padding: 0, children: [] },
      { id: 'panel', type: 'column', padding: [1, 0], children: [{ id: 'panel-body', type: 'stack', children: [{ id: 'files', content: { mod: 'files-plus', props: { bare: true } } }] }] },
    ] });
    return { tree: f.sidebar.render(f.cx), frame: frames.at(-1) };
  };
  // A named choice still frames the list, with the panel's corner radius rather than a fixed 12.
  let { tree, frame } = draw('roomy');
  assert.equal(tree.attrs.id, 'workspace-project-frame'); assert.equal(tree.attrs.px, 6); assert.equal(tree.children[0].attrs.rounded, 11);
  assert.equal(tree.children[0].attrs.bg, '#101010'); assert.equal(tree.children[0].children.some(child => child.edges), false);
  // Framed: 1pt border + 31pt toolbar = the panel's 0pt padding + 32pt header.
  assert.equal(frame.headerHeight, 31);
  // Without a sheet or panel entry the pane's own gap and corners apply.
  ({ tree, frame } = draw('bare'));
  assert.equal(tree.attrs.px, 5); assert.equal(tree.children[0].attrs.rounded, 7);
  // A glass layout rounds its panel without corner cuts and gives the list its own see-through fill.
  ({ tree, frame } = draw('glass', { background: '#1c2029', glass_side: '#2a313d80', glass_rim: '#ffffff47' }));
  assert.equal(tree.children[0].attrs.rounded, 14); assert.equal(tree.children[0].attrs.bg, '#2a313d80');
  assert.deepEqual(tree.children[0].children.filter(child => child.edges), [{ edges: 13 }]);
  // Its panel has a border of its own, which moves the panel's header down by the same 1pt.
  assert.equal(frame.headerHeight, 32);
  // Where the lists lie on the window's own glass there is no card to draw, only the room around it.
  options.pane_gaps.set.frosted = { sheet: { gap: 8 }, panel: { corners: null, background: '#00000000', padding: 0 } };
  ({ tree, frame } = draw('frosted', { background: '#1a1f2900', glass_side: '#00000000', glass_rim: '#ffffff99' }));
  assert.equal(tree.attrs.id, 'workspace-project-frame'); assert.equal(tree.attrs.px, 8);
  assert.deepEqual([tree.children[0].attrs, tree.children[0].children], [{}, []]);
  assert.equal(frame.headerHeight, 32);
  // Off, or a choice the layout does not declare, leaves the list unframed.
  for (const choice of ['off', 'missing']) {
    ({ tree, frame } = draw(choice));
    assert.equal(tree.attrs.id, undefined);
    // Off: the panel keeps its 1pt top padding over the 32pt header and the list has none.
    assert.equal(frame.headerHeight, 33);
  }
  // A layout without that choice says it on its sheet and panel: the frosted window has one gap and no edge.
  const plain = border => ({ options: {}, children: [{ id: 'sheet', type: 'row', gap: 4, children: [
    { id: 'sidebar-lists', type: 'column', padding: 0, children: [] }, { id: 'panel', type: 'column', padding: 0, ...border, children: [] }] }] });
  const clear = { background: '#1a1f2900', glass_side: '#00000000', glass_rim: '#ffffff99' };
  ({ tree, frame } = draw(undefined, clear, plain({})));
  assert.equal(tree.attrs.px, 4); assert.deepEqual(tree.children[0].children, []); assert.equal(frame.headerHeight, 32);
  ({ frame } = draw(undefined, clear, plain({ border: { width: 1, color: 'border' } }))); assert.equal(frame.headerHeight, 33);
});
