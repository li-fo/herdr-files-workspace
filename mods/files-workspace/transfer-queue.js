import { readTextFile, appHome, home, notify } from "herdr";
import { exec, isWindows } from "./windows.js";
import { downloadDirectory, chooseDownloadDirectory } from "./download-settings.js";
import { sshTarget, startDownload, startUpload } from "./file-operations.js";

import { moveFiles } from "./file-move.js";

export default class TransferQueue {
  constructor(strings, refresh, askConflict) { this.askConflict = askConflict; this.strings = strings; this.refresh = refresh; this.jobs = []; }
  async download(path, name, dir, on, choose = false) {
    // Cancel before resolving a remote or starting a worker. Herdr persists the selection.
    const selected = choose ? await chooseDownloadDirectory(this.strings().chooseDownload) : downloadDirectory();
    if (choose && !selected) return;
    // An empty Windows destination selects the actual Windows Downloads known folder.
    const destination = selected ?? (isWindows() ? "" : `${home()}/Downloads`);
    const src = on ? `${await sshTarget(on)}:${path}` : path;
    const status = `${appHome()}/data/files-workspace/${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const r = await startDownload([src, destination, name, status, on ? "scp" : "cp", dir ? "1" : "0"]);
    if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim());
    this.jobs.push({ kind: "download", status, name, destination });
  }

  async upload(files, dir, on) {
    if (isWindows()) files = files.map(p => p.replaceAll("\\", "/"));
    files = files.map(path => path.replace(/\/+$/, ""));
    const names = files.map(path => path.split("/").pop().toLowerCase());
    const batch = {policy:null, cancelled:false};
    // Separate staging areas keep equally named inputs from replacing one another in transit.
    if (new Set(names).size !== names.length) {
      for (const file of files) await this.stage([file], dir, on, batch);
    } else if (files.length) await this.stage(files, dir, on, batch);
  }

  async stage(files, dir, on, batch) {
    const mk = await exec("mktemp", ["-d", `${dir}/.herdr-upload.XXXXXX`], { on });
    if (mk.code !== 0) throw new Error((mk.stderr || `exit ${mk.code}`).trim());
    const tmp = mk.stdout.trim();
    const dest = on ? `${await sshTarget(on)}:${tmp}/` : `${tmp}/`;
    const status = `${appHome()}/data/files-workspace/${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const r = await startUpload([status, on ? "scp" : "cp", dest, ...files]);
    if (r.code !== 0) {
      await exec("rm", ["-rf", "--", tmp], { on }).catch(() => {});
      throw new Error((r.stderr || `exit ${r.code}`).trim());
    }
    const name = files.length === 1 ? files[0].split("/").pop() : this.strings().items(files.length);
    this.jobs.push({ kind: "upload", status, name, tmp, dir, on, files, batch });
  }

  // Finished transfers write their exit code to the status file.
  poll(cx) {
    if (!this.jobs?.length || this.polling) return;
    this.polling = true;
    cx.spawn(async cx => {
      try {
      let changed = false;
      for (const job of [...this.jobs]) {
        const code = await readTextFile(job.status).catch(() => null);
        if (code === null) continue;
        this.jobs = this.jobs.filter(j => j !== job);
        changed = true;
        const ok = code.trim() === "0";
        const log = (await readTextFile(`${job.status}.log`).catch(() => null))?.trim();
        const fail = log?.split("\n").pop() || this.strings().code(code.trim());
        if (job.kind === "download") {
          const dest = (await readTextFile(`${job.status}.dest`).catch(() => null)) || `${job.destination || `${home()}/Downloads`}/${job.name}`;
          if (ok) notify({ title: this.strings().downloaded(dest.split(/[\\/]/).pop()), body: dest.replace(home(), "~"), level: "success", timeout: 6000 });
          else notify({ title: this.strings().downloadFailed(job.name), body: fail, level: "error" });
        } else {
          let placed = false;
          try {
            if (!ok) throw new Error(fail);
            const names = [];
            for (const file of job.files) {
              if (job.batch.cancelled) break;
              const name = file.split("/").pop();
              const item = {src:job.tmp + "/" + name, dest:job.dir + "/" + name, policy:job.batch.policy};
              for (;;) {
                const result = await moveFiles([item], job.on);
                if (result.error) throw new Error(result.error);
                if (result.completed.length) names.push(result.completed[0].dest.split(/[\\/]/).pop());
                if (!result.conflict) break;
                const answer = await this.askConflict({...result.conflict,src:file,token:job.status});
                if (answer.choice === "cancel") { job.batch.cancelled = true; break; }
                item.policy = answer.choice;
                if (answer.all) job.batch.policy = answer.choice;
              }
            }
            placed = true;
            if (names.length) notify({ title: this.strings().uploaded(names.length === 1 ? names[0] : this.strings().items(names.length)),
              body: job.on ? `${job.on}:${job.dir}` : job.dir.replace(home(), "~"), level: "success", timeout: 6000 });
          } catch (e) {
            notify({ title: this.strings().uploadFailed(job.name), body: String(e.message ?? e) + (ok ? `\nStaged files kept at ${job.tmp}` : ""), level: "error" });
          }
          if (placed || !ok) await exec("rm", ["-rf", "--", job.tmp], { on: job.on }).catch(() => {});
          this.refresh(cx);
        }
        await exec("rm", ["-f", job.status, `${job.status}.log`, `${job.status}.dest`]).catch(() => {});
      }
      if (changed) cx.notify();
      } finally { this.polling = false; }
    });
  }

}
