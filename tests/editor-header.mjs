import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const values=new Map();let writes=0;
const source=fs.readFileSync('mods/files-workspace/document.js','utf8').replace(/^import .*;$/gm,'').replace('export function','function').replace('export default class','class');
const Document=vm.runInNewContext(source+'\nDocument',{settings:()=>({font_size:16}),TAB_KEY:"tabs",isMoving:()=>false,shared:k=>values.get(k),setShared:(k,v)=>{values.set(k,v);writes++;}});
const doc=new Document();Object.assign(doc,{info:{key:'file-a'},headerToken:'instance-a',buffer:{dirty:true}});
doc.publishHeader();const count=writes;doc.publishHeader();assert.equal(writes,count);
assert.equal(values.get('files-workspace.editor:file-a').dirty,true);
let saves=0,reloads=0;doc.save=()=>saves++;doc.reload=()=>reloads++;
values.set('files-workspace.editor-action:file-a',{token:'other-instance',action:'save',id:1});doc.takeHeader({});assert.equal(saves,0);
values.set('files-workspace.editor-action:file-a',{token:'instance-a',action:'save',id:2});doc.takeHeader({});doc.takeHeader({});assert.equal(saves,1);
values.set('files-workspace.editor-action:file-a',{token:'instance-a',action:'reload',id:3});doc.takeHeader({});assert.equal(reloads,1);
doc.discardArmed=true;doc.publishHeader();assert.equal(values.get('files-workspace.editor:file-a').discard,true);
console.log('PASS targeted header actions, stale-instance rejection, reload confirmation state and deduplicated status updates');

const fresh=new Document();fresh.load=()=>{};
fresh.init({key:'fresh',file:'/repo/note.md'},{focus_handle(){return {};},timer:{every(){}},spawn(){}});
assert.equal(fresh.markdown,true);assert.equal(fresh.previewMode,false);
fresh.buffer={text:'unsaved text',dirty:true};fresh.editor={identity:'same-editor'};
let prepared=0;fresh.preparePreview=()=>prepared++;
fresh.togglePreview({notify(){}});assert(fresh.previewMode);assert.equal(prepared,1);
fresh.togglePreview({notify(){}});assert(!fresh.previewMode);assert.equal(fresh.buffer.text,'unsaved text');assert(fresh.buffer.dirty);assert.equal(fresh.editor.identity,'same-editor');
console.log('PASS Source default and preview switching preserves unsaved text and editor instance');

const keyDoc = new Document(); const requests = []; let stopped = 0;
keyDoc.openSearch = replace => requests.push(replace);
const keyCx = { stop_propagation(){ stopped++; } };
for (const keystroke of ['ctrl-f','ctrl-h','cmd-f','cmd-alt-f','f','ctrl-s','ctrl-shift-f']) keyDoc.searchKeyUp({keystroke}, keyCx);
assert.deepEqual(requests, [false,true,false,true]); assert.equal(stopped,4);
console.log('PASS search key-up routing and unrelated key preservation');

let content='before', editorWrites=0, notifications=0;
const editDoc=new Document(); Object.assign(editDoc,{buffer:{text:content},discardArmed:true,note:'restored',editor:{value:()=>content,set_value(value){content=value;editorWrites++;}},updateTitle(){}});
const editCx={notify(){notifications++;}};
editDoc.applyTextChange('replacement',editCx); assert.equal(editDoc.buffer.text,'replacement'); assert.equal(editorWrites,1); assert(editDoc.draftPending); assert.equal(editDoc.note,null); assert.equal(editDoc.discardArmed,false);
content='typed'; editDoc.applyTextChange(content,editCx,false); assert.equal(editorWrites,1); assert.equal(editDoc.buffer.text,'typed');
editDoc.closed=true; editDoc.applyTextChange('late',editCx); assert.equal(content,'typed'); assert.equal(notifications,2);
console.log('PASS unified typed/replaced text updates and closed-document guard');

