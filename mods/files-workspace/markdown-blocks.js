// Extract standalone images only. Inline syntax belongs to the surrounding rich text.
function imageLine(line) {
  const md = /^ {0,3}!\[([^\]]*)\]\(\s*(?:<([^>]+)>|(.+?))(?:\s+["'][^"']*["'])?\s*\)\s*$/.exec(line);
  if (md && !md[3]?.includes("](")) return { src: md[2] || md[3], alt: md[1] };
  if (!/^ {0,3}<img\s+[^>]+>\s*$/i.test(line)) return;
  const attrs = {};
  for (const attr of line.matchAll(/\s(src|alt|width)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4];
  }
  if (attrs.src) return { src: attrs.src, alt: attrs.alt, width: parseFloat(attrs.width), percent: attrs.width?.endsWith("%") };
}

export function markdownBlocks(text) {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const blocks = []; let plain = [], fence = null, body = [];
  let offset = 0, plainStart = 0;
  const flush = () => { if (plain.length) blocks.push({ kind: "markdown", start: plainStart, text: plain.join("\n") }); plain = []; };
  for (const line of lines) {
    const lineEnd = offset + line.length + 1;
    if (!fence) {
      const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
      if (match) { fence = { char: match[2][0], count: match[2].length, mermaid: match[3].trim().toLowerCase() === "mermaid", start: line }; body = []; }
      else {
        const picture = imageLine(line);
        if (picture) {
          flush();
          blocks.push({ kind: "image", start: offset, ...picture });
          plainStart = lineEnd;
        } else plain.push(line);
      }
    } else if (new RegExp("^ {0,3}" + fence.char + "{" + fence.count + ",}\\s*$").test(line)) {
      if (fence.mermaid) { flush(); blocks.push({ kind: "mermaid", text: body.join("\n") }); plainStart = lineEnd; }
      else plain.push(fence.start, ...body, line);
      fence = null;
    } else body.push(line);
    offset = lineEnd;
  }
  if (fence) plain.push(fence.start, ...body);
  flush(); return blocks;
}
