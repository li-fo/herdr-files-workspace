import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const path='mods/files-workspace-agents/';
const read=name=>fs.readFileSync(path+name,'utf8').replace(/^\uFEFF/,'');
const split=await import('data:text/javascript;base64,'+Buffer.from(read('split.js')).toString('base64'));
const {STACK,SPLIT,KEY,find,state,leaves,withSplit,withoutSplit,isSplit,returnToTab,editTree,captureSizes,visibleTerminals}=split;
const plain=x=>JSON.parse(JSON.stringify(x));
const main={id:'main',type:'block',content:{tab:'active',pane:{header:{height:30}}}};
const root={id:'root',type:'row',children:[{id:STACK,type:'stack',active:'main',children:[main]},{id:'files',content:{mod:'files-workspace'}}]};
const picks=[{address:'frontend/t1',name:'A',machine:'frontend'},{address:'dgx01/t2',name:'B',machine:'dgx01'},{address:'t3',name:'C',machine:null},{address:'t4',name:'D',machine:null}];
let saved=state({open:true,picks:picks.slice(0,2)});
assert.equal(saved.version,2);assert.deepEqual(leaves(saved.tree).map(n=>n.id),['0','1']);
let opened=withSplit(root,saved);
assert.equal(find(root,STACK).children.length,1);
assert.deepEqual(find(opened,'main'),main);assert.deepEqual(find(opened,'files'),find(root,'files'));
assert.deepEqual(withoutSplit(opened),root);
assert.throws(()=>withSplit(root,[picks[0],picks[0]]));
assert.throws(()=>withSplit({id:'other'},saved));
assert.equal(returnToTab({space:'A',tab:'a'},{space:'B',tab:'b'}),true);
assert.equal(returnToTab({space:'A',tab:'a'},{space:'B',tab:'b'},true),false);
assert.equal(returnToTab(undefined,{space:'B',tab:'b'}),false);
assert.equal(returnToTab({space:'A',tab:'a'},{space:'A',tab:'b'},true),true);
assert.equal(returnToTab({space:'A',tab:'a'},{space:'A',tab:'b'}),true);
// Dragged ratios survive zoom, edits, and restoration, including mixed levels.
find(opened,'fw-agent-0').size.weight=3;
saved=captureSizes(saved,opened);
assert.deepEqual(saved.tree.weights,[3,1]);
const zoomed=editTree(saved,'zoom','1');
assert.deepEqual(visibleTerminals(withSplit(root,zoomed)),[picks[1].address]);
assert.deepEqual(captureSizes(zoomed,withSplit(root,zoomed)).tree.weights,[3,1]);
assert.deepEqual(editTree(zoomed,'zoom','1'),saved);
const swapped=editTree(saved,'swap','0','1');
assert.deepEqual(leaves(swapped.tree).map(n=>n.id),['1','0']);
assert.deepEqual(swapped.tree.weights,[3,1]);
let mixed=editTree(saved,'add-below','1',picks[2]);
assert.equal(mixed.tree.axis,'row');assert.equal(mixed.tree.children[1].axis,'column');
mixed=editTree(mixed,'add-right',leaves(mixed.tree)[2].id,picks[3]);
assert.equal(leaves(mixed.tree).length,4);
assert.deepEqual(visibleTerminals(withSplit(root,mixed)),picks.map(p=>p.address));
assert.throws(()=>editTree(mixed,'add-right','0',picks[1]));
const unchanged=plain(mixed);
const target=leaves(mixed.tree)[3].id;
const replace=editTree(mixed,'replace',target,{address:'other/t8',name:'Other'});
assert.equal(leaves(replace.tree)[3].id,target);
assert.deepEqual(mixed,unchanged);
for(const item of leaves(mixed.tree)) mixed=editTree(mixed,'remove',item.id);
assert.equal(mixed.tree,null);assert.equal(mixed.open,false);
console.log('PASS migration, stable IDs, mixed splits, swap, ratio capture, zoom, replace, removal and input immutability');

