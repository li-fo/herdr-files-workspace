import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, realpath, stat } from "node:fs/promises";
import { relative, isAbsolute, sep } from "node:path";

const run = promisify(execFile);
const limit = 8 * 1024 * 1024;
const remoteRead = `
import os,sys,stat
root,path=map(os.path.realpath,sys.argv[1:3])
if os.path.commonpath([root,path]) != root or not stat.S_ISREG(os.stat(path).st_mode):
    sys.exit("Image outside workspace or not a regular file")
data=open(path,"rb").read(int(sys.argv[3])+1)
if len(data)>int(sys.argv[3]): sys.exit("Image too large")
sys.stdout.buffer.write(data)
`;

async function load(path, root, on) {
  if (on) {
    const result = await run("hc", ["exec", "--on", on, "--", "python3", "-c", remoteRead, root, path, String(limit)],
      {encoding:"buffer", maxBuffer:limit, timeout:15000, windowsHide:true});
    return result.stdout;
  }
  const file = await realpath(path);
  const rel = relative(await realpath(root), file);
  if (isAbsolute(rel) || rel.startsWith(".." + sep)) throw new Error("Outside workspace");
  const info = await stat(file);
  if (!info.isFile() || info.size > limit) throw new Error("Invalid image or larger than 8 MiB");
  return readFile(file);
}

function dimensions(data, ext) {
  const header = data.toString("ascii", 0, 16);
  if (ext === "svg") {
    const tag = data.toString("utf8").match(/<svg\b[^>]*>/i)?.[0] || "";
    const attr = key => tag.match(new RegExp('\\s' + key + '\\s*=\\s*["\x27]([^"\x27]+)', 'i'))?.[1];
    const box = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
    const length = key => /^\d+(?:\.\d+)?(?:px)?$/.test(attr(key)) ? parseFloat(attr(key)) : null;
    return [length("width") || box?.[2], length("height") || box?.[3]];
  }
  if (ext === "png" && data.readUInt32BE(0) === 0x89504e47 && header.slice(12) === "IHDR")
    return [data.readUInt32BE(16), data.readUInt32BE(20)];
  if (ext === "gif" && header.startsWith("GIF8")) return [data.readUInt16LE(6), data.readUInt16LE(8)];
  if (ext === "webp" && header.startsWith("RIFF") && header.slice(8,12) === "WEBP") {
    if (header.endsWith("VP8X")) return [1 + data.readUIntLE(24,3), 1 + data.readUIntLE(27,3)];
    if (header.endsWith("VP8L")) return [1 + (data.readUInt16LE(21) & 16383), 1 + ((data.readUInt32LE(21) >>> 14) & 16383)];
    if (header.endsWith("VP8 ")) return [data.readUInt16LE(26) & 16383, data.readUInt16LE(28) & 16383];
  }
  if (/^jpe?g$/.test(ext) && data.readUInt16BE(0) === 0xffd8) {
    let pos = 2;
    while (data[pos] === 255) {
      while (data[pos] === 255) pos++;
      const marker = data[pos++];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker))
        return [data.readUInt16BE(pos+5), data.readUInt16BE(pos+3)];
      const size = data.readUInt16BE(pos);
      if (size < 2 || marker === 0xda) break;
      pos += size;
    }
  }
  throw new Error("Unsupported image");
}

export async function readPicture(path, root, on) {
  const data = await load(path, root, on);
  const ext = path.split(".").pop().toLowerCase();
  const [width,height] = dimensions(data, ext);
  if (!(width > 0 && height > 0 && width * height <= 40000000)) throw new Error("Invalid or oversized image");
  return {data, ext, width, height};
}
