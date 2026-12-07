import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { favoriteChoices } from "../mods/files-workspace-agents/favorite-state.js";

const source = fs.readFileSync(new URL("../mods/files-workspace-agents/selection-handoff.js", import.meta.url), "utf8");
const calls = [], messages = [];
const opened = [];
const responses = [];
let active = {terminal:"t1",selection:null};
let pending, status = "idle", clipboard = "";
const address = "mini01/t7", text = "line one\n\n  line two";
const cx = { notify() {}, spawn(fn) { pending = fn(cx); }, read_from_clipboard: () => clipboard };
const store = new Map();
const {Handoff, drainHandoffs} = vm.runInNewContext(source.replace(/^import .*;$/gm,"").replaceAll("export ","") + "\n({Handoff:SelectionHandoff, drainHandoffs})", {
  h_flex:element,v_flex:element,div:element,Textarea:{new:element},favoriteMark:element,theme:()=>({}),host:{settings:()=>({})},
  focused:()=>active, openOverlay:p=>opened.push(p), run:name=>calls.push(name),
  favoriteChoices, TextareaState:{new:()=>({set_value(v){this.text=v;}, value(){return this.text;}})},
  spaces:()=>[{id:"mac",name:"peachCut-Mac"},{id:"win",name:"peachCut-Win"}], shared:key=>store.get(key), setShared:(key,value)=>store.set(key,value), terminals:()=>[],
  agents:()=>[{address,space:"mac",status},{address:"t1",space:"win",status:"idle",program:{name:"Codex"}}],
  notify:n=>messages.push(n), closeOverlay:id=>calls.push(id),
  exec:async (_,args)=>{ calls.push([...args]); return responses.shift() ?? {code:0,stdout:'{"started":true}'}; }
});
clipboard = text;
const menu = new Handoff({}, {target:{terminal:"t1"}}, {...cx,focus_handle:()=>({focus(){}})});
menu.openDraft();
const manual = new Handoff({}, opened.pop().props,cx);
assert.equal(manual.input.value(),text);
assert.equal(manual.clipboardDraft,true);
active.selection = {start:{row:0,col:0},end:{row:1,col:4}};
menu.openDraft();
assert.equal(calls.pop(),"terminal.copy");
const draft = new Handoff({}, {...opened.pop().props,overlay:"dialog"},cx);
assert.equal(draft.input.value(),text);
assert.deepEqual(Array.from(draft.recipients(),a=>a.id),[address]);
// Dispatch through the rendered row and its ancestors, as a GPUI click bubbles.
const rendered = new Map();
function element() {
  const node = { parent:null, click:null };
  const el = new Proxy(node,{get(target,key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "id") rendered.set(args[0],el);
      if (key === "on_click") node.click=args[0];
      if (key === "when" && args[0]) args[1](el);
      if (key === "child" || key === "children") {
        for (const child of args.flat()) if (child && typeof child === "object") child.parent=el;
      }
      return el;
    };
  }});
  return el;
}
draft.view.button=(id,_label,_action,enabled)=>{ const el=element().id(id); el.enabled=enabled; return el; };
draft.render(cx);
assert.equal(rendered.get("send").enabled,false);
let stopped=false;
for(let el=rendered.get("to-"+address); el && !stopped; el=el.parent) {
  el.click?.({}, {...cx,stop_propagation(){stopped=true;}});
}
assert.equal(draft.target,address);
assert.deepEqual(calls,[],"selecting a remote recipient must keep the draft open");
draft.render(cx);
assert.equal(rendered.get("send").enabled,true);
rendered.get("handoff-surface").click();
assert.deepEqual(calls.splice(0),["dialog"],"clicking outside still dismisses the dialog");
status = "working"; draft.send(cx); assert.equal(calls.length,0);
status = "idle"; draft.send(cx); draft.send(cx);
assert.deepEqual(calls,["files-workspace-agents.send-handoff","dialog"]);
calls.length = 0;
await drainHandoffs();
assert.deepEqual(calls,[["send","--json","--if","idle","--",address,"From: peachCut-Win · Codex · This computer · t1\n\n"+text]]);
assert.equal(messages.length,1);
for (const [hint, retry] of [["nothing was typed", true], ["submission uncertain", false]]) {
  const next = new Handoff({}, {role:"selection-handoff",source:"t1",overlay:"dialog"},cx);
  next.target = address;
  calls.length = 0;
  responses.push({code:1,stderr:JSON.stringify({error:{kind:"status_mismatch",hint,message:"t7 is done, not idle"}})});
  next.send(cx);
  assert.equal(calls.pop(),"dialog");
  calls.length = 0;
  await drainHandoffs();
  assert.equal(calls.filter(Array.isArray).length,retry ? 2 : 1);
  if (retry) {
    assert.deepEqual(calls[1],["send","--json","--",address,calls[0].at(-1)]);
    assert.equal(messages.at(-1).level,"success");
  } else assert.equal(messages.at(-1).level,"error");
}
console.log("PASS handoff recipient, multiline text, status recheck and duplicate submission");

const selectionHelpers = source.slice(source.indexOf("function matchesCodexDraft"),source.indexOf("const handoffQueue"));
const current = {address, turn:5, status:{app:"codex",state:"done"}};
const screen = "› <hc from=\"t12\">" + text + "</hc>\n\n GPT · model · Context 54% left";
for (const [visible, app, expectedKeys] of [[screen,"codex",1],[screen+"","claude",0],[screen.replace("line two","different"),"codex",0]]) {
  let keysSent = 0;
  const recover = vm.runInNewContext(selectionHelpers+"\nconfirmCodexSubmission", {
    exec:async (_, [command])=>{
      if (command === "keys") keysSent++;
      const value = command === "read" ? {text:visible} : {...current,status:{app,state:keysSent ? "working":"done"}};
      return {code:0,stdout:JSON.stringify(value)};
    }
  });
  assert.equal(await recover(address,text,{started:false,turn:5}),Boolean(expectedKeys));
  assert.equal(keysSent,expectedKeys);
}