// Host integration: never spawn/kill/adopt/move sessions, and navigate to exact source pane.
let current=root,store=null,calls=[],messages=[],liveAgents=[],liveSpaces=[],livePanes=[];
const actions=read('actions.js').replace(/^import .*;\r?\n/gm,'').replaceAll('export function ','function ').replaceAll('export async function ','async function ');
const persisted = new Map(), sharedViews = new Map();
const localStorage = {getItem:k=>persisted.get(k) ?? null, setItem:(k,v)=>persisted.set(k,v)};
const api=vm.runInNewContext(actions+'\n({showSplit,closeSplit,showNormal,changeView,goToSpace})',{
 localStorage,...split,layout:()=>current,shared:()=>store,spaces:()=>liveSpaces,panes:()=>livePanes,agents:()=>liveAgents,
 setShared:(key,value)=>{if(key===KEY) store=value; else sharedViews.set(key,value); },
 exec:async (cmd,args)=>{assert.equal(cmd,'herdr-app');assert.equal(args[1],'layout.set');current=JSON.parse(args[2]).layout;return {code:0,stdout:'{"ok":true}'};},
 run:(name,args)=>{calls.push([name,plain(args)]);if(name==='layout.set')current=args.layout;
  if(name==='layout.select')find(current,args.stack).active=args.child;},
 openOverlay:()=>{},notify:n=>messages.push(n)
});
assert.equal(await api.showSplit(picks.slice(0,3),'column'),true);
const ids=leaves(state(store).tree).map(n=>n.id);
assert.equal(state(store).tree.axis,'column');
assert.equal(await api.changeView('zoom',ids[1]),true);
assert.equal(api.goToSpace(ids[1]),false);
assert.ok(isSplit(current),'failed navigation must keep the view');
liveAgents=[{address:picks[1].address,space:'source-space'}];
liveSpaces=[{id:'source-space'}];
livePanes=[{terminal:picks[1].address,tab:'exact-tab',pane:'exact-pane'}];
const before=plain(store);calls=[];
assert.equal(api.goToSpace(ids[1]),true);
assert.deepEqual(calls.map(c=>c[0]),['layout.select','space.select','tab.select','pane.focus']);
assert.deepEqual(calls[2][1],{id:'exact-tab'});assert.deepEqual(calls[3][1],{pane:'exact-pane'});
assert.deepEqual(plain(store),before);assert.ok(!isSplit(current));
await api.showSplit();assert.ok(isSplit(current));assert.equal(store.zoom,ids[1]);
await api.changeView('remove',ids[0]);assert.equal(store.zoom,null);
assert.equal(await api.closeSplit(),true);
const recalled = JSON.parse(localStorage.getItem(KEY+".last-view"));
assert.deepEqual(leaves(recalled.tree).map(n=>n.agent.address),picks.slice(1,3).map(p=>p.address));
assert.deepEqual(plain(current),root);
assert.ok(calls.every(([name])=>!['terminal.kill','terminal.open','terminal.keep','pane.close','tab.close','tab.new','pane.split'].includes(name)));
console.log('PASS source navigation, missing-source safety, retained overview, zoom return, and non-destructive lifecycle');

