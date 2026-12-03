import { isMoving } from "./file-move.js";
import DocumentSearch from "./document-search.js";
import MarkdownPreview from "./markdown-preview.js";
import { relativePath } from "./paths.js";
import { div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { theme, settings, nextCommand, shared, run, focused, panes, layout, setShared } from "herdr";
import { TextBuffer } from "./text-buffer.js";
import { TAB_KEY } from "./file-tabs.js";
import { loadText, saveText, remoteTextStamp } from "./remote-text.js";
import { readDraft, persistDraft, restoreDraft } from "./drafts.js";

export function language(file) {
  const name = file.split(/[\\/]/).pop().toLowerCase();
  const named = { dockerfile: "sh", makefile: "make", ".gitignore": "txt", ".env": "sh" };
  const ext = name.includes(".") ? name.split(".").pop() : "txt";
  return /^(markdown|mdown|mkd)$/.test(ext) ? "md" : named[name] || ({ ts: "js", tsx: "js", jsx: "js", mjs: "js", cjs: "js", jsonc: "json", yml: "yaml", toml: "yaml", vue: "html", svelte: "html" }[ext] || ext);
}
export default class Document {
  init(info, cx) {
    this.keys = cx.focus_handle();
    this.info = info;
    this.markdown = /\.(md|markdown|mdown|mkd)$/i.test(info.file);
    this.previewMode = Boolean((info.side || info.preview) && this.markdown); this.closed = false;
    this.headerToken = `${Date.now()}-${Math.random()}`;
    this.error = null;
    this.saving = false;
    this.load(cx);
    // Do not persist the entire document or redraw all mods on every keystroke.
    cx.timer.every(1000, () => this.flushDraft());
    cx.timer.every(info.on ? 6000 : 3000, cx => this.checkDisk(cx));
    if (info.side) return;
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        const tab = (shared(TAB_KEY) || {})[this.info.key]?.tab;
        if (command === "header") this.takeHeader(cx);
        if (command === "save" && focused()?.tab === tab) this.save(cx);
        if ((command === "find" || command === "replace") && focused()?.tab === tab) this.openSearch(command === "replace", cx);
      }
    });
  }
  checkDisk(cx) {
    const buffer = this.buffer;
    const tab = this.info.tab || (shared(TAB_KEY) || {})[this.info.key]?.tab;
    if ((tab && focused()?.tab !== tab) || !buffer || buffer.dirty || this.checking || !this.canEdit()) return;
    this.checking = true;
    const baseline = buffer.baseRaw;
    cx.spawn(async cx => {
      try {
        const stamp = this.info.on ? await remoteTextStamp(this.info) : null;
        if (stamp && stamp === this.diskStamp) return;
        const loaded = await loadText(this.info);
        if (!this.canEdit() || this.buffer !== buffer || buffer.dirty || buffer.baseRaw !== baseline) return;
        if (loaded.text !== baseline) this.load(cx, loaded);
        this.diskStamp = stamp;
      } catch { /* Retry transient read failures on the next check. */ }
      finally { this.checking = false; }
    });
  }
  load(cx, diskUpdate) {
    if (isMoving(this.info)) return;
    if (this.closed || this.loading || this.saving) return;
    this.loading = true;
    this.error = null;
    this.publishHeader();
    cx.spawn(async cx => {
      try {
        let loaded, loadError;
        try { loaded = diskUpdate || await loadText(this.info); }
        catch (error) { if (!readDraft(this.info.key) || this.discardArmed) throw error; loadError = String(error.message || error); }
        if (this.closed) return;
        if (diskUpdate && this.buffer?.dirty) return;
        const restored = this.discardArmed
          ? { buffer: new TextBuffer(loaded.text), version: loaded.version, note: null }
          : restoreDraft(this.info.key, loaded);
        const buffer = restored.buffer;
        const t = theme();
        const editor = EditorState.new({ value: buffer.text, language: language(this.info.file), readonly: buffer.readOnly,
          font_family: settings().font_family, font_size: settings().font_size ?? 13,
          syntax: { heading: t.ansi4, strong: t.ansi5, code: t.ansi2, quote: t.dim, list: t.ansi3, link: t.ansi6, keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        this.editor?.release(); this.editor = editor; this.buffer = buffer; this.version = restored.version;
        if (this.previewMode) this.preparePreview(cx);
        this.note = buffer.readOnly ? "Read-only · Original line endings preserved." : restored.note; this.error = loadError || null;
        editor.on("change", (_event, cx) => {
          this.applyTextChange(editor.value(), cx, false);
        });
        if (this.discardArmed) persistDraft(this.info.key, buffer, this.version);
        this.discardArmed = false;
        this.updateTitle();
      } catch (error) { this.error = String(error.message || error); }
      finally { this.loading = false; if (!this.closed) this.publishHeader(); }
      if (!this.closed) cx.notify();
    });
  }
  baseFontSize() { return this.previewMode ? 14 : settings().font_size ?? 13; }
  fontSize() { return Math.max(1, this.baseFontSize() + (this.fontOffset || 0)); }
  changeFont(action, cx) {
    const base = this.baseFontSize();
    const next = action === "font-reset" ? base : this.fontSize() + (action === "font-up" ? 1 : -1);
    this.fontOffset = Math.max(Math.min(8, base), Math.min(Math.max(72, base), next)) - base;
    this.publishHeader(); cx.notify();
  }
  publishHeader() {
    if (this.closed || this.info.side) return;
    const state = { fontSize: this.fontSize(), markdown: Boolean(this.markdown), preview: Boolean(this.previewMode), token: this.headerToken, ready: Boolean(this.buffer), dirty: Boolean(this.buffer?.dirty), saving: Boolean(this.saving), loading: Boolean(this.loading), discard: Boolean(this.discardArmed) };
    const encoded = JSON.stringify(state);
    if (encoded !== this.headerState) {
      this.headerState = encoded;
      setShared("files-workspace.editor:" + this.info.key, state);
    }
  }
  applyTextChange(text, cx, updateEditor = true) {
    if (this.closed || !this.buffer || !this.editor) return;
    if (this.buffer.readOnly || isMoving(this.info)) { if (this.editor.value() !== this.buffer.text) this.editor.set_value(this.buffer.text); return; }
    if (updateEditor && this.editor.value() !== text) this.editor.set_value(text);
    this.buffer.text = text;
    this.discardArmed = false; this.draftPending = true; this.note = null;
    this.updateTitle(); cx.notify();
  }
  canEdit() { return !this.closed && !this.loading && !this.saving && !isMoving(this.info); }
  takeHeader(cx) {
    const key = "files-workspace.editor-action:" + this.info.key;
    const request = shared(key);
    if (!request || request.token !== this.headerToken || request.id === this.headerRequest) return;
    this.headerRequest = request.id;
    setShared(key, null);
    if (["font-up", "font-down", "font-reset"].includes(request.action)) this.changeFont(request.action, cx);
    else if (request.action === "save") this.save(cx);
    else if (request.action === "reload") this.reload(cx);
    else if (request.action === "preview") this.togglePreview(cx);
    else if (request.action === "find") this.openSearch(false, cx);
  }
  openSearch(replace, cx) {
    if (!this.editor || this.loading) return;
    this.previewMode = false;
    this.search ||= new DocumentSearch(this);
    this.search.open(replace && !this.buffer?.readOnly, cx); this.publishHeader();
  }
  searchKeyUp(e, cx) {
    // Native Editor search actions consume key-down before the mod wrapper.
    // Key-up still bubbles through the focus path, without replacing Editor.
    if (!["ctrl-f", "cmd-f", "ctrl-h", "cmd-alt-f"].includes(e.keystroke)) return;
    cx.stop_propagation();
    this.openSearch(e.keystroke === "ctrl-h" || e.keystroke === "cmd-alt-f", cx);
  }
  togglePreview(cx) {
    if (!this.markdown || !this.buffer || this.loading) return;
    this.previewMode = !this.previewMode;
    if (this.previewMode) this.preparePreview(cx);
    this.publishHeader(); cx.notify();
  }
  preparePreview(cx) {
    this.preview ||= new MarkdownPreview(this.info);
    this.preview.prepare(this.buffer.text, cx);
  }
  renderPreview() { return this.preview?.render(this.fontSize()) || div(); }
  updateTitle() {
    this.publishHeader();
    const tab = (shared(TAB_KEY) || {})[this.info.key]?.tab;
    if (!tab) return;
    const title = this.info.file.split(/[\\/]/).pop() + (this.buffer?.dirty ? " •" : "");
    if (title !== this.title) { this.title = title; run("tab.rename", { id: tab, name: title }); }
  }
  save(cx, convertTo) {
    if (isMoving(this.info)) return;
    if (!this.buffer || this.closed || this.saving || this.loading) return;
    if (convertTo ? !this.buffer.readOnly || this.buffer.dirty : !this.buffer.dirty) return;
    this.saving = true; this.error = null; this.publishHeader(); cx.notify();
    cx.spawn(async cx => {
      try {
        const snapshot = this.buffer.snapshot(convertTo);
        this.version = await saveText(this.info, snapshot, this.version);
        if (convertTo) {
          this.saving = false;
          if (!this.closed) this.load(cx, {text:snapshot.raw, version:this.version});
          return;
        }
        this.buffer.saved(snapshot); this.discardArmed = false;
        this.note = null; this.draftPending = true; this.flushDraft();
      } catch (error) { this.error = String(error.message || error); }
      finally { this.saving = false; if (!this.closed) { this.updateTitle(); cx.notify(); } }
    });
  }
  reload(cx) {
    if (this.buffer?.dirty && !this.discardArmed) { this.discardArmed = true; this.publishHeader(); cx.notify(); return; }
    this.load(cx);
  }
  flushDraft() {
    if (!this.buffer || !this.draftPending) return;
    persistDraft(this.info.key, this.buffer, this.version); this.draftPending = false;
  }
  close() { this.closed = true; this.flushDraft(); this.search?.close(); this.editor?.release();
    this.preview?.close();
    const key = "files-workspace.editor:" + this.info.key;
    if (shared(key)?.token === this.headerToken) setShared(key, null);
  }
  followLink() {
    const jumpKey = TAB_KEY + ".jump." + this.info.key;
    const jump = shared(jumpKey);
    if (jump && this.editor && !this.loading) {
      setShared(jumpKey, null);
      this.previewMode = false;
      const lines = this.editor.value().split("\n");
      const row = Math.min(jump.line, lines.length) - 1;
      let index = 0;
      for (let i = 0; i < row; i++) index += lines[i].length + 1;
      index += Array.from(lines[row]).slice(0, Math.max(0, (jump.column || 1) - 1)).join("").length;
      this.editor.set_selected_range?.({start:index, end:index});
      this.editor.focus?.();
      this.publishHeader();
    }
  }
  render(cx) {
    if (isMoving(this.info)) return div().p(12).child("File operation in progress…");
    const t = theme();
    if (!this.info.side) this.followLink();
    const font = settings();
    this.publishHeader();
    const tab = (shared(TAB_KEY) || {})[this.info.key]?.tab;
    const path = relativePath(this.info.file, this.info.projectRoot || this.info.root, !this.info.on);
    const pathInHeader = !this.info.side && panes().filter(p => p.tab === tab && p.mod === "files-workspace").length <= 1 && JSON.stringify(layout()).includes("files-workspace-header");
    const button = (id, label, action) => div().id(id).px(9).py(4).rounded(5).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)).child(label);
    return v_flex().track_focus(this.keys).size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .on_key_up((e, cx) => this.searchKeyUp(e, cx))
      .on_key_down((e, cx) => {
        if (["ctrl-f", "cmd-f", "ctrl-h", "cmd-alt-f"].includes(e.keystroke)) { cx.stop_propagation(); this.openSearch(e.keystroke === "ctrl-h" || e.keystroke === "cmd-alt-f", cx); }
        else if (e.key === "escape" && this.search?.visible) { this.search.visible = false; cx.stop_propagation(); cx.notify(); }
        else if (e.keystroke === "ctrl-s" || e.keystroke === "cmd-s") { cx.stop_propagation(); this.save(cx); }
      })
      .when(!pathInHeader, el => el.child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).id("file-copy-path").cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(path); }).child(path))
        .child(div().text_color(t.dim).child(this.saving ? "Saving…" : this.buffer?.dirty ? "Modified" : ""))
        .when(Boolean(this.buffer), el => el
          .child(button("font-down", "−", cx => this.changeFont("font-down", cx)))
          .child(button("font-reset", String(this.fontSize()), cx => this.changeFont("font-reset", cx)))
          .child(button("font-up", "+", cx => this.changeFont("font-up", cx))))
        .when(Boolean(this.buffer), el => el.child(button("file-save", "Save", cx => this.save(cx))))
        .when(Boolean(this.buffer), el => el.child(button("file-find", "Find", cx => this.openSearch(false, cx))))
        .when(this.markdown && Boolean(this.buffer), el => el.child(button("file-preview", this.previewMode ? "Source" : "Preview", cx => this.togglePreview(cx))))
        .child(button("file-reload", this.discardArmed ? "Discard & reload" : "Reload", cx => this.reload(cx)))))
      .when(Boolean(this.error) && Boolean(this.editor), el => el.child(div().px(12).py(8).text_size(12).text_color(t.ansi1).child(this.error)))
      .when(Boolean(this.note), el => el.child(h_flex().items_center().gap(4).px(12).py(6).text_size(12).text_color(t.muted)
        .child(div().child(this.note))
        .when(this.buffer?.readOnly && !this.saving && !this.loading, row => row
          .child(button("convert-lf", "Convert to LF", cx => this.save(cx, "\n")))
          .child(button("convert-crlf", "Convert to CRLF", cx => this.save(cx, "\r\n"))))))
      .when(Boolean(this.search?.visible) && !this.previewMode, el => el.child(this.search.render(cx)))
      .child(this.previewMode && this.buffer ? this.renderPreview() : this.editor ? Editor.new(this.editor).font_family(font.font_family).text_size(this.fontSize()).flex_1().min_h(0) : div().p(16).text_color(t.muted).child(this.error || "Loading file…"));
  }
}
