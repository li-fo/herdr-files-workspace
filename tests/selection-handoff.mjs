import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { favoriteChoices } from "../mods/files-workspace-agents/favorite-state.js";

const source = fs.readFileSync(new URL("../mods/files-workspace-agents/selection-handoff.js", import.meta.url), "utf8");
const calls = [], messages = [];
let pending, status = "idle", clipboard = "";
const address = "mini01/t7", text = "line one\n\n  line two";
const cx = { notify() {}, spawn(fn) { pending = fn(cx); }, read_from_clipboard: () => clipboard };
const Handoff = vm.runInNewContext(source.replace(/^import .*;$/gm,"").replace("export class","class") + "\nSelectionHandoff", {
  favoriteChoices, TextareaState:{new:()=>({set_value(v){this.text=v;}, value(){return this.text;}})},
  spaces:()=>[{id:"mac",name:"peachCut-Mac"}], shared:()=>null, terminals:()=>[],
  agents:()=>[{address,space:"mac",status},{address:"t1",space:"win",status:"idle"}],
  notify:n=>messages.push(n), closeOverlay:id=>calls.push(id),
  exec:async (_,args)=>{ calls.push([...args]); return {code:0,stdout:'{"started":true}'}; }
});
clipboard = text;
const draft = new Handoff({}, {role:"selection-handoff",source:"t1",overlay:"dialog"},cx);
assert.deepEqual(Array.from(draft.recipients(),a=>a.id),[address]);
draft.target = address;
status = "working"; draft.send(cx); assert.equal(calls.length,0);
status = "idle"; draft.send(cx); draft.send(cx); await pending;
assert.deepEqual(calls,[["send","--json","--if","idle","--",address,text],"dialog"]);
assert.equal(messages.length,1);
console.log("PASS handoff recipient, multiline text, status recheck and duplicate submission");
