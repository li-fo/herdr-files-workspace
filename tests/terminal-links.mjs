import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const dir = "mods/files-workspace/";
const script = fs.readFileSync(dir + "link.js", "utf8").replace(/^import .*;$/gm, "").replace("export async", "async");
let opened, checked, exists = true;
const handle = vm.runInNewContext(script + "\nhandleLink", {
  openFile: async info => { opened = info; },
  exec: async (...args) => { checked = args; return {code: exists ? 0 : 1}; }
});
const source = { space: "original", cwd: "/work", machine: "remote" };
const click = raw => handle({source, link: {kind: "file", raw, path: null}});
assert.equal(await click("docs/a b.md:9:2"), "handled");
assert.equal(opened.file, "/work/docs/a b.md");
assert.equal(opened.space, "original");
assert.equal(checked[2].on, "remote");
for (const raw of ["docs/a.md#L5-L12", "docs/a.md:5-12"]) {
  assert.equal(await handle({source, link:{kind:"file",raw,path:null,line:5,column:2}}), "handled");
  assert.equal(opened.file, "/work/docs/a.md");
  assert.equal(opened.line, 5); assert.equal(opened.column, 2);
}
exists = false;
assert.equal(await click("docs/missing.md"), "pass");
assert.equal(await click("file://elsewhere/docs/a.md"), "pass");
source.machine = null;
assert.equal(await click("docs/missing.md"), "pass");
assert.equal(await handle({source, link: {kind:"file", path:"F:\\dev\\a.png"}}), "handled");
assert.equal(opened.file, "F:/dev/a.png");
assert.equal(opened.root, "F:/dev/");
assert.equal(opened.projectRoot, source.cwd);
assert.equal(await handle({source, link: {kind:"url"}}), "pass");
console.log("PASS local and remote terminal links, diagnostic suffixes and fallback");
