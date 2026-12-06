import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, layout, openOverlay, run, setShared, shared, spaces, theme } from "herdr";
import { find, MOD } from "./split.js";

const key = "files-workspace.sidebar-favorites";
function entries(seed) {
  const saved = localStorage.getItem(key);
  return saved === null || saved === undefined ? (seed ?? []) : JSON.parse(saved);
}

function choices() {
  const ss = spaces();
  return [
    ...ss.map(s => ({ kind: "Space", id: s.id, name: s.name, machine: s.machine || "This computer", active: s.active })),
    ...agents().map(a => ({ kind: "Agent", id: a.address, name: a.title || a.space_name || a.address,
      machine: ss.find(s => s.id === a.space)?.machine || "This computer", status: a.status }))
  ];
}

export function favorites(view, p) {
  const t = theme(), root = layout(), picker = p.role === "favorite-picker";
  shared(key);
  const saved = entries(p.seed), live = choices();
  const same = (a, b) => a.kind === b.kind && a.id === b.id;
  const pinned = item => saved.some(value => same(value, item));
  function toggle(item, cx) {
    const next = pinned(item) ? saved.filter(value => !same(value, item)) :
      [...saved, { kind: item.kind, id: item.id, name: item.name, machine: item.machine }];
    const json = JSON.stringify(next);
    localStorage.setItem(key, json);
    setShared(key, json);
    cx.notify();
  }
  const manage = () => openOverlay({ mod: MOD, kind: "dialog", width: 420, height: 460,
    props: { role: "favorite-picker", seed: p.seed ?? [] } });
  const row = (item, available) => {
    const label = item.name + " · " + item.machine;
    return h_flex().id(item.kind + "-" + item.id).h(25).flex_none().gap(6).px(6).items_center().rounded(4)
      .bg(item.active && !picker ? t.selected : t.background).hover(el => el.bg(t.hover))
      .text_color(available ? t.foreground : t.dim).tooltip(item.kind + " · " + label + " · " + item.id)
      .on_click((_event, cx) => {
        if (picker) toggle(item, cx);
        else if (available) run(item.kind === "Space" ? "space.select" : "agent.focus",
          item.kind === "Space" ? { id: item.id } : { terminal: item.id });
      }).child(picker ? (pinned(item) ? "★" : "☆") : (item.kind === "Space" ? "◇" : "●"))
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(!available, el => el.child("Offline"));
  };
  if (picker) {
    const kind = view.favoriteKind ?? "Space";
    const items = live.concat(saved.filter(s => !live.some(v => same(s, v))));
    return v_flex().size_full().bg(t.background).p(12).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().child("Manage favorites"))
        .child(view.button("done", "Done", () => closeOverlay(p.overlay))))
      .child(h_flex().children(["Space", "Agent"].map(k => view.button(k, (kind === k ? "● " : "") + k + "s",
        cx => { view.favoriteKind = k; cx.notify(); }))))
      .child(v_flex().id("favorite-choices").min_h(0).flex_1().overflow_y_scrollbar()
        .children(items.filter(i => i.kind === kind).map(i => row(i, live.some(v => same(v, i))))));
  }
  const sidebar = find(root, "sidebar");
  if (sidebar?.size?.px < 100) return view.button("favorites", "★", manage);
  const section = (id, other) => {
    const hidden = find(root, id)?.hidden === true;
    return view.button("toggle-" + id, (hidden ? "▸ " : "▾ ") + (id === "spaces" ? "Spaces" : "Agents"), () => {
      if (hidden) run("layout.show", { id: "sidebar-lists" });
      run(hidden ? "layout.show" : "layout.hide", { id });
      if (!hidden && find(root, other)?.hidden) run("layout.hide", { id: "sidebar-lists" });
    });
  };
  return v_flex().size_full().min_h(0).p(4).bg(t.background).text_size(12).text_color(t.foreground)
    .child(h_flex().items_center().child(div().px(6).flex_1().child("Favorites")).child(view.button("manage-favorites", "Edit", manage)))
    .child(v_flex().id("favorite-list").min_h(0).flex_1().overflow_y_scrollbar().children(saved.map(s => {
      const item = live.find(v => same(v, s));
      return row(item ?? s, Boolean(item));
    })))
    .child(h_flex().child(section("spaces", "agents")).child(section("agents", "spaces")));
}
