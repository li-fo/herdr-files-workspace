import * as formats from "../mods/files-workspace/file-format.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { TextBuffer } from "../mods/files-workspace/text-buffer.js";

const source = fs.readFileSync("mods/files-workspace/main.js", "utf8")
  .replace(/^import .*;$/gm, "").replace("export default class Files", "class Files");
const splits = [], errors = [];
let text = "plain text", task;
const Files = vm.runInNewContext(source + "\nFiles", {
  ...formats,
  View: class {}, TextBuffer, focused: () => ({pane:"p1", tab:"t1"}),
  loadText: async () => ({text}), run: (_, args) => splits.push(args),
  notify: message => errors.push(message)
});
const panel = new Files();
panel.root = "/repo";
async function open(name) {
  panel.openRight({path:"/repo/" + name, on:"frontend", previewPane:"p1", id:name},
    {spawn(fn) { task = fn(); }});
  await task;
}
for (const name of ["note.md", "Dockerfile", "app.py"]) {
  await open(name);
  assert.equal(splits.at(-1).props.sidePreview.file, "/repo/" + name);
}
await open("photo.PNG");
assert.equal(splits.at(-1).props.viewer.on, "frontend");
await open("archive.zip");
text = "binary\0content";
await open("unknown");
assert.equal(splits.length, 4);
assert.equal(errors.length, 2);
console.log("PASS side pane routing for Markdown, text, extensionless files, images and unsupported formats");
