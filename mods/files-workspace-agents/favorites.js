import { div, image, svg } from "gpui-kit";
import * as host from "herdr";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, layout, openOverlay, run, setShared, shared, spaces, theme } from "herdr";
import { find, MOD } from "./split.js";

const key = "files-workspace.sidebar-favorites";
// Letter palette from Herdr's sheet-side Space marks (Apache-2.0).
const letterColors = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9",
  ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
function favoriteMark(item, colors, letters, t) {
  if (item.kind === "Agent") {
    if (!item.program?.icon) return div().w(15).text_color(t.dim).child("●");
    return item.program.tint ? svg(item.program.icon).size(15).flex_none().text_color(t.foreground)
      : image(item.program.icon).size(15).flex_none();
  }
  const color = colors[item.id] ?? "ansi6";
  const custom = /^#[0-9a-f]{6}$/i.test(color);
  const fill = custom ? color : t[color] ?? t.ansi6;
  const first = item.name?.match(/^(?:\p{Regional_Indicator}{2}|.[\uFE0F\p{M}\p{Emoji_Modifier}]*(?:\u200D.[\uFE0F\p{M}\p{Emoji_Modifier}]*)*)/u)?.[0] ?? "?";
  const mark = h_flex().w(letters ? 18 : 15).flex_none().items_center().justify_center();
  if (!letters) return mark.child(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(first)
    ? div().text_size(13).child(first) : div().size(9).rounded(3).bg(fill));
  const luminance = custom && [1,3,5].map(i => parseInt(color.slice(i,i+2),16)/255)
    .reduce((sum,c,i) => sum + [0.2126,0.7152,0.0722][i] * (c <= 0.03928 ? c/12.92 : ((c+0.055)/1.055)**2.4), 0);
  return mark.h(18).rounded(5).bg(letterColors[color] ?? fill).text_size(10.5).font_bold()
    .text_color(luminance > 0.18 ? "#1b1b1b" : "#ffffff").child(first.toUpperCase());
}
function entries(seed) {
  const saved = localStorage.getItem(key);
  return saved === null || saved === undefined ? (seed ?? []) : JSON.parse(saved);
}

const statusLabels = { blocked: "승인 대기", done: "완료", working: "작업 중", idle: "대기 중" };
function choices() {
  const ss = spaces(), list = agents();
  const totals = new Map(), seen = new Set();
  for (const a of list) {
    if (seen.has(a.address) || !Object.hasOwn(statusLabels, a.status)) continue;
    seen.add(a.address);
    const counts = totals.get(a.space) ?? {};
    counts[a.status] = (counts[a.status] ?? 0) + 1;
    totals.set(a.space, counts);
  }
  return [
    ...ss.map(s => {
      const counts = totals.get(s.id) ?? {};
      const status = Object.keys(statusLabels).find(k => counts[k] || s.status === k);
      return { kind: "Space", id: s.id, name: s.name, machine: s.machine || "This computer", active: s.active, counts, status };
    }),
    ...list.map(a => ({ kind: "Agent", id: a.address, name: a.title || a.space_name || a.address,
      machine: ss.find(s => s.id === a.space)?.machine || "This computer", program: a.program, status: a.status }))
  ];
}

