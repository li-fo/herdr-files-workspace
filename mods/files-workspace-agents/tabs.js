// Adapted from Herdr v0.1.16 defaults/mods/tabs (Apache-2.0).
// https://github.com/herdrdev/herdr-app
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import * as base from "gpui-base";
import { KEY, MOD, state, isSplit, returnToTab, visibleTerminals } from "./split.js";
import { choose, request, showNormal } from "./actions.js";
import { spaces, panes, focused, run, openOverlay, theme, window, shared, layout, settings } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function tabLabel(tab, lead) {
  const prog = lead?.program?.name;
  // Older runtimes do not expose whether the user named a tab.
  if (typeof tab.named !== "boolean") return /^tb\d+$/.test(tab.name) ? prog ?? "Terminal" : tab.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = (lead.title ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class Tabs extends View {
  init() {
    this.pressed = null;
    this.scroll = base.ScrollHandle?.new?.() ?? null;
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  wheel(e) {
    const select = delta => { showNormal(); run(delta > 0 ? "tab.prev" : "tab.next"); };
    if (e.delta_lines) { if (e.delta_lines.y) select(e.delta_lines.y); return; }
    const s = this.swipe, now = Date.now();
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now; s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need; s.steps++; s.last = now;
    select(e.delta.y);
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    const panelKey = "panel." + space.id;
    if (space.id !== this.space) {
      const saved = localStorage.getItem(panelKey);
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && saved == null && !(space.id in this.panels))) {
        const stored = saved ?? this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    const value = now ?? "";
    if (localStorage.getItem(panelKey) !== value) localStorage.setItem(panelKey, value);
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const current = { space: space?.id, tab: shown.find(tab => tab.active)?.id };
    const splitActive = isSplit(layout());
    const returning = splitActive && returnToTab(this.context, current, shared(KEY + ".keep-on-space-change") === true);
    const terminal = focused()?.terminal;
    const pinned = visibleTerminals(layout());
    const signature = JSON.stringify(pinned);
    if (pinned.includes(terminal)) this.lastSplitTerminal = terminal;
    if (returning) showNormal();
    else if (splitActive && (!this.wasSplit || this.context?.space !== current.space || this.visibleSignature !== signature)) {
      // Space selection focuses its hidden source pane. Route input back to a
      // visible terminal; never send keys or change the selected Space here.
      const target = pinned.includes(this.lastSplitTerminal) ? this.lastSplitTerminal : pinned[0];
      if (target) run("pane.focus", { terminal: target });
    }
    this.visibleSignature = signature;
    this.wasSplit = splitActive;
    this.context = current;
    const active = shown.findIndex(tab => tab.active);
    const scrollIndex = active;
    const selected = splitActive ? "agent-split" : shown[active]?.id;
    if (selected !== this.selected || scrollIndex !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = scrollIndex;
      if (active >= 0) this.scroll?.scroll_to_item(scrollIndex);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = tabLabel(c, lead);
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll?.scroll_to_item(scrollIndex); cx.notify(); }))
        .border(1).border_color((c.active && !splitActive) ? t.border : t.chrome).bg((c.active && !splitActive) ? t.raised : t.chrome).text_color((c.active && !splitActive) ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else { showNormal(); run("tab.select", { id: c.id }); }
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !splitActive, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    this.syncPanel(space, panel, body, enabled);
    const narrow = this.narrow === true;
    const cycleTab = delta => {
      const index = active < 0 ? (delta > 0 ? 0 : shown.length - 1)
        : (active + delta + shown.length) % shown.length;
      const target = shown[index];
      if (target) { showNormal(); run("tab.select", { id: target.id }); }
    };
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).when(!narrow, el => el.child(label))
          .tooltip(label).accessibility_label(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => {
        const compact = size.width / (settings().zoom || 1) <= 800;
        if (compact !== this.narrow) { this.narrow = compact; cx.notify(); }
      })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(button("restore-sidebar", "☰", () => {
        run("layout.show", { id: "sidebar" });
        if (find(root, "sheet-left-margin")) run("layout.hide", { id: "sheet-left-margin" });
      }).tooltip("Show sidebar")))
      .when(narrow && shown.length > 1, el => el.child(button("previous-tab", "‹", () => cycleTab(-1))
        .tooltip("Previous tab").accessibility_label("Previous tab")))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().when(Boolean(this.scroll), el => el.track_scroll(this.scroll))
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll?.scroll_to_item(scrollIndex); cx.notify(); } })
        .children(shown.map(item)))
      .when(narrow && shown.length > 1, el => el.child(button("next-tab", "›", () => cycleTab(1))
        .tooltip("Next tab").accessibility_label("Next tab")))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(state(shared(KEY)).open, el => el.child(h_flex().id("agent-split-tab").h(29).px(10).gap(7).rounded(7).flex_none().items_center()
          .border(1).border_color(splitActive ? t.border : t.chrome).bg(splitActive ? t.raised : t.chrome)
          .text_size(12.8).text_color(splitActive ? t.foreground : t.muted)
          .on_mouse_down("left", stop).on_click(() => request("show"))
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: MOD, kind: "popup", width: 340, height: 100, props: { role: "view-settings" } }); })
          .child(svg("mods/pane/split-right.svg").size(14).flex_none())
          .tooltip("Agents View").accessibility_label("Agents View")
          .when(!narrow, tab => tab.child("Agents View"))
          .child(div().id("agent-split-close").on_mouse_down("left", stop)
            .on_click((_e, cx) => { cx.stop_propagation(); request("close"); }).child("×"))))
      .when(!state(shared(KEY)).open, el => el.child(h_flex().id("choose-agent-split").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).text_color(t.muted).hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => choose()).child(svg("mods/pane/split-right.svg").size(14).flex_none()).when(!narrow, tab => tab.child("Open Agents View"))
        .tooltip("Open Agents View").accessibility_label("Open Agents View")))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
