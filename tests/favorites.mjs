import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { favoriteChoices } from "../mods/files-workspace-agents/favorite-state.js";

const peachSpace = { id: "peach", name: "peachCut-linux", tabs: [{ id: "tab", named: true, name: "Build" }] };
const remoteAgent = { space: "peach", address: "frontend/t9", title: "frontend@hades: ~/dev/peachCut-pr" };
const favoriteName = overrides => favoriteChoices([peachSpace], [{ ...remoteAgent, ...overrides }]).at(-1).name;
assert.equal(favoriteName({}), "peachCut-linux");
assert.equal(favoriteName({ title: remoteAgent.address }), "peachCut-linux");
assert.equal(favoriteName({ tab: "tab" }), "Build");
assert.equal(favoriteName({ title: "Review" }), "Review");

// Render the real favorites rows; dispatch GPUI callbacks with an event context.
const nodes = new Map(), store = new Map(), calls = [];
const pickerStore = new Map(), sharedStore = new Map();
let local = store;
function element() {
  const handlers = {}, childNodes = [];
  const row = new Proxy({ handlers, childNodes }, {
    get(target, method) {
      if (method in target) return target[method];
      return (...args) => {
        if (method === "when" && args[0]) args[1](row);
        if (method === "id") nodes.set(args[0], row);
        if (method === "child") childNodes.push(args[0]);
        if (method === "tooltip") target.tip = args[0];
        if (method === "on_mouse_down" && args[0] === "right") handlers.right = args[1];
        if (method.startsWith("on_")) handlers[method] = args.at(-1);
        return row;
      };
    }
  });
  return row;
}
const seed = [{ kind:"Space", id:"s", name:"S" }, { kind:"Agent", id:"a", name:"A" }];
const agent = (address, status) => ({ address, status, space:"s" });
const list = [agent("a","working"), agent("a","working"), agent("b","blocked"), agent("c","done")];
list.push(agent("helper","blocked"), agent("d","idle"));
const snapshot = items => favoriteChoices(seed.slice(0,1), items, [{address:"helper",parent:"a"}])[0].members;
assert.deepEqual(snapshot(list).map(a => a.id), ["a","b","c","d"]);
assert.deepEqual(snapshot([...list].reverse().map(a => ({...a,status:"done"}))).map(a => a.id), ["a","b","c","d"]);
let sidebarWidth=268;
const context = {
  ...await import("../mods/files-workspace-agents/favorite-state.js"),
  div:element, svg:element, h_flex:element, v_flex:element, theme:()=>({}), layout:()=>({}),
  spaces:()=>[seed[0]], agents:()=>list, shared:k=>sharedStore.get(k), setShared:(k,v)=>sharedStore.set(k,v), host:{terminals:()=>[{address:"helper",parent:"a"}]}, find:(_root,id)=>id==="sidebar"?{size:{px:sidebarWidth}}:undefined,
  localStorage:{getItem:k=>local.get(k), setItem:(k,v)=>local.set(k,v)}, run:(...args)=>calls.push(args)
};
const source = fs.readFileSync(new URL("../mods/files-workspace-agents/favorites.js", import.meta.url),"utf8");
const render = vm.runInNewContext(source.replace(/^import .*;$/gm,"").replaceAll("export ","")+"\nfavorites",context);
const view = { button(id,label,click) { const el=element().id(id); el.handlers.click=click; return el; } };
const cx = {notify(){}};
function draw(role) { local = role === "favorite-picker" ? pickerStore : store; nodes.clear(); render(view,{role,seed}); }
function event(id, type, y=0) {
  nodes.get(id).handlers[type]({position:{x:0,y},local_position:{y},pressed_button:"left"},cx);
}
function drag(from,to,y) {
  event(from,"on_mouse_down"); event(to,"on_mouse_move",y); draw(); event(to,"on_mouse_up",y); draw();
}
draw();
assert.equal(nodes.get("Space-s").tip,"S · This computer · 승인 대기 1 · 완료 1 · 작업 중 1 · 대기 중 1 · 미확인 완료 1 · s");
assert.match(nodes.get("favorite-status-s-b").tip, /승인 대기$/);
list.splice(2,1); draw();
assert(!nodes.has("favorite-status-s-b"));
assert.match(nodes.get("Space-s").tip,/완료 1 · 작업 중 1/);
drag("Space-s","Agent-a",21);
assert.deepEqual([...nodes.keys()].filter(k=>/^(Space|Agent)-/.test(k)),["Agent-a","Space-s"]);
event("Space-s","on_mouse_down"); event("Agent-a","on_mouse_move",6);
nodes.get("favorite-list").handlers.on_hover(false,cx); event("Agent-a","on_mouse_up",6);
assert.equal(calls.length,0);
drag("Space-s","Agent-a",6);
assert.deepEqual([...nodes.keys()].filter(k=>/^(Space|Agent)-/.test(k)),["Space-s","Agent-a"]);
event("Agent-a","on_mouse_down"); event("Agent-a","on_mouse_up");
assert.deepEqual(calls.map(c=>c[0]),["agent.focus"]);
draw("favorite-picker"); assert(nodes.has("Space-s")); assert(!nodes.has("Agent-a"));
nodes.get("Agent").handlers.click(cx); draw("favorite-picker"); assert(nodes.has("Agent-a"));
event("Agent-a","on_click"); draw(); assert(!nodes.has("Agent-a"));
draw("favorite-picker"); event("Agent-a","on_click"); draw(); assert(nodes.has("Agent-a"));
draw("favorite-picker"); event("Agent-c","on_click"); draw(); assert(nodes.has("Agent-c"));
sharedStore.clear(); draw(); assert(nodes.has("Agent-c"), "sidebar retains picker additions after shared state resets");
const completed = list.find(a => a.address === "c");
completed.status="idle"; draw();
assert.match(nodes.get("favorite-status-s-c").tip,/미확인 완료/);
completed.status="working"; draw();
assert.match(nodes.get("favorite-status-s-c").tip,/작업 중 · 미확인 완료/);
event("Agent-c","on_mouse_down"); event("Agent-c","on_mouse_up");
draw(); assert.doesNotMatch(nodes.get("favorite-status-s-c").tip,/미확인 완료/);
completed.status="done"; draw();
assert.match(nodes.get("favorite-status-s-c").tip,/미확인 완료/);
event("Space-s","on_mouse_down"); event("Space-s","on_mouse_up");
draw(); draw(); assert.doesNotMatch(nodes.get("favorite-status-s-c").tip,/미확인 완료/);
sidebarWidth=44; draw();
assert(nodes.has("favorite-list")); assert(nodes.has("manage-favorites"));
assert(!nodes.has("toggle-spaces") && !nodes.has("toggle-agents"));
const compactRows=[...nodes.keys()].filter(k=>/^(Space|Agent)-/.test(k));
assert(compactRows.indexOf("Space-s") < compactRows.indexOf("Agent-a"), "compact rows keep saved order");
assert(compactRows.includes("Space-s") && compactRows.includes("Agent-a"));
completed.status="working"; draw(); completed.status="done"; draw();
assert.match(nodes.get("Agent-c").tip,/미확인 완료/);
drag("Space-s","Agent-a",21);
assert.match(nodes.get("Agent-c").tip,/미확인 완료/);
drag("Space-s","Agent-a",6);
event("Agent-c","on_mouse_down"); event("Agent-c","on_mouse_up"); draw();
assert.equal(calls.at(-1)[0],"agent.focus");
assert.doesNotMatch(nodes.get("Agent-c").tip,/미확인 완료/);
sidebarWidth=268; draw();
assert(nodes.has("toggle-spaces") && nodes.has("toggle-agents"));
assert.deepEqual([...nodes.keys()].filter(k=>/^(Space|Agent)-/.test(k)),compactRows);
console.log("PASS favorites tabs, pins, status aggregation, persisted drag order, navigation and cancellation");