export function favorites(view, p) {
  const t = theme(), root = layout(), picker = p.role === "favorite-picker";
  shared(key);
  const saved = entries(p.seed), live = choices();
  const colors = shared("space.colors") ?? {}, letters = host.layoutOptions?.()?.space_marks === "letter";
  const same = (a, b) => a.kind === b.kind && a.id === b.id;
  const pinned = item => saved.some(value => same(value, item));
  function save(next, cx) {
    const json = JSON.stringify(next);
    localStorage.setItem(key, json);
    setShared(key, json);
    cx.notify();
  }
  function toggle(item, cx) {
    const current = entries(p.seed);
    save(current.some(v => same(v, item)) ? current.filter(v => !same(v, item)) :
      [...current, { kind: item.kind, id: item.id, name: item.name, machine: item.machine }], cx);
  }
  const manage = () => openOverlay({ mod: MOD, kind: "dialog", width: 420, height: 460,
    props: { role: "favorite-picker", seed: p.seed ?? [] } });
  const row = (item, available) => {
    const label = item.name + " · " + item.machine;
    const status = available && !picker && item.status;
    const count = item.counts?.[status] ?? 0;
    const detail = status && Object.keys(statusLabels).filter(k => item.counts?.[k] || k === status)
      .map(k => [statusLabels[k], item.counts?.[k]].filter(Boolean).join(" ")).join(" · ");
    const drag = view.favoriteDrag;
    const target = !picker && drag?.over && same(drag.over, item);
    return h_flex().relative().id(item.kind + "-" + item.id).h(25).flex_none().gap(6).px(6).items_center().rounded(4)
      .bg(item.active && !picker ? t.selected : t.background).hover(el => el.bg(t.hover))
      .text_color(available ? t.foreground : t.dim).tooltip([item.kind, label, item.id, detail].filter(Boolean).join(" · "))
      .when(picker, el => el.on_click((_event, cx) => toggle(item, cx)))
      .when(!picker, el => el.on_mouse_down("left", e => {
        view.favoriteDrag = { source: item, start: e.position, moved: false };
      }).on_mouse_move((e, cx) => {
        const d = view.favoriteDrag;
        if (!d) return;
        if (e.pressed_button !== "left") { view.favoriteDrag = null; cx.notify(); return; }
        if (!d.moved && Math.hypot(e.position.x - d.start.x, e.position.y - d.start.y) < 4) return;
        d.moved = true;
        const over = same(d.source, item) ? null : item;
        const after = e.local_position.y >= 12.5;
        if (over && d.over && same(d.over, over) && after === d.after || !over && !d.over) return;
        d.over = over; d.after = after; cx.notify();
      }).on_mouse_up("left", (e, cx) => {
        const d = view.favoriteDrag;
        view.favoriteDrag = null;
        if (!d) return;
        if (d.moved && !same(d.source, item)) {
          const next = entries(p.seed).slice();
          const from = next.findIndex(v => same(v, d.source));
          if (from >= 0 && next.some(v => same(v, item))) {
            const [source] = next.splice(from, 1);
            const at = next.findIndex(v => same(v, item));
            next.splice(at + (e.local_position?.y >= 12.5 ? 1 : 0), 0, source);
            save(next, cx);
          }
        } else if (!d.moved && same(d.source, item) && available) {
          run(item.kind === "Space" ? "space.select" : "agent.focus",
            item.kind === "Space" ? { id: item.id } : { terminal: item.id });
        }
        cx.notify();
      }))
      .when(target, el => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(drag.after, line => line.bottom(0)).when(!drag.after, line => line.top(0))))
      .when(picker, el => el.pl(18).child(h_flex().w(24).flex_none().justify_center()
        .text_size(19).text_color(pinned(item) ? t.accent : t.muted).child(pinned(item) ? "★" : "☆")))
      .child(favoriteMark(item, colors, letters, t))
      .child(div().flex_1().min_w(0).truncate().child(picker ? item.name : label))
      .when(status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(status === "blocked", el => el.child(h_flex().h(18).px(4).flex_none().items_center().justify_center()
        .rounded(5).bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child("!")))
      .when(status === "done" || (status === "idle" && item.kind === "Agent"), el => el.child(
        h_flex().w(14).flex_none().items_center().justify_center().child(status === "done"
          ? div().size(7).rounded_full().bg(t.done)
          : div().size(7).rounded_full().border(1.5).border_color(t.idle ?? t.dim))))
      .when(count > 1 && status !== "idle", el => el.child(div().flex_none().text_color(t[status]).child(String(count))))
      .when(!available, el => el.child("Offline"));
  };
  if (picker) {
    const kind = view.favoriteKind ?? "Space";
    const items = live.concat(saved.filter(s => !live.some(v => same(s, v))));
    const groups = new Map();
    for (const item of items.filter(i => i.kind === kind)) {
      if (!groups.has(item.machine)) groups.set(item.machine, []);
      groups.get(item.machine).push(item);
    }
    const folded = view.foldedFavoriteGroups ??= new Set();
    const rows = [];
    for (const [machine, members] of groups) {
      const id = JSON.stringify([kind, machine]);
      const closed = folded.has(id);
      rows.push(h_flex().id("favorite-group-" + id).h(28).flex_none().px(6).gap(6)
        .items_center().rounded(4).cursor_pointer().hover(el => el.bg(t.hover))
        .on_click((_e, eventCx) => {
          if (closed) folded.delete(id);
          else folded.add(id);
          eventCx.notify();
        }).child(closed ? "▸" : "▾").child(machine));
      if (!closed) rows.push(...members.map(i => row(i, live.some(v => same(v, i)))));
    }
    return v_flex().size_full().bg(t.background).p(12).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().child("Manage favorites"))
        .child(view.button("done", "Done", () => closeOverlay(p.overlay))))
      .child(h_flex().children(["Space", "Agent"].map(k => view.button(k, (kind === k ? "● " : "") + k + "s",
        cx => { view.favoriteKind = k; cx.notify(); }))))
      .child(v_flex().id("favorite-choices").min_h(0).flex_1().overflow_y_scrollbar()
        .children(rows));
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
    .child(v_flex().id("favorite-list").min_h(0).flex_1().overflow_y_scrollbar()
      .on_hover((inside, cx) => { if (!inside && view.favoriteDrag) { view.favoriteDrag = null; cx.notify(); } })
      .children(saved.map(s => {
      const item = live.find(v => same(v, s));
      return row(item ?? s, Boolean(item));
    })))
    .child(h_flex().child(section("spaces", "agents")).child(section("agents", "spaces")));
}