// Deferred UI: exercise selection, single-item actions and dynamic tab focus.
class Element { constructor(){this.nodes=[];this.events={};} }
function element(){let proxy;const target=new Element();proxy=new Proxy(target,{get(t,key){
 if(key in t)return t[key];return (...args)=>{
  if(key==='id')t.identity=args[0];if(key==='child')t.nodes.push(args[0]);if(key==='children')t.nodes.push(...args[0]);
  if(key==='when'&&args[0])args[1](proxy);
  if(key==='on_size_change')t.events.size=args[0];if(key==='on_click')t.events.click=args[0];if(key==='on_mouse_up')t.events.mouse_up=args[1];return proxy;
 };
}});return proxy;}
function node(tree,id){if(tree?.identity===id)return tree;for(const child of tree?.nodes||[]){const n=node(child,id);if(n)return n;}}
let properties={role:'picker',mode:'create',overlay:'picker'},selected,closed=false;
const agentList=picks.map((p,i)=>({...p,space:'space'+i,space_name:p.name,status:'idle'}));
const source=read('main.js').replace(/^import .*;\r?\n/gm,'').replace('export default class','class');
const cx={stop_propagation(){},notify(){}};
const uiHost={InputState:{new:()=>({text:"",on(){},value(){return this.text;},set_value(v){this.text=v;}})},localStorage:{getItem:()=>null},Tabs:class{},panes:()=>[],svg:element,showNormal:()=>{},div:element,h_flex:element,v_flex:element,
 props:()=>properties,agents:()=>agentList,spaces:()=>[],shared:key=>key===KEY ? store : sharedViews.get(key),
 state,leaves,KEY,MOD:split.MOD,theme:()=>({}),terminals:()=>[],
 request:(action,args)=>{selected={action,...args};return true;},closeOverlay:()=>{closed=true;},
 changeView:(action,id,payload)=>{selected={action,id,payload};return true;},goToSpace:()=>{},openOverlay:()=>{}};
const Picker=vm.runInNewContext(source+'\nAgentWorkspace',uiHost);
store=null;const picker=new Picker();picker.init({},{});
node(picker.render(cx),'restore-last').events.click({},cx);
assert.equal(selected.action,'restore');
assert.deepEqual(plain(selected.snapshot),recalled);
for(const pick of picks)node(picker.render(cx),'choose-'+pick.address).events.click({},cx);
node(picker.render(cx),'initial-column').events.click({},cx);
node(picker.render(cx),'apply-agents').events.click({},cx);
assert.equal(selected.picks.length,4);assert.equal(selected.axis,'column');assert.ok(closed);
store=saved;properties={role:'picker',mode:'swap',target:'0'};
const swapPicker=new Picker();swapPicker.init({},{});
node(swapPicker.render(cx),'choose-1').events.click({},cx);
node(swapPicker.render(cx),'apply-agents').events.click({},cx);
assert.deepEqual(plain(selected),{action:'swap',target:'0',payload:'1'});
properties={role:'header',view:'0',address:picks[0].address};
assert.ok(node(swapPicker.render(cx),'zoom-agent'));
properties={role:'menu',target:'0'};assert.ok(node(swapPicker.render(cx),'go-to-space'));
properties={role:'view-settings',overlay:'settings'};
uiHost.run=command=>{selected=command;};
node(swapPicker.render(cx),'keep-on-space-change').events.click({},cx);
assert.equal(selected,split.MOD+'.toggle-follow');
let activeSpace={id:'A',active:true,tabs:[{id:'a',active:true,name:'a'}]};
let focus={pane:null,terminal:picks[0].address},normalCalls=0,focusCalls=[];
let tabLayout=opened,keepOnSpaceChange=true;
const tabsSource=read('tabs.js').replace(/^import .*;\r?\n/gm,'').replace('export default class','class');
const panelStore=new Map();
const TabController=vm.runInNewContext(tabsSource+'\nTabs',{
 View:class{},div:element,svg:element,image:element,h_flex:element,
 base:{},localStorage:{getItem:key=>panelStore.get(key) ?? null,setItem:(key,value)=>panelStore.set(key,value)},
 spaces:()=>[activeSpace],panes:()=>[],focused:()=>focus,
 layout:()=>tabLayout,shared:key=>key===KEY?saved:key===KEY+'.keep-on-space-change'?keepOnSpaceChange:[],theme:()=>({}),window:()=>({}),settings:()=>({zoom:1}),
 KEY,MOD:split.MOD,state,isSplit,returnToTab,visibleTerminals,showNormal:()=>normalCalls++,
 run:(command,args)=>focusCalls.push([command,args]),openOverlay:()=>{},request:()=>{},choose:()=>{}
});
const bar=new TabController();bar.init();bar.render();
assert.equal(focusCalls.at(-1)[0],'pane.focus');
activeSpace={id:'B',active:true,tabs:[{id:'b',active:true,name:'b'}]};focus={pane:'hidden',terminal:'hidden-terminal'};
bar.render();assert.equal(normalCalls,0);assert.equal(focusCalls.at(-1)[1].terminal,picks[0].address);
tabLayout=withSplit(root,zoomed);bar.render();assert.equal(focusCalls.at(-1)[1].terminal,picks[1].address);
node(bar.render(),'tab-b').events.mouse_up();assert.equal(normalCalls,1);
activeSpace.tabs=[{id:'new-tab',active:true,name:'new'}];bar.render();assert.equal(normalCalls,2);
keepOnSpaceChange=false;
const beforeFocus=focusCalls.length, beforeState=JSON.stringify(saved);
activeSpace={id:'C',active:true,tabs:[{id:'c',active:true,name:'c'}]};
bar.render();assert.equal(normalCalls,3);
assert.equal(focusCalls.length,beforeFocus,'do not focus a hidden Agents View after switching Space');
assert.equal(JSON.stringify(saved),beforeState,'returning to workspace preserves the overview');
console.log('PASS multi-picker, swap picker, deferred header/menu, variable-size focus, Space persistence and ordinary-tab return');
// A persistent tab copy owns async changes. Popups enqueue before closing.
const values=new Map([[KEY,plain(saved)]]);let failCli=false,attempts=0;
const queued=vm.runInNewContext(actions+'\n({request,applyRequest,resetRequests})',{
 localStorage,terminals:()=>picks,...split,layout:()=>root,shared:key=>values.get(key),setShared:(key,value)=>values.set(key,value),
 spaces:()=>[],panes:()=>[],agents:()=>[],run:()=>{},notify:()=>{},openOverlay:()=>{},
 exec:async()=>{attempts++;return failCli?{code:1,stderr:'rejected'}:{code:0,stdout:'{"ok":true}'};}
});
assert.equal(queued.request('show',{picks}),true);
assert.equal(queued.request('close'),false,'reject overlapping edits');
await queued.applyRequest();
assert.equal(attempts,1);
assert.equal(typeof values.get(KEY).tree,'string','deep state crosses host bridge as JSON');
const retained=plain(values.get(KEY));failCli=true;
assert.equal(queued.request('close'),true);await queued.applyRequest();
assert.deepEqual(plain(values.get(KEY)),retained,'failed CLI update keeps saved arrangement');
assert.equal(values.get(KEY+'.busy'),false,'failure releases busy flag');
console.log('PASS serialized async requests, host-depth-safe state and failed-layout preservation');