assert(!nodes.get("Space-s").handlers.right);
let popup;
context.MOD = "files-workspace-agents";
context.openOverlay = options => { popup = options.props; };
context.closeOverlay = () => {};
seed[0].machine = "dgx02";
draw();
assert(nodes.get("Agent-a").handlers.right);
nodes.get("Space-s").handlers.right({}, {stop_propagation(){}});
assert.equal(popup.machine, "dgx02");
render(view, popup);
nodes.get("reconnect-machine").handlers.click();
assert.equal(calls.at(-1)[0],"files-workspace-agents.reconnect-favorite");
const notices = [];
context.host.notify = n => notices.push(n);
let online = false;
context.host.exec = async (cmd, args) => {
  assert.equal(cmd,"hc");
  if (args[0] === "run") {
    assert.deepEqual([...args.slice(-5)],["hc","machine","login","--","dgx02"]);
    return {code:0,stdout:'{"wait":{"ended":true,"exit_code":0}}'};
  }
  return {code:0,stdout:JSON.stringify({machines:[{name:"dgx02",state:online?"connected":"unreachable",why:"SSH timed out"}]})};
};
await context.reconnectFavorites();
assert.equal(notices.at(-1).body,"SSH timed out");
online = true;
nodes.get("reconnect-machine").handlers.click();
await context.reconnectFavorites();
assert.equal(notices.at(-1).level,"success");
