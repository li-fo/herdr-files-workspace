import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { favoriteChoices } from "../mods/files-workspace-agents/favorite-state.js";

const source = fs.readFileSync(new URL("../mods/files-workspace-agents/selection-handoff.js", import.meta.url), "utf8");
const calls = [], messages = [];
const opened = [];
let active = {terminal:"t1",selection:null};
let pending, status = "idle", clipboard = "";
const address = "mini01/t7", text = "line one\n\n  line two";
const cx = { notify() {}, spawn(fn) { pending = fn(cx); }, read_from_clipboard: () => clipboard };
const Handoff = vm.runInNewContext(source.replace(/^import .*;$/gm,"").replace("export class","class") + "\nSelectionHandoff", {
  focused:()=>active, openOverlay:p=>opened.push(p), run:name=>calls.push(name),
  favoriteChoices, TextareaState:{new:()=>({set_value(v){this.text=v;}, value(){return this.text;}})},
  spaces:()=>[{id:"mac",name:"peachCut-Mac"},{id:"win",name:"peachCut-Win"}], shared:()=>null, terminals:()=>[],
  agents:()=>[{address,space:"mac",status},{address:"t1",space:"win",status:"idle",program:{name:"Codex"}}],
  notify:n=>messages.push(n), closeOverlay:id=>calls.push(id),
  exec:async (_,args)=>{ calls.push([...args]); return {code:0,stdout:'{"started":true}'}; }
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
draft.target = address;
status = "working"; draft.send(cx); assert.equal(calls.length,0);
status = "idle"; draft.send(cx); draft.send(cx); await pending;
assert.deepEqual(calls,[["send","--json","--if","idle","--",address,"From: peachCut-Win · Codex · This computer · t1\n\n"+text],"dialog"]);
assert.equal(messages.length,1);
console.log("PASS handoff recipient, multiline text, status recheck and duplicate submission");
