import { relativePath } from "./paths.js";
// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, shared, setShared } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class Pane extends View {
  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane/${icon}.svg`).size(14));
  }

  editorButton(t, file, state, action, label) {
    return div().id(`editor-${action}`).flex_none().px(7).py(3).rounded(4)
      .text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (state.loading || state.saving) return;
        setShared("files-workspace.editor-action:" + file.key, { token: state.token, action, id: `${Date.now()}-${Math.random()}` });
        run("files-workspace.header");
      }).child(label);
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const file = p.mod === "files-workspace" && panes().filter(other => other.tab === p.tab && other.mod === p.mod).length === 1 ? Object.values(shared("files-workspace.file-tabs") || {}).find(item => item.tab === p.tab) : null;
    const path = file ? relativePath(file.file, file.projectRoot || file.root, !file.on) : folder(p.cwd);
    const editor = file ? shared("files-workspace.editor:" + file.key) : null;
    const name = ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .when(!file, el => el.child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name)))
      .child(div().flex_1().truncate().text_color(t.dim).when(Boolean(file), el => el.id("copy-relative-path-" + pane).cursor_pointer().on_click((_e, cx) => {
        cx.stop_propagation(); cx.write_to_clipboard(path);
      })).child(path))
      .when(Boolean(editor), el => el
        .child(div().flex_none().text_color(t.dim).child(editor.saving ? "Saving…" : editor.dirty ? "Modified" : ""))
        .when(editor.ready, el => el
          .child(this.editorButton(t, file, editor, "font-down", "−"))
          .child(this.editorButton(t, file, editor, "font-reset", String(editor.fontSize)))
          .child(this.editorButton(t, file, editor, "font-up", "+")))
        .when(editor.ready && editor.markdown, el => el.child(this.editorButton(t, file, editor, "preview", editor.preview ? "Source" : "Preview")))
        .when(editor.ready, el => el.child(this.editorButton(t, file, editor, "find", "Find")))
        .when(editor.ready, el => el.child(this.editorButton(t, file, editor, "save", "Save")))
        .child(this.editorButton(t, file, editor, "reload", editor.discard ? "Discard & reload" : "Reload")))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(Boolean(editor), el => el.child(div().w(1).h(16).flex_none().mx(3).bg(t.border)))
      .child(h_flex().flex_none().gap(4).items_center()
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