failCli=false;
queued.request("restore",{snapshot:recalled});await queued.applyRequest();
assert.deepEqual(state(values.get(KEY)).tree,recalled.tree);
const reopened=plain(values.get(KEY));
const missing=state({version:2,tree:split.newTree([{address:"gone"}])});
queued.request("restore",{snapshot:missing});await queued.applyRequest();
assert.deepEqual(plain(values.get(KEY)),reopened);
const managerSource=read("saved-views.js").replace("export async function","async function").replace(/^import .*;$/gm,"").replace("export function","function");
const manager=vm.runInNewContext(managerSource+"\nsavedViews",{
 ...uiHost,shared:key=>values.get(key),request:(action,args)=>{
   if(action==="save-layouts") return queued.request(action,args);
   return uiHost.request(action,args);
 },currentState:()=>recalled,Input:{new:element},
 InputState:{new:()=>assert.fail("Cannot create input state during render")}
});
const legacyKey=KEY+".favorite-layouts";
let imported=null;
const migrate=vm.runInNewContext(managerSource+"\nrecoverFavoriteLayouts",{
 KEY,shared:()=>imported,setShared:(_,v)=>{imported=v;},appHome:()=>"/herdr",
 localStorage:{getItem:()=>null,setItem(){}},readdir:()=>["store-a.json","store-b.json","store.json"],
 readFile:path=>JSON.stringify({[legacyKey]:JSON.stringify([{id:path,name:path,snapshot:recalled}])})
});
await migrate();assert.equal(JSON.parse(imported).length,2);
imported="[]";await migrate();assert.equal(imported,"[]","Deleted layouts must stay deleted");
const page=()=>manager(picker,{mode:"favorites"});
assert.ok(picker.favoriteName);
node(page(),"save-favorite").events.click({},cx);assert.equal(values.get(KEY+".favorite-layouts"),undefined);picker.favoriteName.set_value("Ports");node(page(),"save-favorite").events.click({},cx);
await queued.applyRequest();
const layouts=()=>JSON.parse(localStorage.getItem(KEY+".favorite-layouts"));
const id=layouts()[0].id;
node(page(),"rename-"+id).events.click({},cx);picker.favoriteName.set_value("Mac + Win");
node(page(),"save-favorite").events.click({},cx);await queued.applyRequest();assert.equal(layouts()[0].name,"Mac + Win");
picker.favoriteSource=saved;node(page(),"update-"+id).events.click({},cx);
await queued.applyRequest();assert.deepEqual(layouts()[0].snapshot,plain(saved));
node(page(),"open-"+id).events.click({},cx);assert.equal(selected.action,"restore");
node(page(),"delete-"+id).events.click({},cx);node(page(),"delete-"+id).events.click({},cx);
await queued.applyRequest();assert.deepEqual(layouts(),[]);
console.log("PASS last-view restore, unavailable sessions and favorite layout CRUD");

