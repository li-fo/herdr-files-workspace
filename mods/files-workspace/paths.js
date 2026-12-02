export function relativePath(path, root, insensitive = false) {
  const parts = value => value.replaceAll("\\", "/").replace(/\/$/, "").split("/");
  if (!root) return path.replaceAll("\\", "/");
  const target = parts(path), base = parts(root);
  const equal = (a, b) => insensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (/^[a-z]:$/i.test(target[0]) && !equal(target[0], base[0])) return path.replaceAll("\\", "/");
  let common = 0;
  while (common < target.length && common < base.length && equal(target[common], base[common])) common++;
  return [...base.slice(common).map(() => ".."), ...target.slice(common)].join("/") || ".";
}

// Resolve against the document on its own machine, including Windows drive and share roots.
export function markdownFilePath(document, href) {
  const path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  if (!path || path.includes("\0")) return null;
  const source = document.replaceAll("\\", "/");
  const value = path.replaceAll("\\", "/");
  const volume = /^(?:[A-Za-z]:|\/\/[^/]+\/[^/]+)/.exec(source)?.[0] || "";
  const full = /^[A-Za-z]:\//.test(value) ? value : value.startsWith("/") ? volume + value
    : source.slice(0,source.lastIndexOf("/") + 1) + value;
  const root = /^(?:[A-Za-z]:|\/\/[^/]+\/[^/]+)?\//.exec(full)?.[0];
  if (!root) return null;
  const parts = [];
  for (const part of full.slice(root.length).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return root + parts.join("/");
}
