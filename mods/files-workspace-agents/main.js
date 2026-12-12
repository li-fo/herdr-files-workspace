import { div, svg } from "gpui-kit";
import * as host from "herdr";
import { h_flex, v_flex, InputState } from "gpui-base";
import { agents, spaces, props, theme, shared, setShared, run, closeOverlay, nextCommand, terminals, panes, openOverlay } from "herdr";
import { SelectionHandoff, drainHandoffs } from "./selection-handoff.js";
import { savedViews, recoverFavoriteLayouts } from "./saved-views.js";
import Tabs from "./tabs.js";
import { favorites, favoriteMark, reconnectFavorites } from "./favorites.js";
import { KEY, MOD, state, leaves, newTree } from "./split.js";
import { choose, showSplit, showNormal, closeSplit, request, applyRequest, resetRequests } from "./actions.js";

export default class AgentWorkspace extends Tabs {
  init(_props, cx) {
    this.checkOnly = typeof host !== "undefined" && host.checking?.() === true;
    if (this.checkOnly) return;
    const p = props() || {};
    if (p.tab === "pane" && p.target?.terminal || p.role === "selection-handoff") {
      this.handoff = new SelectionHandoff(this, p, cx);
      return;
    }
    if (!props()?.role || props().role === "tabs") {
      super.init();
      const lastView = localStorage.getItem(KEY + ".last-view");
      if (lastView) setShared(KEY + ".last-view", lastView);
      setShared(KEY + ".keep-on-space-change", localStorage.getItem("keep-on-space-change") === "true");
      resetRequests();
      cx.spawn(async cx => {
        try { await recoverFavoriteLayouts(); }
        catch (error) { host.notify({title:"Could not load favorite layouts", body:String(error), level:"error"}); }
        for (;;) {
          const command = await nextCommand();
          if (command === "reconnect-favorite" && !this.reconnecting) {
            this.reconnecting = true;
            cx.spawn(async () => {
              try { await reconnectFavorites(); }
              finally { this.reconnecting = false; }
            });
          }
          if (command === "send-handoff" && !this.delivering) {
            this.delivering = true;
            cx.spawn(async () => {
              try { await drainHandoffs(); }
              finally { this.delivering = false; }
            });
          }
          if (command === "favorite-layouts") choose("favorites");
          if (command === "choose") choose();
          if (command === "show") await showSplit();
          if (command === "normal") showNormal();
          if (command === "close") await closeSplit();
          if (command === "apply") await applyRequest();
          if (command === "toggle-follow") {
            const keep = shared(KEY + ".keep-on-space-change") !== true;
            localStorage.setItem("keep-on-space-change", String(keep));
            setShared(KEY + ".keep-on-space-change", keep);
          }
          cx.notify();
        }
      });
    }
    if (p.role === "picker" && ["create", "favorites"].includes(p.mode || "create")) {
      this.favoriteName = InputState.new({placeholder:"Enter a favorite name"});
      this.favoriteName.on("change", (_event, c) => c.notify());
    }
    this.picks = [];
    this.axis = "row";
  }
  close() { this.favoriteName?.release(); this.handoff?.input?.release(); this.scroll?.release(); }
  button(id, text, action, enabled = true, accentOnHover = false) {
    const t = theme();
    return div().id(id).px(8).py(5).rounded(5).flex_none()
      .text_color(enabled ? t.foreground : t.dim)
      .when(enabled, el => el.cursor_pointer().hover(s => accentOnHover
        ? s.bg(t.accent).text_color(t.background) : s.bg(t.hover)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); if (enabled) action(cx); }).child(text);
  }
  render(cx) {
    if (this.checkOnly) return div();
    if (this.handoff) return this.handoff.render(cx);
    const p = props() || {}, role = p.role;
    if (role === "favorites" || role === "favorite-picker" || role === "favorite-reconnect") return favorites(this, p);
    if (role === "view-settings") {
      const keep = shared(KEY + ".keep-on-space-change") === true;
      return v_flex().size_full().p(7).bg(theme().popover).text_size(13)
        .child(this.button("manage-layouts", "Favorite layouts…", () => { closeOverlay(p.overlay); choose("favorites"); }))
        .child(this.button("keep-on-space-change", `${keep ? "[✓]" : "[ ]"} Keep Agents View when switching Spaces`, () => {
          run(MOD + ".toggle-follow"); closeOverlay(p.overlay);
        }));
    }
    if (!["picker", "header", "menu"].includes(role)) return super.render(cx);
    const t = theme(), list = agents(), ss = spaces(), current = state(shared(KEY)), items = leaves(current.tree);
    // Original two-agent header props did not include a view ID.
    const target = p.view || p.target || items.find(n => n.agent.address === p.address)?.id;
    const zoomed = current.zoom === target;
    const controls = [
      ["go-to-space","Go to Space","files-workspace-agents/go-to-space",() => request("origin",{target})],
      ["add-right","Add to the right…","pane/split-right",() => choose("add-right",target)],
      ["add-below","Add below…","pane/split-down",() => choose("add-below",target)],
      ["replace-agent","Change view…","files-workspace-agents/change-view",() => choose("replace",target)],
      ["swap-agent","Swap positions…","files-workspace-agents/swap-positions",() => choose("swap",target),items.length > 1],
      ["zoom-agent",zoomed ? "Restore layout" : "Zoom this view",zoomed ? "pane/unzoom" : "pane/zoom",() => request("zoom",{target})],
      ["remove-agent","Remove this view","pane/close",() => request("remove",{target})],
      ["back-to-tabs","Back to workspace","workspace-chrome/chevron-left",showNormal]
    ];
    if (role === "header") {
      const agent = list.find(a => a.address === p.address);
      const live = terminals().some(a => a.address === p.address);
      return h_flex().size_full().min_w(0).px(4).gap(2).items_center()
        .on_size_change((size,cx) => {
          const compact = size.width / (host.settings().zoom || 1) < 320;
          if (compact !== this.compact) { this.compact = compact; cx.notify(); }
        }).border_b(1).border_color(t.border).text_size(12)
        .child(div().id("agent-origin").flex_1().min_w(0).truncate().cursor_pointer().text_color(t.foreground)
          .hover(s => s.text_color(t.accent)).on_click(() => request("origin", { target }))
          .child(`${agent?.space_name || p.name} · ${p.machine || "This computer"}`))
        .child(div().flex_none().text_size(10).text_color(t[agent?.status] || t.muted).child(agent?.status || (live ? "Terminal" : "Unavailable")))
        .children(controls.filter(([id]) => !this.compact || ["replace-agent","zoom-agent"].includes(id)).map(([id,label,icon,action,enabled]) => {
          const button = this.button(id, svg("mods/" + icon + ".svg").size(13), action, enabled);
          return button.tooltip(label).accessibility_label(label);
        }))
        .when(Boolean(this.compact), el => el.child(this.button("agent-menu", "…", () => openOverlay({mod:MOD,kind:"popup",width:245,height:310,props:{role:"menu",target}}))));
    }
    if (role === "menu") {
      return v_flex().size_full().p(7).gap(2).bg(t.popover).text_size(13)
        .children(controls.map(([id,label,,action,enabled]) => this.button(id,label,() => { closeOverlay(p.overlay); action(); },enabled)));
    }
    const mode = p.mode || "create", multiple = mode === "create";
    if (mode === "favorites" || this.showFavorites) return savedViews(this, p);
    const existing = new Set(items.filter(n => n.id !== (mode === "replace" ? target : null)).map(n => n.agent.address));
    const panelList = panes();
    const shellMode = mode !== "swap" && this.shellMode;
    const sources = shellMode ? panelList.flatMap(pane => {
      if (!pane.terminal || list.some(a => a.address === pane.terminal)) return [];
      const space = ss.find(s => s.tabs?.some(t => t.id === pane.tab));
      if (!space) return [];
      const tab = space.tabs.find(t => t.id === pane.tab);
      return [{address:pane.terminal, space:space.id, space_name:space.name, title:pane.name || tab.name || pane.title, status:"Terminal"}];
    }) : list;
    const choices = mode === "swap"
      ? items.filter(n => n.id !== target).map(n => ({ key: n.id, name: n.agent.name, detail: n.agent.address, status: "" }))
      : sources.map(a => {
        const cwd = panelList.find(p => p.terminal === a.address)?.cwd;
        return { key:a.address, program:a.program, name:`${a.space_name} · ${a.title || a.program?.name || a.address}`,
          detail:[ss.find(s => s.id === a.space)?.machine || "This computer", cwd, a.address].filter(Boolean).join(" · "),
          status:a.status, disabled:!multiple && existing.has(a.address) };
      });
    const valid = this.picks.length > 0 && (multiple || this.picks.length === 1) && this.picks.every(key => choices.some(a => a.key === key && !a.disabled));
    const title = {create:"Select views", swap:"Swap positions", replace:"Change view", "add-right":"Add to the right", "add-below":"Add below"}[mode];
    const segment = (id, label, active, action) => this.button(id, label, action)
      .bg(active ? t.selected : t.popover).border(1).border_color(active ? t.accent : t.border);
    return v_flex().size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().flex_none().items_center().px(16).py(10).gap(6).border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(16).font_semibold().child(multiple ? "Open Agents View" : title))
        .when(multiple, row => row
          .child(this.button("saved-views", "Favorites", c => { this.showFavorites = true; c.notify(); }))
          .child(this.button("restore-last", "Restore Last View", () => {
            const snapshot = shared(KEY + ".last-view");
            if (snapshot && request("restore", {snapshot:JSON.parse(snapshot)})) closeOverlay(p.overlay);
          }, Boolean(shared(KEY + ".last-view"))))))
      .when(mode !== "swap", el => el.child(h_flex().flex_none().px(16).py(9).items_center().gap(4)
        .children(["Agents","Terminals"].map((label,i) => segment("source-" + i, label, Boolean(shellMode) === Boolean(i),
          cx => { this.shellMode = Boolean(i); this.picks = []; cx.notify(); })))
        .when(multiple, row => row.child(div().flex_1())
          .child(segment("initial-row", "Side by side", this.axis === "row", cx => { this.axis = "row"; cx.notify(); }))
          .child(segment("initial-column", "Top to bottom", this.axis === "column", cx => { this.axis = "column"; cx.notify(); })))))
      .child(v_flex().id("agent-choices").flex_1().min_h(0).px(12).py(6).overflow_y_scrollbar().gap(3)
        .when(!choices.length, el => el.child(div().p(12).child("No sessions available.")))
        .children(choices.map(a => {
          const selected = this.picks.includes(a.key);
          return h_flex().id(`choose-${a.key}`).flex_none().px(10).py(6).items_center().gap(8).rounded(5)
            .border(1).border_color(selected ? t.accent : t.popover)
            .bg(selected ? t.selected : t.popover).when(!a.disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
            .on_click((_e, cx) => {
              if (a.disabled) return;
              this.picks = selected ? this.picks.filter(x => x !== a.key) : multiple ? [...this.picks, a.key] : [a.key];
              cx.notify();
            })
            .child(h_flex().size(20).items_center().justify_center().rounded(5).border(1)
              .border_color(selected ? t.accent : t.border).text_size(12).child(selected ? String(this.picks.indexOf(a.key) + 1) : ""))
            .when(Boolean(a.program?.icon), el => el.child(favoriteMark({kind:"Agent",program:a.program}, {}, false, t)))
            .child(v_flex().flex_1().min_w(0)
              .child(div().truncate().font_semibold().text_color(a.disabled ? t.dim : t.foreground).child(a.name))
              .child(div().text_size(11).text_color(t.muted).truncate().child(a.detail)))
            .child(div().flex_none().text_size(12).text_color(t[a.status] || t.muted).child(a.status));
        })))
      .child(h_flex().flex_none().items_center().px(16).py(9).gap(6).border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(12).text_color(t.muted).child(`${this.picks.length} selected`))
        .when(multiple && valid, row => row.child(this.button("save-selection", "Save as Favorite…", c => {
          const picks = this.picks.map(address => {
            const a = sources.find(item => item.address === address);
            return {address, name:a.space_name, machine:ss.find(s => s.id === a.space)?.machine || null};
          });
          this.favoriteSource = {version:2, tree:newTree(picks,this.axis), open:true, zoom:null};
          this.showFavorites = true;
          c.notify();
        })))
        .child(this.button("cancel-agents", "Cancel", () => closeOverlay(p.overlay)).border(1).border_color(t.border))
        .child(this.button("apply-agents", multiple ? "Open Agents View" : mode === "replace" ? "Replace view" : "Apply", () => {
          if (mode === "swap") { if (request("swap", { target, payload: this.picks[0] })) closeOverlay(p.overlay); return; }
          const live = shellMode ? sources : agents(), machines = spaces();
          const selected = this.picks.map(address => live.find(a => a.address === address));
          if (selected.some(a => !a)) return;
          const picks = selected.map(a => ({ address: a.address, name: a.space_name,
            machine: machines.find(s => s.id === a.space)?.machine || null }));
          const ok = multiple ? request("show", { picks, axis: this.axis }) : request(mode, { target, payload: picks[0] });
          if (ok) closeOverlay(p.overlay);
        }, valid, true).px(14).border(1).border_color(t.border)));
  }
}