panelStore.set('panels', JSON.stringify({legacy:'files'}));
const firstBar=new TabController(), secondBar=new TabController();
firstBar.init(); secondBar.init();
const record=(bar,id,choice)=>bar.syncPanel({id},{hidden:!choice},{active:choice},['files','changes']);
record(firstBar,'one','files'); record(secondBar,'two','changes'); record(firstBar,'one',null);
assert.equal(panelStore.get('panel.two'),'changes');
assert.equal(panelStore.get('panel.one'),'');
record(secondBar,'legacy','files');
assert.equal(panelStore.get('panel.legacy'),'files');
console.log('PASS independent panel writes and legacy preferences');
const remoteSpace={id:"server-b/space",name:"project",machine:"server-b",tabs:[{id:"server-b/tab"}]};
const sourcePane={pane:"server-b/pane",terminal:"server-b/t1",tab:"server-b/tab",cwd:"/work/project"};
properties={role:"picker",mode:"replace",target:"0"};
uiHost.panes=()=>[sourcePane];
uiHost.spaces=()=>[remoteSpace];
node(picker.render(cx),"source-1").events.click({},cx);
node(picker.render(cx),"choose-server-b/t1").events.click({},cx);
node(picker.render(cx),"apply-agents").events.click({},cx);
assert.deepEqual(plain(selected),{action:"replace",target:"0",payload:{address:"server-b/t1",name:"project",machine:"server-b"}});
console.log("PASS existing remote shell replaces only the selected view");

// Narrow tab strip exposes all tabs, including ones outside the scroll viewport.
activeSpace.tabs=[{id:"first",active:true},{id:"second"},{id:"last"}];
bar.render().events.size({width:680},cx);
let narrowBar=bar.render();
assert.ok(!node(narrowBar,"agent-split-tab").nodes.includes("Agents View"));
node(narrowBar,"previous-tab").events.click();
assert.deepEqual(plain(focusCalls.at(-1)),["tab.select",{id:"last"}]);
node(narrowBar,"next-tab").events.click();
assert.deepEqual(plain(focusCalls.at(-1)),["tab.select",{id:"second"}]);
narrowBar.events.size({width:1000},cx);
assert.ok(!node(bar.render(),"next-tab"));
assert.ok(node(bar.render(),"agent-split-tab").nodes.includes("Agents View"));
console.log("PASS narrow tab navigation, wraparound and expanded labels");
