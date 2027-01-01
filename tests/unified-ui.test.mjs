import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as projectModel from "../mods/project-spaces/model.js";
import { buildGroups, DENSITY_KEY, SIDEBAR_COLUMNS, normalizeState, spacePath, echoesName } from "../mods/project-spaces/model.js";
import { DIRECTORY_PINS_KEY, normalizeDirectoryPins, setDirectoryPin } from "../mods/project-spaces/directory-pins.js";
import { unifiedRows, validateUnifiedTarget, canKeep } from "../mods/project-spaces/unified-model.js";
const program={key:"codex",name:"Codex",agent:true,shell:false,icon:null};
function fixture(on=null){
 const q=id=>on?`${on}/${id}`:id,space={id:q('s1'),machine:on,name:'Workspace',folder:'/work/app',active:true,status:'working',tabs:[{id:q('b1'),name:'Task',named:false,active:true},{id:q('b2'),name:'Shell',named:true,active:false}]};
 const terminal={address:q('t1'),created_ms:10,state:'live',pid:100,argv:['codex'],cwd:'/work/app',parent:null,name:'Agent',title:'重构模块并补充关键功能测试直到全部通过验收',program,labels:{'herdr.space':'s1','herdr.tab':'b1'}};
 const child={...terminal,address:q('t2'),created_ms:20,pid:200,name:'Worker',title:'检查边界行为并处理子任务',parent:q('t1'),labels:{}};
 const shell={...terminal,address:q('t3'),created_ms:30,pid:300,argv:['zsh'],title:'Shell',name:'Shell',program:{key:'zsh',name:'zsh',shell:true,agent:false},labels:{'herdr.space':'s1','herdr.tab':'b2'}};
 const agent={address:q('t1'),pane:q('p1'),space:space.id,tab:q('b1'),space_name:'Workspace',tab_name:'Task',title:terminal.title,status:'working',pinned:false,focused:false,seq:1,program};
 const panes=[{pane:q('p1'),terminal:terminal.address,tab:q('b1'),cwd:terminal.cwd,title:terminal.title,focused:false,branch:'main'},{pane:q('p3'),terminal:shell.address,tab:q('b2'),cwd:shell.cwd,title:'Shell',focused:false}];
 const snapshots={spaces:[space],agents:[agent],terminals:[terminal,child,shell],panes,focus:{space:space.id,tab:q('b1'),pane:q('p1'),terminal:terminal.address}};
 const groups=buildGroups([{w:space,i:0,g:null,place:space.folder}],normalizeState({mode:'project'}));
 return{snapshots,groups,terminal,child,agent,space};
}
function element(){const node={attrs:{},events:{},childNodes:[]};const proxy=new Proxy(node,{get(object,key){if(key==='child')return value=>{object.childNodes.push(value);return proxy;};if(key==='children')return values=>{object.childNodes.push(...values);return proxy;};if(key==='when')return (value,callback)=>value?callback(proxy):proxy;if(String(key).startsWith('on_'))return (...args)=>{object.events[key]=args.at(-1);return proxy;};if(key in object)return object[key];return value=>{object.attrs[key]=value;return proxy;};}});return proxy;}
const flow=node=>node.childNodes.filter(child=>!child||typeof child!=='object'||!Object.hasOwn(child.attrs,'absolute'));
const nodes=node=>!node||typeof node!=='object'?[]:[node,...node.childNodes.flatMap(nodes)];
const source=readFileSync(new URL('../mods/project-spaces/unified.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace('export default class','return class');
function harness({on=null,look={},front={active:true},colors={}}={}){
 const f=fixture(on),calls=[],orders=[],storage=new Map(),notifications=[],timers=[];let rendering=false,modelCalls=0,clock=100000,state=normalizeState({mode:'project'});
 const cx={timer:{after(ms,callback){assert(ms>=0);const timer={at:clock+ms,callback};timers.push(timer);return{cancel(){const index=timers.indexOf(timer);if(index>=0)timers.splice(index,1);}};}},focus_handle:()=>({release(){}}),notify(){assert(!rendering,'render must not notify');notifications.push(1);},stop_propagation(){}};
 class FixtureDate extends Date { static now(){return clock;} }
 const flush=()=>{for(let round=0;round<20;round++){const index=timers.findIndex(timer=>timer.at<=clock);if(index<0)return;timers.splice(index,1)[0].callback(cx);}throw new Error("Fixture timer loop");};
 const deps={...projectModel,layoutOptions:()=>look,checking:()=>true,window:()=>front,ScrollHandle:{new:()=>({scroll_to_item(index){view.scrolled=index;}})},openOverlay:args=>calls.push(["overlay",args]),FILTER_KEY:projectModel.FILTER_KEY,Date:FixtureDate,div:element,svg:path=>element().file(path),image:path=>element().file(path),h_flex:element,v_flex:element,Input:{new:element},Popover:{new:id=>{const p=element().id(id);p.trigger=value=>p.child(value);p.content=value=>p.attrs.open?p.child(value):p;return p;}},DENSITY_KEY,SIDEBAR_COLUMNS,spacePath,echoesName,DIRECTORY_PINS_KEY,normalizeDirectoryPins,setDirectoryPin,
  agents:()=>f.snapshots.agents,terminals:()=>f.snapshots.terminals,spaces:()=>f.snapshots.spaces,panes:()=>f.snapshots.panes,focused:()=>f.snapshots.focus,theme:()=>({working:'#147',dim:'#777',idle:'#666',raised:'#111',selected:'#225',border:'#333',hover:'#444',accent:'#5bf',background:'#050',muted:'#888',foreground:'#eee',...colors}),shared:key=>storage.get(key),setShared(key,value){assert(!rendering);storage.set(key,value);},run(...args){assert(!rendering);calls.push(args);},setAgentOrder:value=>orders.push(value),validateUnifiedTarget,canKeep,
  unifiedRows:input=>{modelCalls++;return unifiedRows(input);}};
 const Class=uiFunction(...Object.keys(deps),source)(...Object.values(deps)),view=new Class();view.init({},cx);
 const owner={expandSidebar(){calls.push(['expand-sidebar']);},lastGroups:f.groups,lastRows:f.groups.flatMap(group=>group.rows),queryInput:{},projectFilter:'all',drag:null,state:()=>state,save(value){assert(!rendering);state=value;},viewMenu(){calls.push(['menu']);},spaceMenu(row){calls.push(['space-menu',row.w.id]);},groupMenu(group){calls.push(['group-menu',group.key]);},groupHead(group,_st,_t,_index,_density,_tree,pin){return element().id('owner-group-'+group.key).child(group.name).when(Boolean(pin),el=>el.child(pin));},row(row,_group,_st,_t,_density,_tree,pin){return element().id('owner-space-'+row.w.id).child(row.w.name).when(Boolean(pin),el=>el.child(pin));}};
 const frame=()=>({state,density:storage.get(DENSITY_KEY)||'detailed',query:owner.queryText||'',filter:owner.projectFilter,collapsed:false,headerHeight:32,groups:f.groups,fullGroups:f.groups,snapshots:f.snapshots});
 return{...f,view,owner,cx,calls,orders,storage,notifications,frame,modelCalls:()=>modelCalls,now:()=>clock,advance(ms){clock+=ms;flush();},render(patch={},elapsed=200){clock+=elapsed;const current={...frame(),...patch};let tree;for(let round=0;round<4;round++){rendering=true;try{tree=view.render(current,owner,cx);}finally{rendering=false;}if(!timers.some(timer=>timer.at<=clock))break;flush();}return tree;},open(id){const item=nodes(this.render()).find(node=>node.attrs.id===id);assert(item,`missing ${id}`);item.events.on_open_change(true,cx);},click(id,patch={}){const item=nodes(this.render(patch)).find(node=>node.attrs.id===id);assert(item,`missing ${id}`);item.events.on_click({},cx);}};
}
test('unified UI shares search/view controls and reads common density and caches model work without side effects during render',()=>{
 const f=harness();f.render();f.render();assert.equal(f.modelCalls(),1);assert.equal(f.calls.length,0);assert(f.orders[0].includes('t1'));
 f.storage.set(DENSITY_KEY,'compact');assert.equal(f.frame().density,'compact');f.open('unified-view-menu');f.click('unified-view-menu-status');assert.equal(f.owner.state().mode,'status');
 f.open('unified-view-menu');f.click('unified-view-menu-project');f.open('unified-filter-menu');f.click('unified-filter-menu-attention');assert.equal(f.owner.projectFilter,'attention');assert.equal(f.calls.length,0);
 f.click('unified-new-space');assert.deepEqual(f.calls,[['space.new']]);
});
test('expanded rows keep their hover card inside the sidebar, while the rail shows it in full',()=>{
 const f=harness({colors:{glass_side:'#2a313d80',glass_rim:'#ffffff47'}}),card=(patch,id)=>nodes(f.render(patch)).find(node=>node.attrs.id==='workspace-hover-'+id);
 f.render();const {id}=f.view.result.rows.find(row=>row.address==='t1');f.view.hoverRow({id},true,f.cx);const entity=()=>nodes(f.render()).find(node=>node.attrs.id==='unified-entity-'+id);
 for(const width of [320,150,240]){entity().events.on_size_change({width,height:38},f.cx);assert.equal(card({},'entity-'+id).hoverContent.attrs.max_w,width);}
 assert.equal(card({collapsed:true},'rail-'+id).hoverContent.attrs.max_w,364);
 for(const id of ['unified-settings','unified-toggle-all'])assert.equal(card({},'hint-'+id).attrs.anchor,'top_right');
});
test('agent navigation and pin revalidate exact live identity, ownership and remote machine',()=>{
 const f=harness({on:'server'});f.render();const row=f.view.result.rows.find(row=>row.address==='server/t1');assert(row);
 f.view.navigate(row,f.cx);assert.deepEqual(f.calls[0],['pane.focus',{terminal:'server/t1'}]);
 f.agent.pinned=true;f.view.pin(row,f.cx);assert.deepEqual(f.calls[1],['terminal.pin',{terminal:'server/t1',pinned:false}]);
 f.terminal.created_ms=999;f.view.navigate(row,f.cx);f.view.pin(row,f.cx);assert.equal(f.calls.length,2);assert.match(f.view.error,/changed/);
});
test('Needs attention writes the shared filter and its visible task still jumps to the verified agent',()=>{
 const f=harness();f.agent.status='blocked';f.open('unified-filter-menu');f.click('unified-filter-menu-attention');
 assert.equal(f.storage.get(projectModel.FILTER_KEY),'attention');f.render();const row=f.view.result.rows.find(row=>row.address==='t1');assert(row);assert.equal(row.status,'blocked');
 f.click('unified-entity-'+row.id);assert.deepEqual(f.calls,[['pane.focus',{terminal:'t1'}]]);
 f.click('unified-clear-filter');assert.equal(f.storage.get(projectModel.FILTER_KEY),'all');
});
test('explicit child nodes without panes peek, and changed parent identity blocks stale actions',()=>{
 const f=harness();f.render();const row=f.view.result.rows.find(row=>row.address==='t2');assert(row);
 f.view.navigate(row,f.cx);assert.deepEqual(f.calls[0],['terminal.peek',{terminal:'t2'}]);
 f.child.parent='t3';f.view.navigate(row,f.cx);assert.equal(f.calls.length,1);assert.match(f.view.error,/changed/);
});
test('Detailed and Compact task titles truncate to one line with the full task in the tooltip and pin on hover',()=>{
 const title='重构模块并补充关键功能测试直到全部通过验收'.repeat(20);
 const f=harness();f.agent.title=title;const tree=f.render(),row=f.view.result.rows.find(row=>row.address==='t1'),task=nodes(tree).find(node=>node.attrs.id===`unified-task-${row.id}`);
 assert(!Object.hasOwn(task.attrs,"h"));assert(!Object.hasOwn(task.attrs,'max_h'));assert(!Object.hasOwn(task.attrs,'whitespace_normal'));assert.equal(task.attrs.line_height,"16px");assert(Object.hasOwn(task.attrs,'truncate'));
 assert(!nodes(tree).some(node=>node.attrs.id===`unified-meta-${row.id}`));
 assert(!nodes(tree).some(node=>node.attrs.id===`unified-pin-${row.id}`));
 const entity=nodes(tree).find(node=>node.attrs.id===`unified-entity-${row.id}`);entity.events.on_hover(true,f.cx);
 assert(entity.attrs.tooltip.includes(title));assert(entity.attrs.tooltip.length<=5000);
 assert(nodes(f.render()).some(node=>node.attrs.id===`unified-pin-${row.id}`));
 const compact=f.render({density:'compact'}),compactTask=nodes(compact).find(node=>node.attrs.id===`unified-task-${row.id}`),compactEntity=nodes(compact).find(node=>node.attrs.id===`unified-entity-${row.id}`);
 assert.equal(compactEntity.attrs.h,28);assert(Object.hasOwn(compactTask.attrs,'truncate'));assert(!Object.hasOwn(compactTask.attrs,'h'));
});

test("verified task names replace CLI chrome and keep manual titles, search, operation expiry and time", () => {
  for (const provider of ["codex", "agy"]) {
    const f = harness();
    f.terminal.foreground = { pid: 81 };
    f.terminal.title = f.agent.title = provider === "codex" ? "~/repo | Context 31% used" : "Antigravity CLI";
    f.agent.since = f.now() - 65000;
    f.space.tabs[0].changed_at = f.now() - 10000;
    const entry = { provider, task: "Audit widgets", inferred: true, shown: f.agent.title, pid: 81, used: 42000, window: 100000,
      at: f.now(), model: "model", effort: "high", operation: "Editing", operationAt: f.now() };
    f.storage.set("sessions-plus.live.v1", { "t1@10": entry });
    const lines = (patch = {}) => {
      const tree = f.render(patch), row = f.view.result.rows.find(row => row.address === "t1");
      const line = prefix => nodes(tree).find(n => n.attrs.id === "unified-" + prefix + "-" + row.id)?.childNodes[0];
      return [line("task"), line("meta")];
    };
    assert.deepEqual(lines(), ["Audit widgets", "Editing · model · high · for 1m"]);
    assert.equal(lines({ query: "widgets" })[0], "Audit widgets");
    entry.used = null;
    assert.deepEqual(lines({ query: "widgets" }), ["Audit widgets", "Editing · model · high · for 1m"]);
    assert(!nodes(f.render()).some(n => n.attrs.id === "unified-context-agent:t1"));
    entry.used = 42000;
    f.advance(46000);
    assert.match(lines()[1], /^Working · model · high/);
    entry.childWorking = true;
    assert.match(lines()[1], /^Subagent · model · high/);
    f.space.tabs[0].named = true; f.space.tabs[0].name = "Manual";
    assert.equal(lines()[0], "Manual");
    f.space.tabs[0].named = false;
    f.agent.pane_name = "Pinned name";
    assert.equal(lines()[0], "Pinned name");
    assert.equal(lines({ query: "Pinned name" })[0], "Pinned name");
    f.agent.pane_name = null;
    f.terminal.foreground.pid++;
    assert.equal(lines()[0], f.agent.title);
  }
});

test('single-agent tab timestamps supply relative activity and running duration without provider or shell sublines',()=>{
 const f=harness();f.advance(1000000);f.space.tabs[0].working_since=920000;f.space.tabs[0].changed_at=1000000;
 let tree=f.render(),row=f.view.result.rows.find(row=>row.address==='t1'),meta=nodes(tree).find(node=>node.attrs.id==='unified-meta-'+row.id);
 assert.deepEqual(meta.childNodes,['for 3m']);assert.equal(meta.attrs.tooltip,'Tab working for 3m');const before=f.modelCalls();
 f.space.tabs[0].working_since=980000;tree=f.render();assert.equal(f.modelCalls(),before+1);assert.deepEqual(nodes(tree).find(node=>node.attrs.id==='unified-meta-'+row.id).childNodes,['for 2m']);
 f.agent.status='idle';f.space.tabs[0].changed_at=920000;tree=f.render();meta=nodes(tree).find(node=>node.attrs.id==='unified-meta-'+row.id);assert.deepEqual(meta.childNodes,['3m ago']);assert.equal(meta.attrs.tooltip,'Tab activity 3m ago');
 assert(!nodes(tree).some(node=>node.attrs.id==='unified-meta-agent:t3'));assert(!nodes(f.render({density:'compact'})).some(node=>node.attrs.id==='unified-meta-'+row.id));
 f.space.tabs[0].changed_at=null;assert(!nodes(f.render()).some(node=>node.attrs.id==='unified-meta-'+row.id));
 const future={...row,agent:true,activityAt:2000000};assert.equal(f.view.activity(future),null);
});

test('changed activity labels include ago while working labels read as elapsed durations',()=>{
 const f=harness();f.advance(12*60*60*1000);f.agent.status='idle';f.space.tabs[0].changed_at=100000+60*60*1000;
 let tree=f.render(),row=f.view.result.rows.find(row=>row.address==='t1'),meta=nodes(tree).find(node=>node.attrs.id==='unified-meta-'+row.id);assert.deepEqual(meta.childNodes,['11h ago']);assert.equal(meta.attrs.tooltip,'Tab activity 11h ago');
 f.agent.status='working';f.space.tabs[0].working_since=100000+12*60*60*1000-3*60*1000;tree=f.render();meta=nodes(tree).find(node=>node.attrs.id==='unified-meta-'+row.id);assert.deepEqual(meta.childNodes,['for 3m']);assert.equal(meta.attrs.tooltip,'Tab working for 3m');
});
test('done stays in its status branch while focused until the user leaves, with no cross-incarnation hold',()=>{
 const f=harness();f.agent.status='done';f.agent.focused=true;f.render({state:{...f.owner.state(),mode:'status'}});
 f.agent.status='idle';f.render({state:{...f.owner.state(),mode:'status'}});assert.equal(f.view.result.rows.find(row=>row.address==='t1').status,'done');
 f.agent.focused=false;f.render({state:{...f.owner.state(),mode:'status'}});assert.equal(f.view.result.rows.find(row=>row.address==='t1').status,'idle');
 f.agent.status='done';f.agent.focused=true;f.render();f.agent.status='idle';f.terminal.created_ms=1000;f.render();assert.equal(f.view.result.rows.find(row=>row.address==='t1').status,'idle');
});
test('project source rows retain owner drawing while Status uses navigation and paged child folding',()=>{
 const f=harness();f.groups[0].custom=true;const tree=f.render();assert(nodes(tree).some(node=>String(node.attrs.id||'').startsWith('owner-group-')));assert(nodes(tree).some(node=>String(node.attrs.id||'').startsWith('owner-space-')));
 const row=f.view.result.rows.find(row=>row.address==='t1');f.view.fold(row,f.cx);f.render();assert(!f.view.result.rows.some(row=>row.address==='t2'));
 f.view.fold(f.view.result.rows.find(row=>row.address==='t1'),f.cx);f.render();assert(f.view.result.rows.some(row=>row.address==='t2'));
 const status=f.render({state:{...f.owner.state(),mode:'status'}});assert(!nodes(status).some(node=>String(node.attrs.id||'').startsWith('owner-space-')));
});


test('cache follows child raw pin, ownership labels, display program metadata and new empty workspaces',()=>{
 const f=harness();f.render();const initial=f.modelCalls();
 f.child.labels['herdr.pinned']='true';f.render();assert.equal(f.modelCalls(),initial+1);assert.equal(f.view.result.counts.pinned,1);
 const row=f.view.result.rows.find(row=>row.address==='t2');f.view.pin(row,f.cx);assert.deepEqual(f.calls.at(-1),['terminal.pin',{terminal:'t2',pinned:false}]);
 f.agent.program={...f.agent.program,name:'Renamed display program'};f.render();assert(f.view.result.rows.find(row=>row.address==='t1').metadata.includes('Renamed display program'));
 f.child.labels['herdr.space']='missing-space';f.child.labels['herdr.tab']='b1';f.render();assert(f.view.result.rows.find(row=>row.address==='t2').target.disabled);
 f.snapshots.spaces.push({id:'new-empty',machine:null,name:'New empty workspace',folder:'/new-empty',active:false,tabs:[]});f.render();assert(f.view.result.rows.some(row=>row.target?.space==='new-empty'));
});


test('partial Git-wait source rows use readonly navigation instead of production main drag/menu methods',()=>{
 const mainSource=readFileSync(new URL('../mods/project-spaces/main.js',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export default class','return class');
 const Main=uiFunction('View',mainSource)(class{}),f=harness();let groupCalls=0,rowCalls=0;
 Object.setPrototypeOf(f.owner,Main.prototype);f.owner.groupHead=function(...args){groupCalls++;return Main.prototype.groupHead.apply(this,args);};f.owner.row=function(...args){rowCalls++;return Main.prototype.row.apply(this,args);};
 f.groups=[];f.owner.lastGroups=[];f.owner.lastRows=[];const tree=f.render();
 assert.equal(groupCalls,0);assert.equal(rowCalls,0);
 const row=f.view.result.rows.find(row=>row.kind==='space'),element=nodes(tree).find(node=>node.attrs.id===`unified-entity-${row.id}`);assert(element);
 assert(!element.events.on_mouse_down);assert(!element.events.on_mouse_move);assert(!element.events.on_mouse_up);
 element.events.on_click({},f.cx);assert.deepEqual(f.calls.at(-1),['space.select',{id:'s1'}]);
});


test('clicking Done retains its branch when the native focus update immediately reports Idle',()=>{
 const f=harness();f.agent.status='done';f.render({state:{...f.owner.state(),mode:'status'}});const row=f.view.result.rows.find(row=>row.address==='t1');
 f.view.navigate(row,f.cx);f.agent.status='idle';f.agent.focused=true;f.render({state:{...f.owner.state(),mode:'status'}});assert.equal(f.view.result.rows.find(row=>row.address==='t1').status,'done');
 f.agent.focused=false;f.render({state:{...f.owner.state(),mode:'status'}});assert.equal(f.view.result.rows.find(row=>row.address==='t1').status,'idle');
});


test('a single snapshot event inside the throttle window schedules a future projection without another redraw',()=>{
 const f=harness();f.render();f.advance(150);assert.equal(f.view.pending,false);const before=f.modelCalls();
 f.agent.title='Only event inside cooldown';f.render({},0);assert.equal(f.modelCalls(),before);assert.equal(f.view.pending,true);
 f.advance(149);assert.equal(f.modelCalls(),before);f.advance(1);assert.equal(f.modelCalls(),before+1);
 assert.equal(f.view.result.rows.find(row=>row.address==='t1').taskTitle,'Only event inside cooldown');assert.equal(f.view.pending,false);
});


test('density stays in the existing workspace menu while the toolbar has one search and one view picker',()=>{
 const f=harness(),tree=f.render(),all=nodes(tree),controls=all.find(node=>node.attrs.id==='unified-controls');
 assert(!all.some(node=>['unified-density','unified-view-segments','unified-filter-segments'].includes(node.attrs.id)));
 assert.equal(controls.childNodes[0].attrs.id,'unified-toolbar');assert(!all.some(node=>node.attrs.id==='unified-search'));f.click('unified-search-toggle');assert.equal(f.owner.searchOpen,true);let search=nodes(f.render()).find(node=>node.attrs.id==='unified-search');assert(search);assert.equal(search.attrs.h,28);f.click('unified-search-toggle');assert.equal(f.owner.searchOpen,false);assert(!nodes(f.render()).some(node=>node.attrs.id==='unified-search'));f.owner.queryText='bash';assert(nodes(f.render()).some(node=>node.attrs.id==='unified-search'));f.owner.queryText='';
 assert(!all.some(node=>node.attrs.id==='unified-filter-chip'));f.click('unified-settings');assert.deepEqual(f.calls,[['menu']]);assert.equal(f.storage.size,0);
 f.open('unified-filter-menu');f.click('unified-filter-menu-attention');let chip=nodes(f.render()).find(node=>node.attrs.id==='unified-filter-chip');assert(chip);assert(chip.childNodes.some(node=>node.childNodes?.includes('Needs attention')));assert.equal(f.view.toolbarMenu,null);
 f.click('unified-clear-filter');assert.equal(f.owner.projectFilter,'all');assert(!nodes(f.render()).some(node=>node.attrs.id==='unified-filter-chip'));
});


test('canonical project, space and merged-agent title columns advance on the same 20px tree grid',()=>{
 const mainSource=readFileSync(new URL('../mods/project-spaces/main.js',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export default class','return class');
 const deps={...projectModel,View:class{},div:element,svg:element,h_flex:element,v_flex:element,shared:()=>({})};
 const Main=uiFunction(...Object.keys(deps),mainSource)(...Object.values(deps)),f=harness();
 const extra={id:'s2',machine:null,name:'GPipline',folder:'/work/gpipline',active:false,tabs:[]};f.snapshots.spaces.push(extra);
 const other=buildGroups([{w:extra,i:1,g:null,place:extra.folder}],normalizeState({mode:'project'}))[0].rows[0];
 f.groups[0].name='OrbStack';f.groups[0].custom=true;f.groups[0].rows.push(other);f.owner.lastGroups=f.groups;f.owner.lastRows=f.groups.flatMap(group=>group.rows);f.owner.home='/Users/demo';
 Object.setPrototypeOf(f.owner,Main.prototype);delete f.owner.row;delete f.owner.groupHead;const tree=f.render(),all=nodes(tree);
 const group=f.view.result.rows.find(row=>row.kind==='group'),space=f.view.result.rows.find(row=>row.kind==='space'&&row.spaceId==='s1'),agent=f.view.result.rows.find(row=>row.address==='t1');
 assert.equal(group.depth,0);assert.equal(space.depth,1);assert.equal(agent.depth,2);
 const groupWrap=all.find(node=>node.attrs.id===`unified-group-${group.id}`),head=nodes(groupWrap).find(node=>String(node.attrs.id||'').startsWith('group-'));
 const groupX=groupWrap.attrs.pl+head.attrs.pl+head.childNodes[0].attrs.w+head.attrs.gap+(head.childNodes[1].attrs.w||head.childNodes[1].attrs.size)+(head.childNodes[1].attrs.mr||0)+head.attrs.gap;
 const spaceWrap=all.find(node=>node.attrs.id===`unified-space-${space.id}`),nativeSpace=nodes(spaceWrap).find(node=>node.attrs.id==='space-s1');
 const spaceX=spaceWrap.attrs.pl+flow(spaceWrap)[0].attrs.w+spaceWrap.attrs.gap+nativeSpace.attrs.pl+nativeSpace.childNodes[0].attrs.w+(nativeSpace.childNodes[0].attrs.mr||0)+nativeSpace.attrs.gap;
 const task=all.find(node=>node.attrs.id===`unified-entity-${agent.id}`),taskX=task.attrs.pl+flow(task)[0].attrs.w+task.attrs.gap+flow(task)[1].attrs.w+(flow(task)[1].attrs.mr||0)+task.attrs.gap;
 assert.deepEqual([groupX,spaceX,taskX],[53,73,93]);assert.equal(spaceX-groupX,20);assert.equal(taskX-spaceX,20);
 assert.equal(nativeSpace.attrs.h,38);assert.equal(flow(spaceWrap)[0].attrs.h,18);assert.equal(flow(spaceWrap)[0].attrs.mt,3);const compactTree=f.render({density:'compact'}),compact=nodes(compactTree).find(node=>node.attrs.id==='space-s1'),compactWrap=nodes(compactTree).find(node=>node.attrs.id===`unified-space-${space.id}`);assert.equal(compact.attrs.h,28);assert.equal(flow(compactWrap)[0].attrs.mt,4);
 const legacy=Main.prototype.row.call(f.owner,space.sourceSpace,space.sourceGroup,{...f.owner.state(),mode:'project'},{},'compact');assert.equal(legacy.attrs.pl,26);
});

test('project task metadata prefers even empty inline values while every tooltip retains full context',()=>{
 const f=harness();f.render();const row=f.view.result.rows.find(row=>row.address==='t1');assert.equal(typeof row.inlineMetadata,'string');
 assert.equal(f.view.metadata(row),row.inlineMetadata);assert.equal(f.view.metadata(row,true),row.metadata);
 const empty={...row,inlineMetadata:''};assert.equal(f.view.metadata(empty),'');
 const tree=f.view.entityRow(empty,0,f.frame(),f.cx),strings=nodes(tree).flatMap(node=>node.childNodes.filter(child=>typeof child==='string')).join(' ');
 assert(!strings.includes(row.metadata));assert(tree.attrs.tooltip.includes(row.metadata));
 const promoted={...row,inlineMetadata:undefined};assert.equal(f.view.metadata(promoted),'');assert.equal(f.view.metadata(promoted,true),row.metadata);
});


test('visible tree guides are finite, per-row and event-free without changing captured actions',()=>{
 const f=harness();f.render();const original=f.view.result.rows.find(row=>row.address==='t1'),row={...original,depth:2,displayDepth:2},before=structuredClone(row);
 const tree=f.view.entityRow(row,0,f.frame(),f.cx),guides=nodes(tree).filter(node=>String(node.attrs.id||'').startsWith('unified-guide-'));
 assert.deepEqual(guides.map(node=>node.attrs.left),[13,33]);assert(guides.every(node=>node.attrs.w===0&&node.attrs.border_l===1&&Object.keys(node.events).length===0));
 assert.deepEqual(row,before);tree.events.on_click({},f.cx);assert.deepEqual(f.calls.at(-1),['pane.focus',{terminal:'t1'}]);
 const deep=f.view.entityRow({...row,depth:1000,displayDepth:1000},0,f.frame(),f.cx);assert.equal(nodes(deep).filter(node=>String(node.attrs.id||'').startsWith('unified-guide-')).length,4);
 f.view.page=9;const onAnotherPage=f.view.entityRow(row,0,f.frame(),f.cx);assert.deepEqual(nodes(onAnotherPage).filter(node=>String(node.attrs.id||'').startsWith('unified-guide-')).map(node=>node.attrs.left),[13,33]);
});

test('tree guide spans meet across row spacing and restart at project and section boundaries',()=>{
 for(const density of ['detailed','compact'])for(const mode of ['project','status'])for(const pinned of [false,true]){
  const f=harness();f.groups[0].custom=true;f.agent.pinned=pinned;
  const tree=f.render({density,state:{...f.owner.state(),mode}}),list=nodes(tree).find(n=>n.attrs.id==='unified-sidebar-rows'),rows=f.view.result.rows;
  assert.equal(list.childNodes.length,rows.length);let y=0,previous=new Map(),joined=0,restarted=0;
  for(let i=0;i<rows.length;i++){
   const row=rows[i],el=list.childNodes[i],height=29+(i%3)*17;
   y+=(i?list.attrs.gap:0)+(el.attrs.mt||0);const current=new Map();
   for(const guide of nodes(el).filter(n=>String(n.attrs.id||'').startsWith('unified-guide-'+row.id+'-'))){
    const start=y+(guide.attrs.top||0),end=y+height-(guide.attrs.bottom||0);
    if(previous.has(guide.attrs.left)){assert.equal(start,previous.get(guide.attrs.left),'same ancestor guide must have no blank pixels between rows');joined++;}
    else{assert.equal(start,y,'a new ancestor guide must not extend into its parent header or a different branch');restarted++;}
    current.set(guide.attrs.left,end);
   }
   if(['section','group'].includes(row.kind)&&row.depth===0)assert.equal(current.size,0,'project and section headings break unrelated branches');
   previous=current;y+=height;
  }
  assert(joined>0);assert(restarted>0);
  const firstWithGuide=rows.findIndex(row=>row.depth>0),row=rows[firstWithGuide];
  f.view.result={...f.view.result,rows:[row]};
  assert(f.view.guides(row,{},0).every(guide=>guide.attrs.top===0),'a fresh page must not connect beyond its first visible row');
 }
});

test('ordinary terminals omit agent status in both densities and the collapsed rail',()=>{
 const f=harness();f.render();const original=f.view.result.rows.find(row=>row.address==='t1'),row={...original,title:'zsh',taskTitle:'zsh',agent:false,kind:'terminal',status:'unknown',actualStatus:'unknown',branchStatus:'unknown',inlineMetadata:'zsh',program:{name:'zsh',shell:true},target:{...original.target,kind:'terminal',agent:false}};
 const tree=f.view.entityRow(row,0,f.frame(),f.cx),task=nodes(tree).find(node=>node.attrs.id===`unified-task-${row.id}`),allText=nodes(tree).flatMap(node=>node.childNodes.filter(value=>typeof value==='string')).join(' ');
 assert(!Object.hasOwn(tree.attrs,'h'));assert.equal(tree.attrs.min_h,26);assert(Object.hasOwn(tree.attrs,'items_start'));assert(Object.hasOwn(task.attrs,'truncate'));assert(!Object.hasOwn(task.attrs,'max_h'));assert(!Object.hasOwn(task.attrs,'h'));
 assert(!nodes(tree).some(node=>node.attrs.id===`unified-meta-${row.id}`));assert(!allText.includes('Unknown'));assert(!allText.includes('Idle'));assert(!tree.attrs.tooltip.includes('Unknown'));
 for(const density of ['detailed','compact'])for(const status of ['unknown','working','blocked','done','idle']){const plain=f.view.entityRow({...row,status,branchStatus:status},0,{...f.frame(),density},f.cx);assert(!nodes(plain).some(n=>n.attrs.id==='unified-status-slot-'+row.id));assert.equal(nodes(plain).find(n=>n.attrs.id==='unified-actions-'+row.id).attrs.w,19);}
 const shellRow=f.view.result.rows.find(r=>r.address==='t3');assert(shellRow&&!shellRow.agent);const rail=nodes(f.render({collapsed:true})).find(n=>n.attrs.id==='unified-rail-'+shellRow.id);assert(rail);assert(!rail.attrs.tooltip.includes('Unknown'));assert(!nodes(rail).some(n=>n.attrs.id==='unified-rail-status-'+shellRow.id));
 const icon=nodes(tree).find(node=>node.attrs.id===`unified-icon-${row.id}`);assert.equal(icon.attrs.h,16);assert.equal(icon.attrs.mr,3);
 const process={...row,title:'Editor',program:{name:'Vim',shell:false,agent:false},inlineMetadata:'Vim',activityAt:1};assert(!nodes(f.view.entityRow(process,0,f.frame(),f.cx)).some(node=>node.attrs.id===`unified-meta-${row.id}`));
});

test('Idle and working agents keep a glyph without the word in both densities and the collapsed rail',()=>{
 const f=harness();f.render();const row=f.view.result.rows.find(row=>row.address==='t1');
 for(const density of ['detailed','compact'])for(const status of ['idle','working','blocked','done','unknown']){
  const tree=f.view.entityRow({...row,status,branchStatus:status},0,{...f.frame(),density},f.cx),all=nodes(tree),word=density==='detailed'&&!['idle','working'].includes(status),find=id=>all.find(n=>n.attrs.id===id+row.id);
  assert.equal(find('unified-actions-').attrs.w,word?19+3+72:19);
  if(word){assert.equal(find('unified-status-slot-').attrs.w,72);assert.equal(find('unified-agent-pin-slot-').attrs.size,19);assert(!find('unified-shared-slot-'));}
  else{assert.equal(find('unified-shared-slot-').attrs.size,19);assert(!find('unified-status-slot-'));assert(!find('unified-agent-pin-slot-'));}
  assert.equal(find('unified-status-glyph-').attrs.accessibility_label,find('unified-status-').attrs.tooltip);
  assert(all.some(n=>n.attrs.id==='unified-status-'+row.id));
  assert.equal(all.find(n=>n.attrs.id==='unified-status-'+row.id).attrs.tooltip,status==='idle'?'Idle':status==='blocked'?'Needs you':status[0].toUpperCase()+status.slice(1));
  if(word)assert(all.find(n=>n.attrs.id==='unified-status-text-'+row.id).childNodes.includes(status==='blocked'?'Needs you':status[0].toUpperCase()+status.slice(1)));
  else assert(!all.some(n=>n.attrs.id==='unified-status-text-'+row.id));
 }
 f.agent.status='idle';const rail=nodes(f.render({collapsed:true})).find(n=>n.attrs.id==='unified-rail-'+row.id),slot=nodes(rail).find(n=>n.attrs.id==='unified-rail-status-'+row.id);assert(Object.hasOwn(slot.attrs,'bg'));assert(rail.attrs.tooltip.includes('Idle'));
});

test('Pinned and attention sections are compact separated headings rather than workspace cards',()=>{
 const f=harness();f.agent.pinned=true;const root=f.render();const section=f.view.result.rows.find(row=>row.kind==='section'&&row.title==='Pinned');assert(section);
 const tree=f.view.draw(section,0,f.frame(),f.owner,f.cx,{groups:new Set(f.groups.map(group=>group.key)),spaces:new Set(f.owner.lastRows.map(row=>row.w.id))});
 assert.equal(tree.attrs.h,27);assert(!Object.hasOwn(tree.attrs,'border_t'));assert(!Object.hasOwn(tree.attrs,'bg'));assert.equal(tree.attrs.text_size,10.5);
 const later=f.view.draw(section,3,f.frame(),f.owner,f.cx,{groups:new Set(),spaces:new Set()});const id='unified-divider-'+section.id;
 assert(!nodes(tree).some(n=>n.attrs.id===id));
 const inset=nodes(root).find(n=>n.attrs.id==='unified-sidebar-rows').attrs.px;
 const line=nodes(later).find(n=>n.attrs.id===id);
 assert.equal(line.attrs.h,1);assert.equal(line.attrs.left,-inset);assert.equal(line.attrs.right,-inset);
 assert.equal(tree.attrs.pl,later.attrs.pl);assert.equal(tree.attrs.pr,later.attrs.pr);
});


test('promoted tasks keep remote, manual and provider context in tooltips while omitting the metadata subline',()=>{
 const f=harness({on:'server'});f.render();const original=f.view.result.rows.find(row=>row.address==='server/t1'),row={...original,inlineMetadata:undefined};
 row.sourceGroup={...row.sourceGroup,name:'Workspace'};row.sourceSpace={...row.sourceSpace,w:{...row.sourceSpace.w,tabs:[{id:row.tabId,name:'Release review',named:true}]}};
 const before=structuredClone(row);assert.equal(f.view.metadata(row),'');assert.equal(f.view.metadata(row,true),row.metadata);assert.deepEqual(row,before);
 for(const name of ['Codex','codex','1']){const generic={...row,sourceSpace:{...row.sourceSpace,w:{...row.sourceSpace.w,tabs:[{id:row.tabId,name,named:true}]}}};assert.equal(f.view.metadata(generic),'');assert.equal(f.view.metadata(generic,true),row.metadata);}
 const local={...row,on:null,target:{...row.target,on:null}};assert.equal(f.view.metadata(local),'');
 assert.equal(f.view.metadata({...row,inlineMetadata:''}),'');assert.equal(f.view.metadata({...row,sourceSpace:null}),'');
 const tree=f.view.entityRow(row,0,f.frame(),f.cx);assert(!nodes(tree).some(node=>node.attrs.id==='unified-meta-'+row.id));assert(tree.attrs.tooltip.includes(row.metadata));assert(tree.attrs.tooltip.includes('@server'));
});

test('canonical spaces keep a full-width hover target without stacking active directory backgrounds',()=>{
 const f=harness();f.render();const source=f.view.result.rows.find(row=>row.kind==='space'),canonical={groups:new Set(f.groups.map(group=>group.key)),spaces:new Set(f.owner.lastRows.map(row=>row.w.id))};
 const root=f.view.draw({...source,depth:0,displayDepth:0},0,f.frame(),f.owner,f.cx,canonical);assert.equal(root.attrs.rounded,4);assert(!Object.hasOwn(root.attrs,'border_b'));assert.equal(root.attrs.bg,'#00000000');assert.equal(flow(root)[0].attrs.w,18);
 const nested=f.view.draw({...source,depth:1,displayDepth:1},0,f.frame(),f.owner,f.cx,canonical);assert.equal(nested.attrs.bg,'#00000000');assert.equal(nested.attrs.rounded,4);assert(!Object.hasOwn(nested.attrs,'border_b'));assert(Object.hasOwn(nested.attrs,'w_full'));assert.equal(nested.attrs.pl-root.attrs.pl,20);assert.equal(nested.attrs.hover(element()).attrs.bg,'#444');
 const inactive={...source,depth:2,displayDepth:2,sourceSpace:{...source.sourceSpace,w:{...source.sourceSpace.w,active:false}}},card=f.view.draw(inactive,0,f.frame(),f.owner,f.cx,canonical);assert.equal(card.attrs.bg,'#00000000');assert.equal(card.attrs.hover(element()).attrs.bg,'#444');assert.equal(card.attrs.pl,44);
});


test('one global fold toggle resets exceptions and canonical groups keep manual row-state overrides',()=>{
 const f=harness();f.groups[0].custom=true;let drawnGroup;
 f.owner.groupHead=group=>{drawnGroup=group;return element().id('owner-group-'+group.key).on_click((_event,cx)=>group.onFold(cx));};
 const tree=f.render(),controls=nodes(tree);assert.equal(controls.filter(node=>node.attrs.id==='unified-toggle-all').length,1);assert.equal(controls.find(node=>node.attrs.id==='unified-toggle-all').attrs.tooltip,'Collapse all');assert(!controls.some(node=>['unified-expand-all','unified-collapse-all'].includes(node.attrs.id)));const toggle=controls.find(node=>node.attrs.id==='unified-toggle-all');toggle.events.on_click({},f.cx);assert.equal(f.view.foldMode,'collapse');toggle.events.on_click({},f.cx);assert.equal(f.view.foldMode,'expand');
 f.view.page=3;f.view.opened.add('old-open');f.view.folded.add('old-fold');f.click('unified-toggle-all');f.render();assert.equal(f.view.foldMode,'collapse');assert.equal(f.view.page,0);assert.equal(f.view.opened.size,0);assert.equal(f.view.folded.size,0);assert.equal(f.view.result.rows.length,1);assert.equal(drawnGroup.folded,true);assert.equal(nodes(f.render()).find(node=>node.attrs.id==='unified-toggle-all').attrs.tooltip,'Expand all');
 const groupRow=f.view.result.rows[0];drawnGroup.onFold(f.cx);f.render();assert(f.view.opened.has(groupRow.id));let space=f.view.result.rows.find(row=>row.kind==='space');assert(space?.folded);
 f.view.fold(space,f.cx);f.render();const parent=f.view.result.rows.find(row=>row.address==='t1');assert(parent?.folded);f.view.fold(parent,f.cx);f.render();assert(f.view.result.rows.some(row=>row.address==='t2'));
 f.click('unified-toggle-all');f.render();assert.equal(f.view.foldMode,'expand');assert.equal(f.view.opened.size,0);assert.equal(f.view.folded.size,0);const openParent=f.view.result.rows.find(row=>row.address==='t1');assert.equal(openParent.folded,false);f.view.fold(openParent,f.cx);f.render();assert(!f.view.result.rows.some(row=>row.address==='t2'));assert.equal(nodes(f.render()).find(node=>node.attrs.id==='unified-toggle-all').attrs.tooltip,'Collapse all');
 f.click('unified-toggle-all');f.render();assert.equal(f.view.foldMode,'collapse');f.click('unified-toggle-all');f.render();assert(f.view.result.rows.some(row=>row.address==='t2'));assert.equal(f.calls.length,0);assert.equal(f.storage.size,0);
});

test('global folding reaches later pages and search expands temporarily without losing collapse mode',()=>{
 const f=harness();for(let i=0;i<40;i++)f.snapshots.terminals.push({...f.child,address:'extra-'+i,created_ms:100+i,pid:1000+i,title:'Unique child needle-'+i,labels:{}});
 f.click('unified-toggle-all');f.render();f.click('unified-toggle-all');f.render();assert(f.view.result.pages>1);f.click('unified-next');f.render();assert.equal(f.view.page,1);assert(f.view.result.rows.some(row=>row.address==='extra-39'));
 f.click('unified-toggle-all');f.render();assert.equal(f.view.page,0);assert(!f.view.result.rows.some(row=>row.address==='extra-39'));assert.equal(f.view.result.pages,1);
 f.owner.queryText='needle-39';f.render();assert(f.view.result.rows.some(row=>row.address==='extra-39'));assert.equal(f.view.foldMode,'collapse');assert.equal(f.view.opened.size,0);assert.equal(f.view.folded.size,0);
 f.owner.queryText='';f.render();assert(!f.view.result.rows.some(row=>row.address==='extra-39'));f.click('unified-toggle-all');f.render();f.click('unified-next');f.render();assert(f.view.result.rows.some(row=>row.address==='extra-39'));
});

test('Pinned and Status sections participate in global folding with explicit reopen exceptions',()=>{
 const f=harness();f.agent.pinned=true;f.click('unified-toggle-all');f.render();let pinned=f.view.result.rows.find(row=>row.id==='section:pinned');assert(pinned?.folded);assert(!f.view.result.rows.some(row=>row.address==='t1'));
 f.view.fold(pinned,f.cx);f.render();assert(f.view.result.rows.length>1);f.click('unified-toggle-all');f.render();assert(f.view.result.rows.some(row=>row.address==='t1'));
 f.open('unified-view-menu');f.click('unified-view-menu-status');f.click('unified-toggle-all');f.render();pinned=f.view.result.rows.find(row=>row.id==='section:pinned');assert(pinned?.folded);assert(!f.view.result.rows.some(row=>row.address==='t1'));
 f.click('unified-toggle-all');f.render();assert(f.view.result.rows.some(row=>row.address==='t1'));assert.equal(f.calls.length,0);
});

test('directories moved into Status retain a folder icon and heading style without gaining drag actions',()=>{
 const f=harness();const tree=f.render({state:{...f.owner.state(),mode:'status'}}),space=f.view.result.rows.find(row=>row.kind==='space');assert(space);const entity=nodes(tree).find(node=>node.attrs.id===`unified-entity-${space.id}`),title=nodes(entity).find(node=>node.attrs.id===`unified-task-${space.id}`);assert(nodes(entity).some(node=>node.attrs.id===`unified-directory-icon-${space.id}`));assert(Object.hasOwn(title.attrs,'font_semibold'));assert.equal(entity.attrs.rounded,4);assert(entity.events.on_mouse_down);assert(!entity.events.on_mouse_move);assert(!entity.events.on_mouse_up);
});


test('toolbar uses transparent native action sizes and dropdowns instead of permanent segmented rows',()=>{
 const f=harness();for(let i=0;i<40;i++)f.snapshots.terminals.push({...f.child,address:'toolbar-'+i,created_ms:100+i,pid:1000+i,labels:{}});const tree=f.render(),all=nodes(tree),t={background:'#050',muted:'#888',dim:'#777',selected:'#225',foreground:'#eee',border:'#333',hover:'#444'};
 const filesIcons=readFileSync(new URL('../mods/files-plus/icons.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export function /g,'function '),filesIconButton=uiFunction('div','svg','image','iconName',filesIcons+';return iconButton;')(element,element,element,()=> 'file'),reference=filesIconButton('reference','more','Actions',()=>{},t);
 for(const id of ['unified-new-space','unified-toggle-all','unified-search-toggle','unified-settings','unified-prev','unified-next']){const button=all.find(node=>node.attrs.id===id);assert(button,id);for(const key of ['h','w','p','rounded','text_color'])assert.equal(button.attrs[key],reference.attrs[key],id+':'+key);assert(!Object.hasOwn(button.attrs,'bg'),id);assert(!Object.hasOwn(button.attrs,'border_1'),id);if(!button.attrs.disabled)assert.deepEqual(button.attrs.hover(element()).attrs,{bg:t.hover,text_color:t.foreground},id);assert.equal(button.attrs.min_w,24,id);assert.equal(button.childNodes[0].attrs.size,14,id);assert.equal(button.attrs.disabled,id==='unified-prev',id);}
 for(const id of ['unified-view','unified-filter']){const button=all.find(node=>node.attrs.id===id);assert.equal(button.attrs.h,24);assert.equal(button.attrs.rounded,4);assert(!Object.hasOwn(button.attrs,'bg'));assert(!Object.hasOwn(button.attrs,'border_1'));}
 const controls=all.find(node=>node.attrs.id==='unified-controls');assert.equal(controls.childNodes[0].attrs.id,'unified-toolbar');assert.equal(controls.childNodes[0].attrs.h,32);assert.equal(controls.childNodes[1].attrs.id,'unified-header-divider');assert.equal(controls.childNodes[1].attrs.h,1);
 const fold=all.find(node=>String(node.attrs.id||'').startsWith('unified-fold-'));assert.equal(fold.attrs.w,18);assert.equal(fold.attrs.h,16);
 f.open('unified-view-menu');let menu=nodes(f.render()).find(node=>node.attrs.id==='unified-view-menu-items');assert(menu);assert.equal(menu.childNodes.length,2);f.click('unified-view-menu-status');assert.equal(f.owner.state().mode,'status');assert.equal(f.view.toolbarMenu,null);
});

test('canonical groups stay flat while retaining full-row joining feedback',()=>{
 const f=harness();f.groups[0].custom=true;f.render();const source=f.view.result.rows.find(row=>row.kind==='group'),row={...source,depth:2,displayDepth:2},canonical={groups:new Set(f.groups.map(group=>group.key)),spaces:new Set(f.owner.lastRows.map(row=>row.w.id))};assert(source);
 const card=f.view.draw(row,3,f.frame(),f.owner,f.cx,canonical);assert(Object.hasOwn(card.attrs,'w_full'));assert.equal(card.attrs.bg,'#00000000');assert.equal(card.attrs.rounded,4);assert(!Object.hasOwn(card.attrs,'border_b'));assert.equal(card.attrs.mt,0);assert(!Object.hasOwn(card.attrs,'mb'));assert.equal(card.attrs.pl,40);assert.equal(card.attrs.hover(element()).attrs.bg,'#444');
 f.owner.drag={kind:'space',id:'another-space'};f.owner.over={kind:'group',id:row.sourceGroup.key};const joining=f.view.draw(row,0,f.frame(),f.owner,f.cx,canonical);assert.equal(joining.attrs.bg,'#225');assert(Object.hasOwn(joining.attrs,'border_1'));assert.equal(joining.attrs.border_color,'#5bf');assert.equal(joining.attrs.mt,0);assert(!Object.hasOwn(joining.attrs,'hover'));
 const readonly=f.view.draw({...row,sourceGroup:null},0,f.frame(),f.owner,f.cx,canonical);assert(Object.hasOwn(readonly.attrs,'w_full'));assert.equal(readonly.attrs.min_w,0);
});


test("directory pin changes invalidate the asynchronous projection without writing task pins or group preferences",()=>{
 const f=harness();f.render();const initial=f.modelCalls(),before=JSON.stringify(f.owner.state());f.storage.set(DIRECTORY_PINS_KEY,{spaces:[f.space.id]});f.render();assert.equal(f.modelCalls(),initial+1);assert.equal(f.view.result.rows.find(r=>r.kind==="space").section,"pinned");assert.equal(f.view.result.rows.find(r=>r.kind==="space").directoryPinned,true);assert.equal(f.agent.pinned,false);assert.equal(f.calls.length,0);assert.equal(JSON.stringify(f.owner.state()),before);f.storage.set(DIRECTORY_PINS_KEY,{spaces:[]});f.render();assert.equal(f.view.result.rows.find(r=>r.kind==="space").section,null);
});

test("Status directory and project context menus expose directory pinning without gaining drag handlers",()=>{
 const f=harness();f.groups[0].custom=true;const tree=f.render({state:{...f.owner.state(),mode:"status"}}),group=f.view.result.rows.find(r=>r.kind==="group"),space=f.view.result.rows.find(r=>r.kind==="space");for(const row of [group,space]){const rendered=nodes(tree).find(node=>node.attrs.id===(row.kind==="group"?"unified-readonly-group-":"unified-entity-")+row.id);assert(rendered.events.on_mouse_down);assert(!rendered.events.on_mouse_move);assert(!rendered.events.on_mouse_up);rendered.events.on_mouse_down({},f.cx);}assert.deepEqual(f.calls,[['group-menu',group.groupKey],['space-menu',space.spaceId]]);
});


test("task hover keeps the original parent relationship visible when directory pinning separates display branches",()=>{
 const f=harness();f.render();const row=f.view.result.rows.find(r=>r.address==='t2'),tree=f.view.entityRow({...row,parentId:'original-parent'},0,f.frame(),f.cx);assert(tree.attrs.tooltip.includes('Parent: original-parent'));
});


function productionDirectoryOwner(f) {
 const mainSource=readFileSync(new URL('../mods/project-spaces/main.js',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export default class','return class');
 const deps={...projectModel,View:class{},div:element,svg:element,h_flex:element,v_flex:element,shared:key=>f.storage.get(key),spaces:()=>f.snapshots.spaces,run:(...args)=>f.calls.push(args)};
 const Main=uiFunction(...Object.keys(deps),mainSource)(...Object.values(deps));Object.setPrototypeOf(f.owner,Main.prototype);delete f.owner.row;delete f.owner.groupHead;f.owner.home='/Users/demo';
 return f;
}

function hoverDirectory(f,row,patch={},tree=f.render(patch)) {
 const ids=['unified-group-','unified-space-','unified-readonly-group-','unified-entity-'].map(prefix=>prefix+row.id),root=nodes(tree).find(node=>ids.includes(node.attrs.id));assert(root);root.events.on_hover(true,f.cx);return f.render(patch);
}

function directoryPinFixture(kind='space',mode='project') {
 const f=productionDirectoryOwner(harness()),key=f.groups[0].key;
 f.storage.set(DIRECTORY_PINS_KEY,{spaces:['remote-space',...(kind==='space'?[f.space.id]:[])],groups:['other-project',...(kind==='group'?[key]:[])]});
 const patch={state:{...f.owner.state(),mode}},plain=f.render(patch),row=f.view.result.rows.find(item=>item.kind===kind);assert(!nodes(plain).some(node=>node.attrs.id==='unified-directory-pin-'+row.id));
 const tree=hoverDirectory(f,row,patch,plain),control=nodes(tree).find(node=>node.attrs.id==='unified-directory-pin-'+row.id);
 assert(row);assert(control);return {...f,key,patch,row,control,tree};
}

test('explicit directory and project pins appear on hover in both views and unpin without navigation, folding or terminal labels',()=>{
 for(const kind of ['space','group'])for(const mode of ['project','status']){
  const f=directoryPinFixture(kind,mode),before=JSON.stringify(f.snapshots),stateBefore=JSON.stringify(f.owner.state()),foldBefore=[f.view.foldMode,[...f.view.opened],[...f.view.folded]],control=f.control;
  assert.equal(nodes(f.tree).filter(node=>node.attrs.id==='unified-directory-pin-'+f.row.id).length,1);assert.equal(control.attrs.text_color,'#5bf');assert.equal(control.attrs.size,19);assert.equal(control.childNodes[0].attrs.size,12);assert.equal(control.attrs.tooltip,kind==='group'?'Unpin project':'Unpin directory');assert(Object.hasOwn(control.attrs,'cursor_pointer'));assert.equal(f.view.hovered,f.row.id);
  let stopped=0;const cx={...f.cx,stop_propagation(){stopped++;}};f.owner.drag={kind:'space',id:f.space.id};f.owner.over={kind:'group',id:f.key};control.events.on_mouse_down({},cx);control.events.on_mouse_up({},cx);control.events.on_click({},cx);
  assert.equal(stopped,3);assert.equal(f.owner.drag,null);assert.equal(f.owner.over,null);assert.deepEqual(f.storage.get(DIRECTORY_PINS_KEY),{spaces:['remote-space'],groups:['other-project']});assert.equal(JSON.stringify(f.snapshots),before);assert.equal(JSON.stringify(f.owner.state()),stateBefore);assert.deepEqual([f.view.foldMode,[...f.view.opened],[...f.view.folded]],foldBefore);assert.equal(f.calls.length,0);assert.equal(f.view.error,'');
 }
});

test('Pinned task and directory hover toggles icons without changing the reserved trailing columns',()=>{
 const f=harness();f.agent.pinned=true;let tree=f.render(),row=f.view.result.rows.find(row=>row.address==='t1'),entity=nodes(tree).find(node=>node.attrs.id==='unified-entity-'+row.id);assert.equal(row.section,'pinned');assert(!nodes(tree).some(node=>node.attrs.id==='unified-pin-'+row.id));
 const width=nodes(entity).find(node=>node.attrs.id==='unified-actions-'+row.id).attrs.w;entity.events.on_hover(true,f.cx);tree=f.render();assert(nodes(tree).some(node=>node.attrs.id==='unified-pin-'+row.id));entity=nodes(tree).find(node=>node.attrs.id==='unified-entity-'+row.id);assert.equal(nodes(entity).find(node=>node.attrs.id==='unified-actions-'+row.id).attrs.w,width);entity.events.on_hover(false,f.cx);assert(!nodes(f.render()).some(node=>node.attrs.id==='unified-pin-'+row.id));
 for(const kind of ['space','group'])for(const mode of ['project','status']){
  const d=directoryPinFixture(kind,mode),rootId=(mode==='status'?kind==='group'?'unified-readonly-group-':'unified-entity-':kind==='group'?'unified-group-':'unified-space-')+d.row.id,root=nodes(d.tree).find(node=>node.attrs.id===rootId);
  const slots=tree=>nodes(tree).filter(node=>/^(sidebar-pin-slot-|unified-directory-pin-slot-)/.test(node.attrs.id||'')).map(node=>({id:node.attrs.id,size:node.attrs.size})),before=slots(root);root.events.on_hover(false,d.cx);const plain=d.render(d.patch),after=nodes(plain).find(node=>node.attrs.id===rootId);assert(!nodes(after).some(node=>node.attrs.id==='unified-directory-pin-'+d.row.id));assert.deepEqual(slots(after),before);
 }
});

test('project, directory and agent title offsets and guides stay identical across ordinary, Pinned, attention and Status sections',()=>{
 const f=productionDirectoryOwner(harness());f.groups[0].custom=true;
 const geometry=(patch={})=>{
  const tree=f.render(patch),all=nodes(tree),group=f.view.result.rows.find(row=>row.kind==='group'),space=f.view.result.rows.find(row=>row.kind==='space'),agent=f.view.result.rows.find(row=>row.address==='t1');
  const groupRoot=all.find(node=>node.attrs.id==='unified-group-'+group.id||node.attrs.id==='unified-readonly-group-'+group.id),spaceRoot=all.find(node=>node.attrs.id==='unified-space-'+space.id||node.attrs.id==='unified-entity-'+space.id),agentRoot=all.find(node=>node.attrs.id==='unified-entity-'+agent.id);
  const titleX=root=>{const[fold,icon]=flow(root);return root.attrs.pl+fold.attrs.w+root.attrs.gap+(icon.attrs.w||icon.attrs.size)+(icon.attrs.mr||0)+root.attrs.gap;};
  const head=nodes(groupRoot).find(node=>String(node.attrs.id||'').startsWith('group-')),nativeSpace=nodes(spaceRoot).find(node=>node.attrs.id==='space-s1'),groupTitle=head?groupRoot.attrs.pl+titleX(head):titleX(groupRoot),spaceTitle=nativeSpace?spaceRoot.attrs.pl+flow(spaceRoot)[0].attrs.w+spaceRoot.attrs.gap+nativeSpace.attrs.pl+nativeSpace.childNodes[0].attrs.w+(nativeSpace.childNodes[0].attrs.mr||0)+nativeSpace.attrs.gap:titleX(spaceRoot);
  const guides=(root,id)=>nodes(root).filter(node=>String(node.attrs.id||'').startsWith('unified-guide-'+id+'-')).map(node=>node.attrs.left);
  return{titles:[groupTitle,spaceTitle,titleX(agentRoot)],guides:[guides(groupRoot,group.id),guides(spaceRoot,space.id),guides(agentRoot,agent.id)]};
 };
 const expected={titles:[53,73,93],guides:[[],[13],[13,33]]};assert.deepEqual(geometry(),expected);f.agent.pinned=true;assert.deepEqual(geometry(),expected);f.agent.pinned=false;f.agent.status='blocked';assert.deepEqual(geometry(),expected);assert.deepEqual(geometry({state:{...f.owner.state(),mode:'status'}}),expected);
});

test('Status directories share relative path and default-branch suppression with the project drawing',()=>{
 const f=harness();f.groups[0].custom=true;f.groups[0].folder='/work';f.groups[0].rows[0].place='/work/Source/GRecon';f.groups[0].rows[0].g={branch:'main'};
 const patch={state:{...f.owner.state(),mode:'status'}},tree=f.render(patch),row=f.view.result.rows.find(row=>row.kind==='space'),entity=nodes(tree).find(node=>node.attrs.id==='unified-entity-'+row.id),meta=nodes(entity).find(node=>node.attrs.id==='unified-meta-'+row.id);
 assert.deepEqual(meta.childNodes,['Source/GRecon']);assert(entity.attrs.tooltip.includes('/work/Source/GRecon'));
 f.groups[0].rows[0].g.branch='feature-x';const feature=f.render(patch),details=nodes(feature).find(node=>node.attrs.id==='unified-meta-'+row.id);assert.deepEqual(details.childNodes,['⑂ feature-x · Source/GRecon']);
 const fullPath='/work/'+'folder/'.repeat(150)+'GRecon';f.groups[0].rows[0].place=fullPath;const long=f.render(patch),longEntity=nodes(long).find(node=>node.attrs.id==='unified-entity-'+row.id),longRow=f.view.result.rows.find(row=>row.kind==='space');assert(longEntity.attrs.tooltip.includes(fullPath));assert.equal(f.view.metadata({...longRow,depth:0}),f.view.metadata(longRow));assert(f.view.metadata(longRow).startsWith('⑂ feature-x · folder/'));assert(f.view.metadata(longRow).length<=700);
});

test('captured directory pin clicks preserve the latest unrelated pins and never re-pin an already removed target',()=>{
 for(const kind of ['space','group'])for(const removedBeforeClick of [false,true]){
  const f=directoryPinFixture(kind),latest={spaces:['new-remote-space'],groups:['new-remote-project']};if(!removedBeforeClick)latest[kind==='space'?'spaces':'groups'].push(kind==='space'?f.space.id:f.key);f.storage.set(DIRECTORY_PINS_KEY,latest);f.control.events.on_click({},f.cx);
  assert.deepEqual(f.storage.get(DIRECTORY_PINS_KEY),{spaces:['new-remote-space'],groups:['new-remote-project']});assert.equal(f.calls.length,0);assert.equal(f.view.error,'');
 }
});

test('a stale directory pin action rejects a closed, duplicated or different-machine space',()=>{
 for(const change of [f=>f.snapshots.spaces.splice(0),f=>f.snapshots.spaces.push({...f.space}),f=>f.snapshots.spaces.splice(0,1,{...f.space,machine:'other-machine'})]){
  const f=directoryPinFixture(),before=JSON.stringify(f.storage.get(DIRECTORY_PINS_KEY));change(f);f.control.events.on_click({},f.cx);assert.equal(JSON.stringify(f.storage.get(DIRECTORY_PINS_KEY)),before);assert.match(f.view.error,/changed or closed/);assert.equal(f.calls.length,0);
 }
});

test('a stale project pin action rejects missing, reassigned or ambiguous current members',()=>{
 for(const change of [f=>f.snapshots.spaces.splice(0),f=>f.snapshots.spaces.push({...f.space}),f=>f.snapshots.spaces.splice(0,1,{...f.space,machine:'other-machine'}),f=>f.owner.save({...f.owner.state(),assign:{[f.space.id]:'different-project'}}),f=>{f.owner.lastGroups=[];}]){
  const f=directoryPinFixture('group'),before=JSON.stringify(f.storage.get(DIRECTORY_PINS_KEY));change(f);f.control.events.on_click({},f.cx);assert.equal(JSON.stringify(f.storage.get(DIRECTORY_PINS_KEY)),before);assert.match(f.view.error,/changed or closed/);assert.equal(f.calls.length,0);
 }
});

test('inherited project and automatic task pins explain their source only on hover without an unpin action',()=>{
 for(const mode of ['project','status']){
  const inherited=directoryPinFixture('group',mode),space=inherited.view.result.rows.find(row=>row.kind==='space');assert(!nodes(inherited.tree).some(node=>node.attrs.id==='unified-directory-pin-'+space.id));const inheritedTree=hoverDirectory(inherited,space,inherited.patch),inheritedMarker=nodes(inheritedTree).find(node=>node.attrs.id==='unified-directory-pin-'+space.id);assert(inheritedMarker);assert.equal(inheritedMarker.attrs.text_color,'#777');assert.equal(inheritedMarker.attrs.tooltip,'Pinned with project');assert(!inheritedMarker.events.on_click);assert(!inheritedMarker.events.on_mouse_down);assert(!inheritedMarker.events.on_mouse_up);
  for(const kind of ['space','group']){const f=productionDirectoryOwner(harness());f.agent.pinned=true;if(kind==='group')f.groups[0].custom=true;const patch={state:{...f.owner.state(),mode}},plain=f.render(patch),row=f.view.result.rows.find(row=>row.kind===kind);assert(!nodes(plain).some(node=>node.attrs.id==='unified-directory-pin-'+row.id));const tree=hoverDirectory(f,row,patch,plain),control=nodes(tree).find(node=>node.attrs.id==='unified-directory-pin-'+row.id);assert(control);assert.equal(control.attrs.text_color,'#777');assert.equal(control.attrs.tooltip,kind==='group'?'Pinned with its directories and tasks':'Pinned with its tasks');assert(!control.events.on_click);assert(!control.events.on_mouse_down);assert(!control.events.on_mouse_up);assert.equal(f.storage.size,0);assert.equal(f.calls.length,0);}
 }
});

test('direct and inherited directory pins explain why their parent project remains pinned after removing the direct pin',()=>{
 const f=productionDirectoryOwner(harness()),key=f.groups[0].key;f.storage.set(DIRECTORY_PINS_KEY,{spaces:[f.space.id],groups:[key]});let tree=f.render(),row=f.view.result.rows.find(row=>row.kind==='space');tree=hoverDirectory(f,row,{},tree);let control=nodes(tree).find(node=>node.attrs.id==='unified-directory-pin-'+row.id);assert.equal(control.attrs.tooltip,'Unpin directory (project remains pinned)');assert.equal(control.attrs.text_color,'#5bf');control.events.on_click({},f.cx);assert.deepEqual(f.storage.get(DIRECTORY_PINS_KEY),{spaces:[],groups:[key]});tree=f.render();row=f.view.result.rows.find(row=>row.kind==='space');control=nodes(tree).find(node=>node.attrs.id==='unified-directory-pin-'+row.id);assert.equal(row.section,'pinned');assert.equal(control.attrs.tooltip,'Pinned with project');assert.equal(control.attrs.text_color,'#777');assert(!control.events.on_click);assert.equal(f.calls.length,0);
});

test('removing a directory pin never changes an independently pinned task',()=>{
 const f=directoryPinFixture();f.agent.pinned=true;f.control.events.on_click({},f.cx);const tree=f.render(),row=f.view.result.rows.find(row=>row.kind==='space'),control=nodes(tree).find(node=>node.attrs.id==='unified-directory-pin-'+row.id);assert.equal(f.agent.pinned,true);assert.equal(row.section,'pinned');assert.equal(control.attrs.text_color,'#777');assert.equal(control.attrs.tooltip,'Pinned with its tasks');assert(!control.events.on_click);assert.equal(f.calls.length,0);
});


test("compact rows stay readable while project boundaries get more space than rows in the same project",()=>{
 const f=harness(),extra={id:'s2',machine:null,name:'Other',folder:'/work/other',active:false,status:null,tabs:[]};f.snapshots.spaces.push(extra);const rows=f.snapshots.spaces.map((w,i)=>({w,i,g:null,place:w.folder}));f.groups.splice(0,f.groups.length,...buildGroups(rows,normalizeState({mode:'project'})));f.owner.lastGroups=f.groups;f.owner.lastRows=f.groups.flatMap(g=>g.rows);let tree=f.render(),directory=f.view.result.rows.find(r=>r.kind==='space'&&r.spaceId==='s2'),card=nodes(tree).find(n=>n.attrs.id==='unified-space-'+directory.id);assert.equal(card.attrs.mt,6);assert.equal(nodes(tree).find(n=>n.attrs.id==='unified-sidebar-rows').attrs.gap,2);
 const key=f.groups[0].key,state={...f.owner.state(),assign:{s2:key}};f.owner.save(state);f.groups.splice(0,f.groups.length,...buildGroups(rows,state));f.owner.lastGroups=f.groups;f.owner.lastRows=f.groups.flatMap(g=>g.rows);tree=f.render();directory=f.view.result.rows.find(r=>r.kind==='space'&&r.spaceId==='s2');card=nodes(tree).find(n=>n.attrs.id==='unified-space-'+directory.id);assert.equal(card.attrs.mt,0);const compact=f.render({density:'compact'}),task=f.view.result.rows.find(r=>r.address==='t1'),entity=nodes(compact).find(n=>n.attrs.id==='unified-entity-'+task.id);assert.equal(entity.attrs.h,28);
});

test("the focused row's second line uses the stronger text color, and a cache warning keeps its own",()=>{
 const f=harness({colors:{ansi3:'#fa0'}});f.render();const row={...f.view.result.rows.find(r=>r.address==='t1'),status:'idle',branchStatus:'idle'};
 const line=(patch,warn=false)=>{f.view.contextFor=()=>({label:'42%',model:'Fable 5.2',cache:{warn,label:'cache cold'}});const node=nodes(f.view.entityRow({...row,...patch},0,f.frame(),f.cx)).find(n=>n.attrs.id==='unified-meta-'+row.id);assert(node);return node.attrs.text_color;};
 assert.equal(line({focused:false}),'#777');assert.equal(line({focused:true}),'#888');
 for(const focused of [false,true])assert.equal(line({focused},true),'#fa0');
});

test("a working subagent is a small spinner, while other subagent states keep their word",()=>{
 const f=harness();f.render();const parent=f.view.result.rows.find(r=>r.address==='t1'),draw=status=>f.view.recordRow({id:'record:1',kind:'record',title:'Check the build',status,depth:1,ancestorIds:[],target:parent.target},0,{...f.frame(),working:'#147',blocked:'#d40',dim:'#777',hover:'#444',muted:'#888'});
 const texts=tree=>nodes(tree).flatMap(n=>n.childNodes.filter(v=>typeof v==='string')),working=draw('working'),spinner=nodes(working).find(n=>n.attrs.spin===900);
 assert(spinner);assert.equal(spinner.attrs.size,9);assert(!texts(working).includes('Working'));assert(nodes(working).some(n=>n.attrs.accessibility_label==='Working'));
 for(const [status,word] of [['blocked','Needs you'],['done','Done']]){const tree=draw(status);assert(texts(tree).includes(word));assert(!nodes(tree).some(n=>n.attrs.spin));}
});

test("active directories stay transparent while only the focused task keeps its selected background",()=>{
 const f=harness();f.space.active=true;f.agent.focused=true;let tree=f.render(),directory=f.view.result.rows.find(r=>r.kind==='space'),task=f.view.result.rows.find(r=>r.address==='t1');assert.equal(nodes(tree).find(n=>n.attrs.id==='unified-space-'+directory.id).attrs.bg,'#00000000');const entity=nodes(tree).find(n=>n.attrs.id==='unified-entity-'+task.id);assert.equal(entity.attrs.bg,'#225');assert.equal(entity.attrs.py,3);assert.equal(entity.childNodes.find(n=>n?.attrs?.gap===2)?.attrs.gap,2);tree=f.render({state:{...f.owner.state(),mode:'status'}});directory=f.view.result.rows.find(r=>r.kind==='space');assert.equal(nodes(tree).find(n=>n.attrs.id==='unified-entity-'+directory.id).attrs.bg,'#00000000');
});


test("hover keeps the title stable while the pin takes the slot of a glyph and leaves a status word alone",()=>{
 const f=harness();f.render();const base={...f.view.result.rows.find(r=>r.address==='t1'),inlineMetadata:''};
 for(const status of ['working','blocked']){const row={...base,status,branchStatus:status};
 const signature=(tree,density='detailed')=>{const all=nodes(tree),actions=all.find(n=>n.attrs.id==='unified-actions-'+row.id),status=all.find(n=>n.attrs.id==='unified-status-slot-'+row.id),pin=all.find(n=>n.attrs.id==='unified-agent-pin-slot-'+row.id),control=all.find(n=>n.attrs.id==='unified-status-'+row.id);const word=density==='detailed'&&row.status==='blocked',shared=all.find(n=>n.attrs.id==='unified-shared-slot-'+row.id),hovered=f.view.hovered===row.id;assert.equal(actions.attrs.w,word?94:19);if(word){assert(!shared);assert.equal(status.attrs.w,72);assert.equal(status.attrs.h,19);assert.equal(pin.attrs.size,19);}else{assert(!status&&!pin);assert.equal(shared.attrs.size,19);assert.equal(shared.childNodes.length,1);}assert.equal(Boolean(control),word||!hovered);if(control){assert(Object.hasOwn(control.attrs,'items_center'));assert(Object.hasOwn(control.attrs,'justify_end'));}assert(!all.some(n=>n.attrs.id==='unified-meta-'+row.id));if(word)assert(control.childNodes.some(n=>n.attrs.id==='unified-status-text-'+row.id));else assert(!all.some(n=>n.attrs.id==='unified-status-text-'+row.id));assert.equal(tree.attrs.pr,5);return flow(tree).map(n=>({w:n.attrs.w,size:n.attrs.size,mr:n.attrs.mr,min_w:n.attrs.min_w}));};
 for(const density of ['detailed','compact']){f.view.hovered=null;const frame={...f.frame(),density},before=f.view.entityRow(row,0,frame,f.cx),plain=signature(before,density);assert(!nodes(before).some(n=>n.attrs.id==='unified-pin-'+row.id));before.events.on_hover(true,f.cx);const hovered=f.view.entityRow(row,0,frame,f.cx);assert(nodes(hovered).some(n=>n.attrs.id==='unified-pin-'+row.id));assert.deepEqual(signature(hovered,density),plain);hovered.events.on_hover(false,f.cx);assert.deepEqual(signature(f.view.entityRow(row,0,frame,f.cx),density),plain);}}
 const row=base,unknown=f.view.entityRow({...row,status:'unknown',branchStatus:'unknown'},0,f.frame(),f.cx);assert.equal(nodes(unknown).find(n=>n.attrs.id==='unified-actions-'+row.id).attrs.w,94);assert.equal(nodes(unknown).find(n=>n.attrs.id==='unified-agent-pin-slot-'+row.id).attrs.size,19);assert(nodes(unknown).some(n=>n.attrs.id==='unified-status-text-'+row.id));
 const contextual=f.view.entityRow({...row,status:'done',inlineMetadata:'Remote project context',branchStatus:'blocked'},0,f.frame(),f.cx);assert(!nodes(contextual).some(n=>n.attrs.id==='unified-meta-'+row.id));assert(contextual.attrs.tooltip.includes('Child activity: Needs you'));assert.equal(nodes(contextual).filter(n=>n.attrs.id==='unified-status-text-'+row.id).length,1);
});


test("view and filter popovers keep keyboard selection, Escape and independent close events",()=>{
 const f=harness();f.open('unified-view-menu');let tree=f.render(),view=nodes(tree).find(n=>n.attrs.id==='unified-view-menu'),menu=nodes(tree).find(n=>n.attrs.id==='unified-view-menu-items');for(let i=0;i<2;i++){menu.events.on_key_down({key:'down'},f.cx);menu=nodes(f.render()).find(n=>n.attrs.id==='unified-view-menu-items');}menu.events.on_key_down({key:'enter'},f.cx);assert.equal(f.owner.state().mode,'status');assert.equal(f.view.toolbarMenu,null);
 f.open('unified-view-menu');tree=f.render();view=nodes(tree).find(n=>n.attrs.id==='unified-view-menu');f.open('unified-filter-menu');view.events.on_open_change(false,f.cx);assert.equal(f.view.toolbarMenu,'unified-filter-menu');menu=nodes(f.render()).find(n=>n.attrs.id==='unified-filter-menu-items');menu.events.on_key_down({key:'escape'},f.cx);assert.equal(f.view.toolbarMenu,null);assert.equal(f.owner.projectFilter,'all');assert.equal(f.calls.length,0);
});

test('collapsed unified rail keeps an expand button even when the filtered list is empty',()=>{
 const f=harness();const normal=nodes(f.render());assert(!normal.some(n=>n.attrs.id==='unified-expand-sidebar'));
 f.view.result={rows:[],agentOrder:[],pages:1};const tree=f.render({collapsed:true});const expand=nodes(tree).find(n=>n.attrs.id==='unified-expand-sidebar');
 assert(expand);assert.equal(expand.attrs.accessibility_label,'Expand sidebar');expand.events.on_click({},f.cx);assert.deepEqual(f.calls,[['expand-sidebar']]);
});

test('collapsed rail selects the focused terminal before its workspace and falls back to a folded workspace',()=>{
 for(const on of [null,'server']){
  const f=harness({on});let tree=f.render({collapsed:true});
  const selected=tree=>nodes(tree).filter(n=>String(n.attrs.id||'').startsWith('unified-rail-selected-')).map(n=>n.attrs.id);
  let row=f.view.result.rows.find(r=>r.address===f.terminal.address);assert.deepEqual(selected(tree),['unified-rail-selected-'+row.id]);
  f.agent.focused=true;f.snapshots.focus={...f.snapshots.focus,terminal:f.snapshots.terminals[2].address,tab:f.space.tabs[1].id};tree=f.render({collapsed:true});
  row=f.view.result.rows.find(r=>r.address===f.snapshots.terminals[2].address);assert.deepEqual(selected(tree),['unified-rail-selected-'+row.id]);
  const workspace=f.view.result.rows.find(r=>r.target?.kind==='space');f.view.folded.add(workspace.id);tree=f.render({collapsed:true});assert.deepEqual(selected(tree),['unified-rail-selected-'+workspace.id]);
  assert.equal(f.calls.length,0);assert.equal(f.storage.size,0);
 }
});

test('collapsed rail keeps captured navigation validation and disables unavailable targets',()=>{
 for(const on of [null,'server']){
  const f=harness({on}),tree=f.render({collapsed:true}),row=f.view.result.rows.find(r=>r.address===f.terminal.address);
  const control=nodes(tree).find(n=>n.attrs.id==='unified-rail-'+row.id);assert(control.attrs.accessibility_label.includes(row.title));control.events.on_click({},f.cx);assert.equal(f.calls[0][0],'pane.focus');assert.equal(f.calls[0][1].terminal,f.terminal.address);
  f.calls.length=0;f.terminal.created_ms++;control.events.on_click({},f.cx);assert.equal(f.calls.length,0);assert(f.view.error);
  const disabled=f.view.railRow({...row,target:{...row.target,disabled:true,reason:'Unavailable workspace'}},false,f.frame());assert(disabled.attrs.disabled);assert(!disabled.events.on_click);assert(disabled.attrs.tooltip.includes('Unavailable workspace'));
 }
});

test("a terminal without a place in the window has a button that opens it in a tab of the shown space",()=>{
 for(const on of [null,'server']){
  const f=harness({on}),q=id=>on?`${on}/${id}`:id,loose={...f.terminal,address:q('t9'),created_ms:90,title:'Loose build',labels:{},parent:null};f.snapshots.terminals.push(loose,{...loose,address:q('t10'),created_ms:95,parent:q('t9')});
  const button=()=>nodes(f.render()).find(n=>n.attrs.id==='unified-keep-agent:'+q('t9')),others=()=>nodes(f.render()).filter(n=>String(n.attrs.id).startsWith('unified-keep-'));
  f.render();assert(f.view.result.rows.some(r=>r.id==='section:unplaced'&&r.title==='Other live terminals'));assert.equal(others().length,1,'not on placed terminals or sub-agents');
  let stopped=0;button().events.on_click({},{...f.cx,stop_propagation(){stopped++;}});assert.deepEqual(f.calls,[['terminal.keep',{terminal:q('t9')}]]);assert.equal(stopped,1);
  // One that outlived its parent still carries the old address. It can be opened and kept like any other.
  loose.parent=q('t8');assert(button());assert(!f.view.result.warnings.length);f.click('unified-entity-agent:'+q('t9'));assert.deepEqual(f.calls.pop(),['terminal.peek',{terminal:q('t9')}]);loose.parent=null;
  const stale=button();loose.created_ms=91;stale.events.on_click({},f.cx);assert.equal(f.calls.length,1);assert.match(f.view.error,/changed or ended/);loose.created_ms=90;
  // terminal.keep refuses a space on another machine, so the button is not there and a stale one does nothing.
  const elsewhere={id:'else',machine:'elsewhere',name:'Else',folder:'/x',tabs:[]};f.snapshots.spaces.push(elsewhere);const before=button();f.snapshots.focus={...f.snapshots.focus,space:'else'};
  assert.equal(button(),undefined);before.events.on_click({},f.cx);assert.equal(f.calls.length,1);assert.match(f.view.error,/machine first/);
 }
});

test("Recently closed starts folded, limits rendering without trimming stored history, and opens the exact entry",()=>{
 const f=harness(), key="sessions-plus.recent-closed.v1";
 f.storage.set(key,Array.from({length:50},(_,i)=>({key:"k"+i,closedAt:i+1,title:"Session "+i})));
 const count=()=>nodes(f.render()).filter(n=>String(n.attrs.id).startsWith("recent-session-")).length;
 assert.equal(count(),0);f.click("unified-recent");assert.equal(count(),10);
 for(const size of [50,1,0,1]){ f.storage.set(projectModel.RECENT_LIMIT_KEY,size);assert.equal(count(),size); }
 assert.equal(f.storage.get(key).length,50);
 f.click("recent-session-0");assert.deepEqual(f.calls[0][1].props,{role:"reopen",key:"k0",closedAt:1});
 assert(!nodes(f.render({query:"Task"})).some(n=>n.attrs.id==="unified-recent"));
});

test("a closed session shows its program, a name worth reading and how long ago it ended",()=>{
 const f=harness({colors:{glass_side:"#2a313d80",glass_rim:"#ffffff47",foreground:"#eeeeee",background:"#101010"}}),hour=3600000,now=100*hour;f.advance(now-f.now());
 f.storage.set("sessions-plus.recent-closed.v1",[{key:"a",provider:"claude",closedAt:now-3*hour,title:"Fix the build",cwd:"/demo/repo"},{key:"b",provider:"codex",closedAt:now-20000,id:"0123456789"},{key:"c",provider:"else",closedAt:now-50*hour}]);
 f.storage.set("sessions-plus.names",{a:"My name"});
 f.click("unified-recent");
 const row=i=>nodes(f.render()).find(n=>n.attrs.id==="recent-session-"+i),text=i=>nodes(row(i)).flatMap(n=>n.childNodes).filter(c=>typeof c==="string");
 assert.deepEqual([0,1,2].map(text),[["My name","3h"],["Codex 01234567","<1m"],["Session","2d"]]);
 assert.equal(row(0).attrs.accessibility_label,"Resume My name, Claude Code, closed 3h ago");
 const card=nodes(f.render()).find(n=>n.attrs.id==="workspace-hover-"+f.view.tooltipKey("recent-a"));
 assert(card,"its details open in the sidebar");
});

test("active terminal changes reveal its ancestors only once, obeying manual folds and Follow preference",()=>{
 const f=harness();f.render();f.view.foldAll("collapse",f.cx);f.render();
 assert(!f.view.result.rows.some(r=>r.address==="t2"));
 f.snapshots.focus.terminal="t2";f.render();
 assert.equal(f.view.result.rows[f.view.scrolled].address,"t2");
 f.view.foldAll("collapse",f.cx);f.render();assert(!f.view.result.rows.some(r=>r.address==="t2"));
 f.storage.set("project-spaces.follow.v1",false);f.snapshots.focus.terminal="t1";f.render();
 assert(!f.view.result.rows.some(r=>r.address==="t1"));
});

test("attention prioritizes blocked over done across folded branches and ignores stale statuses",()=>{
 const f=harness();f.agent.status="done";f.child.status="blocked";f.snapshots.focus.terminal="t3";
 f.view.foldAll("collapse",f.cx);f.render();
 assert.deepEqual(f.view.result.attention.map(r=>r.status),["blocked","done"]);
 f.click("unified-next-attention");assert.equal(f.calls[0][1].terminal,"t2");
 f.child.status="idle";f.view.nextAttention(f.cx);assert.equal(f.calls[1][1].terminal,"t1");
});

test("hover preview discards late results and avoids reads when disabled",async()=>{
 const f=harness({colors:{glass_side:'#2a313d80',glass_rim:'#ffffff47'}});f.render();const row=f.view.result.rows.find(r=>r.address==="t1");
 const tasks=[];f.cx.spawn=fn=>tasks.push(fn(f.cx));f.view.screen=async()=>({text:"sample"});
 f.view.hoverRow(row,true,f.cx);f.advance(849);assert.equal(tasks.length,0,"a pointer passing by reads nothing");f.advance(1);f.view.hoverRow(row,false,f.cx);await tasks[0];
 assert.equal(f.view.preview,null);
 f.view.hoverRow(row,true,f.cx);f.advance(850);await tasks[1];assert.equal(f.view.preview.text,"sample");
 // The pin covers the glyph while hovering, so the card names the status above the preview.
 const card=nodes(f.render()).find(n=>n.attrs.id==="workspace-hover-entity-"+row.id);assert.deepEqual(card.hoverContent.childNodes[0].childNodes[1].childNodes,["Working\n\nsample"]);
 f.view.hoverRow(row,false,f.cx);f.storage.set("project-spaces.preview.v1",false);
 f.view.hoverRow(row,true,f.cx);f.advance(1000);assert.equal(tasks.length,2);
 // Herdr's own hint in other themes opens after half a second.
 const plain=harness();plain.render();const reads=[];plain.cx.spawn=fn=>reads.push(fn(plain.cx));plain.view.screen=async()=>({text:"sample"});
 plain.view.hoverRow(row,true,plain.cx);plain.advance(420);await reads[0];assert.equal(plain.view.preview.text,"sample");
 assert.equal(nodes(plain.render()).find(n=>n.attrs.id==="unified-entity-"+row.id).attrs.tooltip,row.title+"\nWorking\n\nsample");
});

const FROSTED={glass_side:'#00000000',glass_rim:'#ffffff99',foreground:'#eeeeee',background:'#1a1f2900'};
test("on glass the hover card of an agent repeats its icon and state, with its last lines on a screen and its facts below",()=>{
 const icon="icons/codex.svg",f=harness({colors:FROSTED});
 f.agent.program=f.terminal.program={...program,icon};f.terminal.foreground={pid:100};
 f.storage.set("sessions-plus.live.v1",{"t1@10":{pid:100,used:560000,window:1000000,limit:900000,model:"claude-opus-5-6",at:f.now(),asOf:f.now()}});f.render();
 const row=f.view.result.rows.find(r=>r.address==="t1"),hover=id=>nodes(f.render()).find(n=>n.attrs.id==="workspace-hover-entity-"+id).hoverContent;
 const texts=node=>nodes(node).flatMap(n=>n.childNodes).filter(v=>typeof v==="string"),card=()=>hover(row.id);
 // Only the row under the pointer draws its card, because thirty of them would take too long.
 assert.deepEqual(texts(card()),[]);f.cx.spawn=()=>{};f.view.hoverRow(row,true,f.cx);
 // Until the screen has been read, the card says where the agent runs.
 assert.deepEqual(texts(card()).slice(0,2),[row.title,"Working"]);assert(nodes(card()).some(n=>n.attrs.file==="mods/sessions-plus/icons/codex.svg"),"Codex without the white square in its own file");
 assert.deepEqual(texts(card()).slice(2),["app · Workspace · Task · local · Codex\nt1","Opus 5.6","560K of 1M"]);
 f.view.preview={id:row.id,address:"t1",created:10,text:"✔ first\nsecond line"};
 assert.deepEqual(texts(card()),[row.title,"Working","✔ first","second line","Opus 5.6","560K of 1M"]);
 // A line ends at the card's edge instead of wrapping, so the card always has room for all of them.
 // So does a fact, because other providers' model names can be long.
 for(const line of ["✔ first","second line","Opus 5.6"])assert(Object.hasOwn(nodes(card()).find(n=>n.childNodes[0]===line).attrs,"truncate"));
 // Where it compacts is worth a word once that is near.
 f.storage.get("sessions-plus.live.v1")["t1@10"].used=850000;assert.deepEqual(texts(card()).slice(-2),["850K of 1M","compacts near 900K"]);
 // The card stays open under the pointer. Leaving the row for it changes nothing, and the next row empties it.
 const shown=texts(card());assert(shown.includes("second line"));f.view.hoverRow(row,false,f.cx);assert.deepEqual(texts(card()),shown);
 const shell=f.view.result.rows.find(r=>r.address==="t3");f.view.hoverRow(shell,true,f.cx);assert.deepEqual(texts(card()),[]);assert.equal(f.view.preview,null);
 // A shell has no state. Its card shows the same icon with where it is.
 f.snapshots.terminals[2].program={...f.snapshots.terminals[2].program,icon:"icons/shell.svg"};
 assert.deepEqual(texts(hover(shell.id)),["Shell","app · Workspace · Shell · local · zsh\nt3"]);
});

test("on glass the row you are in is raised, details sit in a pill and the icon carries the state",()=>{
 const icon="icons/codex.svg",draw=colors=>{const f=harness({colors});f.agent.program=f.terminal.program={...program,icon};f.view.sampleWorking=()=>{};f.render();
  f.snapshots.focus.terminal="t1";f.agent.focused=true;f.agent.seq=2;f.view.operations.set(f.view.result.rows.find(r=>r.address==="t1").id,{operation:"Running tests",at:f.now(),created:10});
  const tree=f.render(),row=f.view.result.rows.find(r=>r.address==="t1");assert(row.focused);
  const get=id=>nodes(tree).find(n=>n.attrs.id===id+row.id);return{row,entity:get("unified-entity-"),meta:get("unified-meta-"),icon:get("unified-icon-")};};
 const glass=draw(FROSTED),plain=draw({});
 const bar=({entity})=>entity.childNodes.some(n=>n.attrs?.w===3),lit=({entity})=>entity.childNodes.some(n=>String(n.attrs?.border_color).startsWith("#ffffff"));
 assert.deepEqual([lit(glass),bar(glass)],[true,false]);assert.deepEqual([lit(plain),bar(plain)],[false,true]);
 // The pill of the details is shorter than the row, and the row has room for both lines.
 assert(glass.meta.attrs.rounded>0);assert.equal(plain.meta.attrs.rounded,undefined);assert(glass.entity.attrs.h>glass.meta.attrs.h+22);
 const dots=({icon})=>nodes(icon).filter(n=>n.attrs.bg==="#147");assert.equal(dots(glass).length,1);assert.equal(dots(plain).length,0);
 // The first guide only repeats what the pills already show.
 const guides=({entity})=>entity.childNodes.filter(n=>String(n.attrs?.id).startsWith("unified-guide-")).length;assert.equal(guides(glass),Math.max(0,guides(plain)-1));
});

test("screen summaries and Git exceptions are bounded and scoped to the current commit",()=>{
 const s=projectModel.screenSummary("• Running npm test\nsecret=abcd\n❯ input");
 assert.equal(s.operation,"Running tests");assert(!s.text.includes("abcd"));assert(!s.text.includes("input"));
 assert.equal(projectModel.screenSummary("ordinary output").operation,"");
 for(const [line,op] of [["• Ran npm test","Running tests"],["• Explored","Reading files"],["Analyzed file","Reading files"],["Edited app.js","Editing files"]]) assert.equal(projectModel.screenSummary(line).operation,op);
 // Claude Code draws your next message between two rules and writes the session's name into the upper one. The hints and
 // the status line below it are not what the agent wrote.
 const rule="─".repeat(130),box=["● Done.",rule+" My session ──","❯ next","  second line",rule,"  Opus 5.6 · 87%","  ? for shortcuts"].join("\n");
 assert.equal(projectModel.screenSummary(box).text,"● Done.");
 // The status line may have a rule of its own, a shell command starts with another sign, and an older box may still be on screen.
 assert.equal(projectModel.screenSummary([box,rule].join("\n")).text,"● Done.");
 assert.equal(projectModel.screenSummary(["● Done.",rule,"! ls",rule,"! for bash mode"].join("\n")).text,"● Done.");
 assert.equal(projectModel.screenSummary([box.split("\n").slice(0,5).join("\n"),"● More.",rule,"❯ ",rule].join("\n")).text,"● Done.\n● More.");
 // Nothing else that is drawn with lines is cut: a question, a heading, a progress bar or a table keep their text.
 assert.equal(projectModel.screenSummary(["Pick one",rule,"  Which?","  1. Yes",rule].join("\n")).text,"Pick one\nWhich?\n1. Yes");
 for(const line of ["── Section ──","━━━━━━━━━━━━ 45%","│ a │ b │","a --- b"])assert.equal(projectModel.screenSummary("start\n"+line).text,"start\n"+line);
 assert.equal(projectModel.screenSummary("─ Worked for 1m 32s "+rule).text,"─ Worked for 1m 32s");
 assert.equal(projectModel.screenSummary("──────── Summary ────────").text,"Summary");
 // Lines without any text would only be gaps in the card.
 assert.equal(projectModel.screenSummary(["one","╌╌╌╌╌","╭──────╮","├──┼──┤","━━━━","two"].join("\n")).text,"one\ntwo");
 const git={branch:"main",oid:"one"},ci={branch:"main",oid:"one",at:1000,failed:2,number:3};
 assert.equal(projectModel.gitAlerts(git,ci,1010).text,"CI");
 assert.equal(projectModel.gitAlerts({...git,oid:"two"},ci,1010),null);
 assert.equal(projectModel.gitAlerts(git,ci,901000),null);
 assert.equal(projectModel.gitAlerts({...git,modified:2,conflicts:1,ahead:3}).text,"!1 M2 ↑3");
});
test('emoji cut at every title limit leaves no lone UTF-16 surrogate in the rendered sidebar, Pinned section or hover preview',async()=>{
 // Herdr converts every rendered string to Rust UTF-8; half an emoji stops the whole sidebar from re-rendering.
 const LONE=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
 const strings=(value,out=[],seen=new Set())=>{if(typeof value==='string')out.push(value);else if(Array.isArray(value))for(const item of value)strings(item,out,seen);else if(value&&typeof value==='object'&&!seen.has(value)){seen.add(value);if(value.attrs&&value.childNodes){strings(Object.values(value.attrs),out,seen);strings(value.childNodes,out,seen);}}return out;};
 const clean=(tree,label)=>{const all=strings(tree);assert(all.length>20,label);for(const text of all)assert(!LONE.test(text),`${label}: ${JSON.stringify(text.slice(0,40))}`);return all;};
 for(const lead of ['a','ab']){
  // "a😀😀…" splits a pair on even cuts and "ab😀😀…" on odd ones, so every limit (119, 159, 499, 1999, 2047, …) is exercised.
  const long=lead+'😀'.repeat(2100),f=harness();
  Object.assign(f.agent,{title:long,space_name:long,tab_name:long,pinned:true});Object.assign(f.terminal,{title:long,name:long});Object.assign(f.child,{title:long,name:long});
  f.space.name=long;f.space.tabs[0].name=long;
  const tree=f.render(),row=f.view.result.rows.find(row=>row.address==='t1');assert(row);
  assert(clean(tree,'project view').some(text=>text==='Pinned'),'the agent is rendered in the Pinned section');
  const tasks=[];f.cx.spawn=fn=>tasks.push(fn(f.cx));
  f.view.screen=async()=>projectModel.screenSummary(['','z'].map(pad=>'😀'.repeat(7000)+pad+'\na'+'😀'.repeat(100)+'\nab'+'😀'.repeat(100))[lead.length-1]);
  f.view.hoverRow(row,true,f.cx);f.advance(850);await tasks[0];assert(f.view.preview?.text,'hover preview loaded');
  const hovered=f.render(),entity=nodes(hovered).find(node=>node.attrs.id===`unified-entity-${row.id}`);entity.events.on_hover(true,f.cx);
  const tooltip=clean(f.render(),'hover preview').find(text=>text.includes(f.view.preview.text));assert(tooltip,'preview reaches the tooltip');
  clean(f.render({density:'compact'}),'compact');
  f.open('unified-view-menu');f.click('unified-view-menu-status');clean(f.render(),'status view');
 }
});

test("the unified toolbar ends where the layout's panel headers do", () => {
  const controls = nodes(harness().render({ headerHeight: 31 })).find(node => node.attrs.id === "unified-controls");
  assert.deepEqual(controls.childNodes.slice(0, 2).map(node => [node.attrs.id, node.attrs.h]), [["unified-toolbar", 31], ["unified-header-divider", 1]]);
});

const breathing = (f, collapsed, elapsed) => nodes(f.render({ collapsed }, elapsed)).filter(node => node.attrs.loop === "opacity").length;
function secondAgent(f, patch) {
  const terminal = f.snapshots.terminals[2], pane = f.snapshots.panes[1];
  terminal.program = program;
  const agent = { ...f.agent, address: terminal.address, pane: pane.pane, tab: pane.tab, title: "Second", seq: 9, ...patch };
  f.snapshots.agents.push(agent); return agent;
}

test("with motion on, the dot of an agent that starts to need you breathes for a minute unless you are at it", () => {
  for (const collapsed of [false, true]) {
    const look = { motion: true }, f = harness({ look }), start = 100000;
    Object.assign(f.agent, { status: "blocked", since: start });
    const dots = nodes(f.render({ collapsed })).filter(node => node.attrs.loop === "opacity");
    assert.equal(dots.length, 1); assert.equal(String(dots[0].attrs.id).startsWith("unified-rail-status-"), collapsed);
    Object.assign(f.agent, { focused: true, seq: 2 }); assert.equal(breathing(f, collapsed), 0);
    Object.assign(f.agent, { focused: false, seq: 3 }); assert.equal(breathing(f, collapsed), 1);
    look.motion = false; assert.equal(breathing(f, collapsed), 0);
    look.motion = true;

    // It ends by itself: the timer redraws once, however often the sidebar was drawn before.
    breathing(f, collapsed); breathing(f, collapsed);
    const redraws = f.notifications.length;
    f.advance(60000); assert.equal(f.notifications.length, redraws + 1);
    assert.equal(breathing(f, collapsed), 0);
    // A remote core may not say when it started, and its clock may be a little ahead or simply wrong.
    const now = f.now();
    for (const [since, dots] of [[null, 0], [now + 9e6, 0], [now + 5000, 1]]) { Object.assign(f.agent, { since, seq: f.agent.seq + 1 }); assert.equal(breathing(f, collapsed), dots); }
    Object.assign(f.agent, { status: "done", seq: f.agent.seq + 1 }); assert.equal(breathing(f, collapsed), 0);
  }
});

test("agents that started to need you at different times stop breathing one after the other", () => {
  // The second one may also have started earlier, for instance when its machine reconnects.
  for (const collapsed of [false, true]) for (const [first, second] of [[0, 30000], [30000, 0]]) {
    const f = harness({ look: { motion: true } }), start = f.now();
    Object.assign(f.agent, { status: "blocked", since: start - first });
    assert.equal(breathing(f, collapsed), 1);
    secondAgent(f, { since: start - second });
    assert.equal(breathing(f, collapsed), 2);
    const redraws = f.notifications.length;
    f.advance(start + 30000 - f.now()); assert.equal(f.notifications.length, redraws + 1);
    assert.equal(breathing(f, collapsed, 0), 1);
    f.advance(start + 60000 - f.now()); assert.equal(f.notifications.length, redraws + 2);
    assert.equal(breathing(f, collapsed, 0), 0);
  }
});

test("coming back to the window after a while lets the waiting agents breathe again, except the one in front of you", () => {
  for (const collapsed of [false, true]) {
    const front = { active: true }, f = harness({ look: { motion: true }, front }), start = f.now();
    Object.assign(f.agent, { status: "blocked", since: start - 300000 }); secondAgent(f, { since: null, focused: true });
    assert.equal(breathing(f, collapsed), 0);
    front.active = false; breathing(f, collapsed); front.active = true;
    assert.equal(breathing(f, collapsed, 9000), 0, "a glance at another window is not being away");
    front.active = false; breathing(f, collapsed); breathing(f, collapsed, 8000); front.active = true;
    assert.equal(breathing(f, collapsed, 8000), 1);
    f.advance(60000); assert.equal(breathing(f, collapsed), 0);
    // While you are elsewhere nothing is in front of you.
    front.active = false; Object.assign(f.snapshots.agents[1], { since: f.now(), seq: 10 });
    assert.equal(breathing(f, collapsed), 1);
  }
});

test('agents that need you or are done show a shape, a waiting one its model and expiring cache, and a preview tab its file icon',()=>{
 const f=harness();f.render();const row=f.view.result.rows.find(row=>row.address==='t1'),files=node=>nodes(node).map(item=>item.attrs.file).filter(Boolean);
 const draw=(kind,patch={},usage=null)=>{const view=Object.create(Object.getPrototypeOf(f.view));Object.assign(view,f.view);view.contextFor=()=>usage;return view[kind]({...row,...patch},...(kind==='entityRow'?[0,f.frame(),f.cx]:[false,f.frame(),f.owner,f.cx]));};
 for(const status of ['blocked','done'])for(const kind of ['entityRow','railRow'])assert(files(draw(kind,{status})).includes(projectModel.statusIcon(status)));
 const tab={kind:'tab',tabId:'tab-9',agent:null,program:null,target:{kind:'tab',id:'tab-9'}},icon='mods/files-plus/icons/types/python.svg',previews=value=>f.storage.set('files-plus.file-tabs.v1',{tabs:{'tab-9':{icon:value,pane:'pane-9'}}});
 previews(icon);assert(!files(draw('entityRow',tab)).includes(icon),'the preview pane is gone');f.snapshots.panes.push({pane:'pane-9',tab:'tab-9',terminal:null});for(const kind of ['entityRow','railRow'])assert(files(draw(kind,tab)).includes(icon));
 previews('data/private.png');for(const kind of ['entityRow','railRow'])assert(!files(draw(kind,tab)).includes('data/private.png'));
 const usage={label:'60%',tooltip:'',level:null,model:'Opus 5.6',cache:{label:'cache 8m left',warn:true}},meta=(status,value)=>nodes(draw('entityRow',{status},value)).find(item=>item.attrs.id==='unified-meta-'+row.id);
 assert.match(meta('idle',usage).childNodes[0],/^cache 8m left · Opus 5\.6/);assert.match(meta('working',usage).childNodes[0],/^Opus 5\.6/);
 assert.match(meta('idle',{...usage,cache:{label:'cache 50m left',warn:false}}).childNodes[0],/^Opus 5\.6/);
 for(const status of ['blocked','done']){const rail=nodes(draw('railRow',{status})).find(item=>item.attrs.id==='unified-rail-status-'+row.id);assert.equal(rail.attrs.size,13);assert.equal(rail.childNodes[0].attrs.size,12);}
 assert.equal(nodes(draw('railRow',{status:'working'})).find(item=>item.attrs.id==='unified-rail-status-'+row.id).attrs.size,8);
});
