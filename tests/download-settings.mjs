import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the actual transfer queue with Herdr's UI/process boundary mocked.
const values = new Map(), transfers = [];
let picked = null, pickerCalls = 0, remoteCalls = 0;
const shared = key => values.get(key);
const setShared = (key,value) => values.set(key,value);
const pickFolder = async () => { pickerCalls++; return picked; };
function loadSettings() {
  const source = fs.readFileSync('mods/files-workspace/download-settings.js','utf8')
    .replace(/^import .*;$/gm,'').replaceAll('export ', '');
  const context = vm.createContext({shared,setShared,pickFolder});
  return vm.runInContext(source + '\n({downloadDirectory,chooseDownloadDirectory})',context);
}
const settings = loadSettings();
const source = fs.readFileSync('mods/files-workspace/main.js','utf8')
  .replace(/^import .*;$/gm,'').replace('export default class Files','class Files');
const context = vm.createContext({
  ...settings, shared, setShared, View:class {}, isWindows:()=>true,
  home:()=> 'C:/Users/test', appHome:()=> 'C:/Herdr',
  exec:async (...args)=>{transfers.push(args);return {code:0,stdout:'',stderr:''};},
  hc:async ()=>{remoteCalls++;return {stdout:JSON.stringify({machines:[{name:'server',target:'host'}]})};}
});
const operations = fs.readFileSync('mods/files-workspace/file-operations.js','utf8').replace(/^import .*;$/gm,'').replaceAll('export ', '');
context.windows = async (action, args) => { transfers.push([action,args]); return {code:0,stdout:'',stderr:''}; };
Object.assign(context, vm.runInContext(operations+'\n({sshTarget,startDownload,startUpload,placeUpload})',context));
const queueSource = fs.readFileSync('mods/files-workspace/transfer-queue.js','utf8').replace(/^import .*;$/gm,'').replace('export default class', 'class');
const TransferQueue = vm.runInContext(queueSource+'\nTransferQueue', context);
context.TransferQueue = TransferQueue;
const {Files,MENU,STRINGS} = vm.runInContext(source+'\n({Files,MENU,STRINGS})',context);
const target={dir:false,on:null};
assert.equal(MENU(target,STRINGS.en)[0][1],'Download to Downloads');
assert.equal(MENU(target,STRINGS.en)[1][1],'Download to…');
const panel = new Files();panel.transfers=new TransferQueue(()=>STRINGS.en,()=>{});
await panel.download('C:/source/a.txt','a.txt',false,'server',true);
assert.equal(transfers.length,0);assert.equal(remoteCalls,0);assert.equal(settings.downloadDirectory(),null);
picked="F:\\받은 파일 ' [test]";
await panel.download('C:/source/a.txt','a.txt',false,null,true);
assert.equal(transfers.at(-1)[1][1],picked);
assert.equal(panel.jobs[0].destination,picked);
assert.equal(loadSettings().downloadDirectory(),picked); // New module/panel reads persisted shared value.
assert.equal(MENU(target,STRINGS.en)[0][1],`Download to ${picked}`);
assert.equal(MENU({...target,dir:true},STRINGS.en)[0][1],`Download to ${picked}`);
const calls=pickerCalls;
await panel.download('/tmp/a.txt','a.txt',false,'server');
assert.equal(pickerCalls,calls);assert.equal(transfers.at(-1)[1][1],picked);
assert.equal(transfers.at(-1)[1][0],'host:/tmp/a.txt');
const before=transfers.length, last=picked;
picked=null;
await panel.download('C:/source/a.txt','a.txt',false,null,true);
assert.equal(transfers.length,before);assert.equal(settings.downloadDirectory(),last);
picked='F:\\Other';await panel.download('C:/source/a.txt','a.txt',false,null,true);
assert.equal(panel.jobs[0].destination,last); // In-flight jobs never follow later preference changes.
values.clear();
await panel.download('C:/source/a.txt','a.txt',false,null);
assert.equal(transfers.at(-1)[1][1],''); // Windows resolves its real Downloads known folder.
console.log('PASS menu labels, picker cancellation, remembered path across panel loads, quick download, remote routing and in-flight destination snapshot');

// A completed upload asks before replacing anything and carries the selected policy
// only to the rest of that batch. Duplicate input names get independent staging.
let staging = 0;
context.exec = async command => ({code:0,stdout:command === 'mktemp' ? '/target/.herdr-upload.' + ++staging : ''});
context.readTextFile = async () => '0';
context.notify = message => assert.notEqual(message.level,'error',message.body);
const policies = [], prompts = [];
context.moveFiles = async ([item]) => {
  policies.push(item.policy);
  return item.policy ? {completed:[item]} : {completed:[],conflict:{src:item.src,dest:item.dest}};
};
const uploads = new TransferQueue(()=>STRINGS.en,()=>{},async conflict=>{
  prompts.push(conflict);
  return {choice:'rename',all:true};
});
await uploads.upload(['/a/note.md','/b/note.md'],'/target','server');
assert.equal(uploads.jobs.length,2);
assert.notEqual(uploads.jobs[0].tmp,uploads.jobs[1].tmp);
let polling;
const cx = {notify(){},spawn(fn){polling=fn(cx);}};
uploads.poll(cx);
await polling;
assert.deepEqual(policies,[null,'rename','rename']);
assert.equal(prompts.length,1);
assert.equal(prompts[0].dest,'/target/note.md');
assert.equal(prompts[0].src,'/a/note.md');
console.log('PASS upload conflict prompt, independent staging and batch rename policy');
