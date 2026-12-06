import { shared, panes, notify, openOverlay } from "herdr";
import { planMove, moveFiles, beginMove, endMove, matchesPath } from "./file-move.js";
import { TAB_KEY, OPENING_KEY, closeDeletedFiles } from "./file-tabs.js";
import { isWindows } from "./windows.js";

export function startMoveJob(panel, req, destination, cx) {
  if (panel.moveJob || panel.batchBusy || req.rootPath !== panel.root || (req.on || null) !== (panel.on || null)) return;
  const operation = req.operation === "copy" ? "copy" : "move";
  let items, token;
  try {
    items = planMove(req.rootPath, req.items, destination, !req.on && isWindows());
    if (!items.length) return;
    const protectedItems = [...items, ...items.map(item => ({src:item.dest,dir:true}))];
    const affected = entry => (entry.on || null) === (req.on || null)
      && protectedItems.some(item => matchesPath(entry.file, item, !req.on && isWindows()));
    if (Object.values(shared(OPENING_KEY) || {}).some(affected)) throw new Error("Wait for the file tab to finish opening.");
    for (const entry of Object.values(shared(TAB_KEY) || {}).filter(affected)) {
      const live = panes().filter(p => p.tab === entry.tab);
      if (!live.length) continue;
      const state = shared("files-workspace.editor:" + entry.key);
      if (state?.dirty || state?.saving || state?.loading) throw new Error("Save changes and wait for loading to finish before copying or moving: " + entry.file);
      if (live.length > 1 || live[0].terminal) throw new Error("Close the affected split file tab before copying or moving: " + entry.file);
    }
    token = beginMove(protectedItems, req.on);
  } catch (error) { notify({title:operation === "copy" ? "Cannot copy files" : "Cannot move files",body:String(error.message || error),level:"error"}); return; }
  panel.moveJob = {token,req,operation,pending:items,completed:[],skipped:0,policy:null};
  runMoveJob(panel, cx);
}

export function runMoveJob(panel, cx) {
  const job = panel.moveJob;
  if (!job || panel.batchBusy) return;
  panel.batchBusy = true;
  cx.spawn(async cx => {
    try {
      const result = await moveFiles(job.operation === "copy" ? job.pending.slice(0,1) : job.pending, job.req.on, job.operation);
      job.completed.push(...result.completed);
      job.skipped += result.skipped?.length || 0;
      job.pending = job.pending.slice(result.completed.length + (result.skipped?.length || 0));
      if (result.error) { finishMoveJob(panel, result.error, cx); return; }
      if (result.conflict) {
        job.conflict = result.conflict;
        openOverlay({mod:"files-workspace",kind:"dialog",width:560,height:330,
          props:{moveConflict:{...result.conflict,operation:job.operation,token:job.token,from:panel.me}}});
      } else if (!job.pending.length) finishMoveJob(panel, null, cx);
      else if (!result.completed.length && !result.skipped?.length) finishMoveJob(panel, "No operation result was returned.",cx);
      else cx.notify();
    } catch (error) { finishMoveJob(panel, String(error.message || error), cx); }
    finally {
      panel.batchBusy = false; cx.notify();
      if (panel.moveJob === job && !job.conflict && job.pending.length) runMoveJob(panel, cx);
    }
  });
}

export function resolveMoveConflict(panel, req, cx) {
  const job = panel.moveJob;
  if (!job || req.token !== job.token || !job.conflict || panel.batchBusy) return;
  if (req.choice === "cancel") { finishMoveJob(panel, null, cx, true); return; }
  if (!["overwrite","rename","skip"].includes(req.choice)) return;
  if (req.all) job.policy = req.choice;
  job.pending = job.pending.map((item,index) => ({...item,policy:index === 0 ? req.choice : job.policy || undefined}));
  job.conflict = null;
  runMoveJob(panel, cx);
}

export function finishMoveJob(panel, error, cx, cancelled = false) {
  const job = panel.moveJob;
  if (!job) return;
  try {
    if (job.completed.length) {
      const closed = job.completed.flatMap(item => [...(job.operation === "copy" ? [] : [{file:item.src,directory:item.dir}]),
        ...(item.replaced ? [{file:item.dest,directory:true}] : [])]);
      closeDeletedFiles(closed, job.req.on);
      panel.treeStates?.clear();
      if (!panel.closed && panel.root === job.req.rootPath && (panel.on || null) === (job.req.on || null)) {
        panel.clearSelection();
        for (const item of job.completed) panel.reveal(item.dest.replaceAll("\\","/"), item.dir);
        panel.refresh(cx);
      }
    }
    const action = job.operation === "copy" ? "Copy" : "Move", completed = job.operation === "copy" ? "copied" : "moved";
    notify({title:error ? `${action} incomplete` : cancelled ? `${action} cancelled` : `Files ${completed}`,
      body:`${job.completed.length} ${completed}, ${job.skipped} skipped.` + (error ? " " + error : ""),
      level:error ? "error" : "info"});
  } finally { endMove(job.token); panel.moveJob = null; }
}

