import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function element() {
  const state = { childNodes: [], attrs: {}, events: {} };
  const proxy = new Proxy(state, { get(target, key) {
    if (key === "child") return value => { target.childNodes.push(value); return proxy; };
    if (key === "children") return values => { target.childNodes.push(...values); return proxy; };
    if (key === "when") return (value, fn) => value ? fn(proxy) : proxy;
    if (key in target) return target[key];
    if (String(key).startsWith("on_")) return (...args) => { target.events[key] = args.at(-1); return proxy; };
    return value => { target.attrs[key] = value; return proxy; };
  } });
  return proxy;
}
const source = readFileSync(new URL("../mods/sessions-plus/privacy.js", import.meta.url), "utf8");
const flat = node => typeof node === "string" ? [node] : node && typeof node === "object" ? [node, ...node.childNodes.flatMap(flat)] : [];
test("privacy suppresses sensitive role content across all four owned mods without rewriting targets", () => {
  let enabled = false; const closed = [];
  const deps = { div: element, h_flex: element, v_flex: element, shared: () => enabled, setShared: (_key, value) => { enabled = value; }, theme: () => ({}), closeOverlay: id => closed.push(id) };
  const api = uiFunction(...Object.keys(deps), source.replace(/^import .*;\n/gm, "").replaceAll("export ", "") + "\nreturn {privacyGuard,privacyToggle};")(...Object.values(deps));
  const p = { role: "gallery", overlay: "o", target: { title: "private-title", cwd: "/private/customer", address: "secret-machine/t1" } }, before = structuredClone(p);
  assert.equal(api.privacyGuard("Sessions", p), null); api.privacyToggle();
  const tree = api.privacyGuard("Sessions", p), strings = flat(tree).filter(node => typeof node === "string").join(" ");
  assert(!strings.includes("private-title")); assert(!strings.includes("secret-machine")); assert(!strings.includes("/private/customer"));
  assert.match(strings, /Terminal text and other Herdr panels remain visible/); assert.deepEqual(p, before);
  flat(tree).find(node => node?.attrs?.id === "screenshot-mode-close").events.on_click(); assert.deepEqual(closed, ["o"]);
  flat(tree).find(node => node?.attrs?.id === "screenshot-mode-off").events.on_click(); assert.equal(enabled, false);
  enabled = true; assert.equal(api.privacyGuard("Sessions", { role: "statusbar" }).attrs.id, "screenshot-mode-compact");
  assert.equal(api.privacyGuard("Sessions", { role: "sidebar-top" }), null, "the Fold button stays");
  for (const mod of ["files-plus", "project-spaces", "agents-plus"]) assert.equal(readFileSync(new URL(`../mods/${mod}/privacy.js`, import.meta.url), "utf8"), source);
  for (const mod of ["files-plus", "sessions-plus", "project-spaces", "agents-plus"]) {
    const main = readFileSync(new URL(`../mods/${mod}/main.js`, import.meta.url), "utf8");
    const render = main.slice(main.indexOf("  render(cx) {"));
    assert(render.indexOf("privacyGuard(") >= 0); assert(render.indexOf("privacyGuard(") < render.indexOf(".role.render(cx)" ) || !render.includes(".role.render(cx)"));
  }
});


test("Tools places every feature in a bounded scrolling list without launching an operation", () => {
  let toggled=0;const overlays=[];
  const deps={globalThis:{window:{viewport_size:()=>({width:1200,height:900})}},div:element,h_flex:element,v_flex:element,theme:()=>({}),openOverlay:s=>overlays.push(s),closeOverlay(){},settings:()=>({zoom:1}),privacyEnabled:()=>false,privacyToggle:()=>toggled++,shared:()=>undefined,AUTO_TITLES_ENABLED:"titles"};
  const source=readFileSync(new URL("../mods/sessions-plus/tools.js",import.meta.url),"utf8").replace(/^import .*;\n/gm,"").replace("export default class","return class");
  const Tools=uiFunction(...Object.keys(deps),source)(...Object.values(deps)),view=new Tools();view.init({}, {focus_handle:()=>({focus(){}})});
  const tree=view.render(),nodes=flat(tree).filter(node=>typeof node==="object");
  assert.equal(nodes.filter(node => node.attrs.w === 36 && node.attrs.h === 20).length, 6);
  const scroll=nodes.find(node=>Object.hasOwn(node.attrs,"overflow_y_scrollbar"));assert(scroll);
  assert.deepEqual(scroll.childNodes.map(node => node.attrs.id), [
    "tool-launcher", "tool-space-finder", "tool-terminal-search", "tool-docker", "tool-git-overview", "tool-usage-stats", "tool-deliverables",
    "tool-screen-picker", "tool-presets", "tool-privacy", "tool-hide-names",
  ]);
  assert.equal(overlays.length,0);nodes.find(node=>node.attrs.id==="tool-privacy").events.on_click();assert.equal(toggled,1);assert.equal(overlays.length,0);
  nodes.find(node => node.attrs.id === "tool-docker").events.on_click();
  assert.equal(overlays.length, 1);
  assert.equal(overlays[0].props.role, "docker");
});

test("Tools shows and flips the Mac switches, with staying awake off until it is asked for", () => {
  const values = new Map(), overlays = [];
  const deps={globalThis:{window:{viewport_size:()=>({width:1200,height:900})}},div:element,h_flex:element,v_flex:element,theme:()=>({}),openOverlay:s=>overlays.push(s),closeOverlay(){},settings:()=>({zoom:1}),privacyEnabled:()=>false,privacyToggle(){},shared:key=>values.get(key),setShared:(key,value)=>values.set(key,value),AUTO_TITLES_ENABLED:"titles"};
  const source=readFileSync(new URL("../mods/sessions-plus/tools.js",import.meta.url),"utf8").replace(/^import .*;\n/gm,"").replace("export default class","return class");
  const Tools=uiFunction(...Object.keys(deps),source)(...Object.values(deps)),view=new Tools();view.init({}, {focus_handle:()=>({focus(){}})});
  const chip=id=>flat(view.render()).find(node=>typeof node==="object"&&node.attrs.id==="tool-"+id),label=id=>chip(id).attrs.accessibility_label;
  assert.deepEqual(["keep-awake","dock-badge","terminal-links"].map(label),["Keep Mac awake, off","Dock badge, on","Terminal paths open here, on"]);
  for(const id of ["keep-awake","dock-badge","terminal-links"])chip(id).events.on_click();
  assert.deepEqual([...values],[["agent-workspace.keep-awake.v1",true],["agent-workspace.dock-badge.v1",false],["agent-workspace.terminal-links.v1",false]]);
  assert.deepEqual(["keep-awake","dock-badge","terminal-links"].map(label),["Keep Mac awake, on","Dock badge, off","Terminal paths open here, off"]);assert.equal(overlays.length,0);
});