let selected;
doc.editor={value:()=> 'first\n\u{1F600}abc',set_selected_range:r=>selected=r};
doc.previewMode=true;
values.set('tabs.jump.file-a',{line:2,column:2});
doc.followLink();
assert.equal(selected.start,8);assert.equal(selected.end,8);
assert.equal(doc.previewMode,false);assert.equal(values.get('tabs.jump.file-a'),null);
console.log('PASS source link navigation with Unicode column and Preview open');
const pollSource=source+'\nDocument';
let disk='before', reads=0, job;
const PollDoc=vm.runInNewContext(pollSource,{TAB_KEY:'tabs',shared:()=>({}),focused:()=>({tab:'t'}),isMoving:()=>false,loadText:async()=>{reads++;return {text:disk};}});
const pane=new PollDoc();
pane.info={tab:'t',side:true};pane.buffer={baseRaw:'before',dirty:false};
let updates=0;pane.load=(_cx,loaded)=>{updates++;pane.buffer.baseRaw=loaded.text;};
const tick={spawn(fn){job=fn(tick);}};
pane.checkDisk(tick);await job;assert.equal(updates,0);
disk='after';pane.checkDisk(tick);await job;assert.equal(updates,1);
pane.buffer.dirty=true;pane.checkDisk(tick);assert.equal(reads,2);
pane.buffer.dirty=false;disk='later';pane.checkDisk(tick);pane.buffer.dirty=true;await job;assert.equal(updates,1);
console.log('PASS external refresh and preservation of pending edits');

const sibling = new Document(); sibling.info={side:true};
const fontCx={notify(){}};
fresh.changeFont("font-up",fontCx);
assert.equal(fresh.fontSize(),17); assert.equal(sibling.fontSize(),16);
fresh.previewMode=true; assert.equal(fresh.fontSize(),15);
fresh.changeFont("font-reset",fontCx);assert.equal(fresh.fontSize(),14);
fresh.previewMode=false;assert.equal(fresh.fontSize(),16);
console.log('PASS pane-local font size, mode-specific defaults and reset');

// Resolve remote reads explicitly so the three interleavings are deterministic.
function remoteDocument() {
  const reads = [], tasks = [];
  const RemoteDoc = vm.runInNewContext(pollSource, {
    TAB_KEY:'tabs', shared:()=>null, focused:()=>({tab:'t'}), isMoving:()=>false,
    remoteTextStamp:async()=>'stamp', loadText:()=>new Promise(resolve=>reads.push(resolve)),
    restoreDraft:(_key, loaded)=>({buffer:{baseRaw:loaded.text,dirty:false},version:loaded.version}),
    theme:()=>({}), settings:()=>({}), EditorState:{new:()=>({on(){},release(){}})}
  });
  const doc = new RemoteDoc();
  doc.headerToken='remote-test'; doc.info={key:'remote',tab:'t',on:'server',file:'/repo/a.md'};
  doc.buffer={baseRaw:'original',dirty:false};
  doc.publishHeader=()=>{}; doc.updateTitle=()=>{};
  const cx={notify(){},spawn(fn){tasks.push(fn(cx));}};
  return {doc,cx,reads,tasks};
}
for (const action of ['edit','reload','close']) {
  const {doc,cx,reads,tasks}=remoteDocument();
  doc.checkDisk(cx); await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads.length,1);
  if (action==='edit') doc.buffer.dirty=true;
  if (action==='close') doc.close();
  if (action==='reload') {
    doc.reload(cx);
    reads[1]({text:'manual reload',version:'new'});
    await tasks[1];
  }
  reads[0]({text:'older poll',version:'old'});
  await tasks[0];
  assert.equal(doc.buffer.baseRaw,action==='reload'?'manual reload':'original');
  assert.equal(doc.checking,false);
  assert.equal(doc.diskStamp,undefined);
}
console.log('PASS late SSH poll after edit, manual reload or close');
