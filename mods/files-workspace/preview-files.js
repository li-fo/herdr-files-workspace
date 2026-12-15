import { exec, appHome, writeTextFile } from "herdr";
import { unlink, rmdir } from "fs/promises";

import { markdownFilePath } from "./paths.js";

export async function renderPreviewFiles(items, colors, info) {
  const diagrams = items.map(item => {
    if (typeof item === "string") return item;
    try {
      if (!/^(?:[a-z][\w+.-]*:|[\\/]{2})/i.test(item.src)) {
        const path = markdownFilePath(info.file, item.src);
        if (path && /\.(png|svg|jpe?g|webp|gif)$/i.test(path)) return { path };
      }
    } catch { /* Invalid URL encoding is reported on the affected image. */ }
    return { error: "Unsupported image path" };
  });
  const dir = `${appHome()}/data/files-workspace/markdown/${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const request = dir + "/request.json";
  const files = [request, ...diagrams.map((item, i) => `${dir}/diagram-${i}.${item.path?.split(".").pop().toLowerCase() || "svg"}`)];
  const dispose = async () => {
    await Promise.all(files.map(file => unlink(file).catch(() => {})));
    await rmdir(dir).catch(() => {});
  };
  try {
    await writeTextFile(request, JSON.stringify({ diagrams, colors, on:info.on, root:info.root || markdownFilePath(info.file, ".") }), null);
    const result = await exec("node", [appHome() + "/mods/files-workspace/render-diagrams.mjs", request], {timeout:90000});
    if (result.code !== 0) throw new Error(result.stderr || "Diagram rendering failed. Node.js is required.");
    return { items: JSON.parse(result.stdout), dispose };
  } catch (error) { await dispose(); throw error; }
}
