import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const src=fs.readFileSync('mods/files-workspace/main.js','utf8');
let active={id:'dgx/space',active:true,machine:'dgx',folder:'/repo'};
let focus={tab:'terminal',pane:'terminal',cwd:'/repo'};
const location=vm.runInNewContext(src.slice(src.indexOf('const browseLocations ='),src.indexOf('const key ='))+'\nlocation',{
 props:()=>({}),spaces:()=>[active],focused:()=>focus,panes:()=>[{pane:'terminal',cwd:focus.cwd,program:focus.program}],isWindows:()=>false,
 tabContext:tab=>tab==='editor'?{root:'/repo/docs/tmp',on:'dgx'}:null
});
assert.equal(location().cwd,'/repo');
// Parent and unrelated terminal directories must not change an established root.
active={id:'pinned',active:true,machine:'dgx',folder:'/test/test-sub'};
focus={tab:'terminal',pane:'terminal',cwd:'/test/test-sub'};
assert.equal(location().cwd,'/test/test-sub');
for(const cwd of ['/test','/elsewhere','/test/test-sub/docs']) {
  focus={tab:'new-terminal',pane:'terminal',cwd};
  assert.equal(location().cwd,'/test/test-sub');
}
active={id:'other-pinned',active:true,machine:'dgx',folder:'/other'};
focus={tab:'terminal',pane:'terminal',cwd:'/other'};
assert.equal(location().cwd,'/other');
active={id:'pinned',active:true,machine:'dgx',folder:'/test/test-sub'};
focus={tab:'terminal',pane:'terminal',cwd:'/test'};
assert.equal(location().cwd,'/test/test-sub');
// Machine identity still takes precedence over the old pin.
active={...active,machine:'other-host',folder:'/new-machine'};
focus={tab:'terminal',pane:'terminal',cwd:'/new-machine'};
assert.equal(location().cwd,'/new-machine');
assert.equal(location().on,'other-host');

let windowsAgent=false;
let windowsCwd='F:\\test\\test-sub';
const windowsLocation=vm.runInNewContext(src.slice(src.indexOf('const browseLocations ='),src.indexOf('const key ='))+'\nlocation',{
 props:()=>({}),spaces:()=>[{id:'win',active:true,machine:null,folder:'F:\\test\\test-sub'}],
 focused:()=>({tab:'t',pane:'p',cwd:windowsCwd}),panes:()=>[{pane:'p',cwd:windowsCwd,program:{agent:windowsAgent}}],isWindows:()=>true,tabContext:()=>null
});
assert.equal(windowsLocation().cwd,'F:/test/test-sub');
windowsCwd+='\\3D-reverse';
assert.equal(windowsLocation().cwd,'F:/test/test-sub/3D-reverse');
windowsAgent=true;
assert.equal(windowsLocation().cwd,'F:/test/test-sub/3D-reverse');
windowsAgent=false;
for(const cwd of ['F:\\test','F:\\elsewhere','G:\\other','f:\\test\\test-sub\\docs']) {
 windowsCwd=cwd;assert.equal(windowsLocation().cwd,'F:/test/test-sub/3D-reverse');
}
console.log('PASS pinned roots across parent/sibling cd, new terminals, Space round trips and machine changes');

