import { exec } from "herdr";
import { openFile } from "./file-tabs.js";

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || !source.space) return "pass";
  let file = link.path;
  if (source.machine) {
    // Remote terminals supply raw POSIX paths. Leave URI authorities to other handlers.
    const raw = link.raw.replace(/(?:#L\d+(?:-L?\d+)?|:\d+(?:[:-]\d+)?)$/, "");
    if (!raw || /^(?:[a-z][a-z0-9+.-]*:|~|\\)/i.test(raw)) return "pass";
    if (!raw.startsWith("/") && !source.cwd?.startsWith("/")) return "pass";
    file = raw.startsWith("/") ? raw : source.cwd.replace(/\/$/, "") + "/" + raw;
    const check = await exec("test", ["-f", file], { on: source.machine });
    if (check.code !== 0) return "pass";
  } else {
    if (!file) return "pass";
    file = file.replaceAll("\\", "/");
  }
  const root = file.slice(0, file.lastIndexOf("/") + 1);
  await openFile({ space: source.space, on: source.machine, root, projectRoot: source.cwd || root, file, line: link.line, column: link.column });
  return "handled";
}