// A restored Space starts with its configured home before terminal cwd arrives.
let startupCwd=null, startupFolder='C:\\Users\\pgh';
const startupLocation=vm.runInNewContext(src.slice(src.indexOf('const browseLocations ='),src.indexOf('const key ='))+'\nlocation',{
 props:()=>({}),spaces:()=>[{id:'startup',active:true,machine:null,folder:startupFolder}],
 focused:()=>({tab:'t',pane:'p',cwd:startupCwd}),panes:()=>[{pane:'p',cwd:startupCwd,program:{agent:startupCwd==='F:\\dev'}}],
 isWindows:()=>true,home:()=> 'C:\\Users\\pgh',tabContext:()=>null
});
assert.equal(startupLocation().cwd,'C:/Users/pgh');
startupCwd='c:\\users\\PGH\\';assert.equal(startupLocation().cwd,'c:/users/PGH/');
startupCwd='F:\\dev';assert.equal(startupLocation().cwd,'F:/dev');
startupCwd='C:\\Users\\pgh';assert.equal(startupLocation().cwd,'F:/dev');
startupCwd='F:\\';assert.equal(startupLocation().cwd,'F:/dev');
// Home is not a project boundary, including projects stored inside home.
let nestedCwd=null;
const nestedLocation=vm.runInNewContext(src.slice(src.indexOf('const browseLocations ='),src.indexOf('const key ='))+'\nlocation',{
 props:()=>({}),spaces:()=>[{id:'nested-start',active:true,machine:null,folder:'C:/Users/pgh'}],
 focused:()=>({tab:'t',pane:'p',cwd:nestedCwd}),panes:()=>[{pane:'p',cwd:nestedCwd,program:{agent:nestedCwd==='C:/Users/pgh/dev/test'}}],
 isWindows:()=>true,home:()=> 'C:/Users/pgh',tabContext:()=>null
});
assert.equal(nestedLocation().cwd,'C:/Users/pgh');
nestedCwd='C:/Users/pgh/dev/test';assert.equal(nestedLocation().cwd,nestedCwd);
nestedCwd='C:/Users/pgh/dev';assert.equal(nestedLocation().cwd,'C:/Users/pgh/dev/test');
console.log('PASS provisional startup/home roots, delayed cwd and projects inside home');
active={id:'new-there',active:true,machine:'ssh',folder:''};
for (const cwd of ['/accounts/u','/work','/work/ai-provider','/work','/work/knit']) {
  focus={tab:'shell',pane:'terminal',cwd};
  assert.equal(location().cwd,cwd);
}
focus.program={agent:true};assert.equal(location().cwd,'/work/knit');
focus={tab:'shell',pane:'terminal',cwd:'/accounts/u'};assert.equal(location().cwd,'/work/knit');
// A pinned terminal from another Space must not redirect the selected file tree.
active={id:'local',active:true,machine:null,folder:'/local',tabs:[{id:'local-tab',active:true}]};
focus={space:'local',tab:'local-tab',pane:null,terminal:'remote/t9',cwd:'/remote/private'};
assert.equal(location().cwd,'/local');
assert.equal(location().on,null);
active={id:'remote-space',active:true,machine:'dgx',folder:'/remote-project',tabs:[]};
focus={pane:null,terminal:'t1',cwd:'/local'};
assert.equal(location().cwd,'/remote-project');
assert.equal(location().on,'dgx');
active={id:'dgx/space',active:true,machine:'dgx',folder:'/repo'};
focus={tab:'terminal',pane:'terminal',cwd:'/repo'};
focus={tab:'editor',pane:'editor',cwd:null};
assert.equal(location().cwd,'/repo');
assert.equal(location().cwd,'/repo');
active={id:'other',active:true,machine:null,folder:'/other'};focus={tab:'other',pane:null,cwd:'/other'};
assert.equal(location().cwd,'/other');
active={id:'dgx/space',active:true,machine:'dgx',folder:'/repo'};focus={tab:'editor',pane:'editor'};
assert.equal(location().cwd,'/repo');
console.log('PASS existing nested file tab preserves project root, including Space round trip');

focus={tab:'terminal',pane:'terminal',cwd:'/repo/docs/tmp'};
assert.equal(location().cwd,'/repo');

const remote={id:'work',active:true,machine:'frontend',folder:'/home/user/dev/ai-provider',
 tabs:[{id:'shell',active:true},{id:'project'}]};
const background={pane:'agent',tab:'project',cwd:'/home/user/dev/agents-feedback-hub',program:{agent:true}};
const shell={pane:'shell',tab:'shell',cwd:'/home/user'};
const available=[{...background,tab:'other-space',cwd:'/wrong'},shell];
const resolveRoot=vm.runInNewContext(src.slice(src.indexOf('const browseLocations ='),src.indexOf('const key ='))+'\nlocation',{
 props:()=>({}),spaces:()=>[remote],focused:()=>shell,panes:()=>available,isWindows:()=>false,tabContext:()=>null});
assert.equal(resolveRoot().cwd,remote.folder);
available.push(background);
assert.equal(resolveRoot().cwd,background.cwd);
available.pop();shell.cwd='/tmp';
assert.equal(resolveRoot().cwd,background.cwd);
console.log('PASS background agent defines its own Space root across shell navigation');
