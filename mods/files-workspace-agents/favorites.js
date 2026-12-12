import { favoriteChoices, reorderFavorites, sameFavorite, statusLabels } from "./favorite-state.js";
import { div, image, svg } from "gpui-kit";
import * as host from "herdr";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, layout, openOverlay, run, setShared, shared, spaces, theme } from "herdr";
import { find, MOD } from "./split.js";

const key = "files-workspace.sidebar-favorites";
// Letter palette from Herdr's sheet-side Space marks (Apache-2.0).
const letterColors = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9",
  ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
export function favoriteMark(item, colors, letters, t) {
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
function entries(seed, persistSidebar = false) {
  const current = shared(key);
  const local = localStorage.getItem(key);
  // The picker and sidebar have different props and therefore different storage.
  if (persistSidebar && current != null && current !== local) localStorage.setItem(key, current);
  const saved = current ?? local;
  return saved === null || saved === undefined ? (seed ?? []) : JSON.parse(saved);
}

const queue = key + ".reconnect";

async function machineStatus(name) {
  const result = await host.exec("hc", ["machine", "ls", "--json"]);
  if (result.code !== 0) throw new Error(result.stderr || result.stdout);
  const machine = JSON.parse(result.stdout).machines.find(m => m.name === name);
  if (!machine) throw new Error("Machine is no longer registered.");
  return machine;
}

export async function reconnectFavorites() {
  while (shared(queue)?.length) {
    const [name] = shared(queue);
    try {
      let machine = await machineStatus(name);
      if (machine.state !== "connected") {
        host.notify({title:"Reconnecting to " + name + "…", level:"info"});
        // Login requires a local PTY. Even a failed SSH connection can exit with code zero.
        const result = await host.exec("hc", ["run", "--json", "--no-parent", "--no-notify",
          "--rm", "--timeout", "45", "--", "hc", "machine", "login", "--", name], {timeout:55000});
        machine = await machineStatus(name);
        if (machine.state !== "connected") {
          const wait = result.code === 0 && JSON.parse(result.stdout).wait;
          if (wait && !wait.ended) throw new Error("Still waiting in terminal " + wait.terminal);
          throw new Error(machine.why || result.stderr || machine.state);
        }
      }
      host.notify({title:"Connected to " + name, level:"success"});
    } catch (error) {
      host.notify({title:"Could not confirm connection to " + name, body:String(error.message || error), level:"error", timeout:8000});
    } finally {
      setShared(queue, shared(queue).slice(1));
    }
  }
}

export function favorites(view, p) {
  if (p.role === "favorite-reconnect") {
    const name = p.machine;
    return v_flex().size_full().bg(theme().popover).p(5).text_size(13)
      .child(view.button("reconnect-machine", "Reconnect · " + name, () => {
        const pending = shared(queue) ?? [];
        if (!pending.includes(name)) setShared(queue, [...pending, name]);
        run(MOD + ".reconnect-favorite");
        closeOverlay(p.overlay);
      }, !(shared(queue) ?? []).includes(name)));
  }
  const t = theme(), root = layout(), picker = p.role === "favorite-picker";
  const terminals = host.terminals?.() ?? [];
  const saved = entries(p.seed, !picker), live = favoriteChoices(spaces(), agents(), terminals);
  if (!picker && shared(key) == null) setShared(key, JSON.stringify(saved));
  const unreadKey = key + ".completions";
  const previous = !picker && localStorage.getItem(unreadKey);
  const completions = JSON.parse(previous || "{}");
  const persist = () => localStorage.setItem(unreadKey, JSON.stringify(completions));
  if (!picker) {
    const pinnedSpaces = new Set(saved.filter(s => s.kind === "Space").map(s => s.id));
    const pinnedAgents = new Set(saved.filter(s => s.kind === "Agent").map(s => s.id));
    const liveTerms = new Map(terminals.map(t => [t.address,t]));
    for (const agent of live.filter(i => i.kind === "Agent")) {
      if (!pinnedSpaces.has(agent.space) && !pinnedAgents.has(agent.id)) continue;
      const record = completions[agent.id];
      const turn = liveTerms.get(agent.id)?.turn ?? null;
      if (agent.status === "done" && (!record || turn !== record.turn)) {
        completions[agent.id] = {space:agent.space, turn, unread:true};
      } else if (record && !record.unread && ["working","blocked"].includes(agent.status)) {
        delete completions[agent.id];
      }
    }
    for (const [id,record] of Object.entries(completions)) {
      if (!pinnedSpaces.has(record.space) && !pinnedAgents.has(id)) delete completions[id];
    }
    if (JSON.stringify(completions) !== (previous || "{}")) persist();
  }
  const colors = shared("space.colors") ?? {}, letters = host.layoutOptions?.()?.space_marks === "letter";
  const pinned = item => saved.some(value => sameFavorite(value, item));
  function save(next, cx) {
    const json = JSON.stringify(next);
    localStorage.setItem(key, json);
    setShared(key, json);
    cx.notify();
  }
  function toggle(item, cx) {
    const current = entries(p.seed);
    save(current.some(v => sameFavorite(v, item)) ? current.filter(v => !sameFavorite(v, item)) :
      [...current, { kind: item.kind, id: item.id, name: item.name, machine: item.machine }], cx);
  }
  const manage = () => openOverlay({ mod: MOD, kind: "dialog", width: 420, height: 460,
    props: { role: "favorite-picker", seed: saved } });
  const row = (item, available, compact = false) => {
    const label = item.name + " · " + item.machine;
    const members = available && !picker ? item.members ?? [item] : [];
    const unread = members.filter(m => completions[m.id]?.unread);
    const detail = item.counts ? Object.keys(statusLabels).filter(k => item.counts[k])
      .map(k => statusLabels[k] + " " + item.counts[k]).join(" · ") : statusLabels[item.status];
    const drag = view.favoriteDrag;
    const target = !picker && drag?.over && sameFavorite(drag.over, item);
    // Compact rails are ~36px: icon only, no text; state travels in the tooltip and a corner badge.
    const tip = compact ? [label, detail, unread.length && `미확인 완료 ${unread.length}`,
      !available && "Offline", item.id].filter(Boolean).join(" · ")
      : (item.kind === "Space"
        ? [label, detail, unread.length && `미확인 완료 ${unread.length}`, item.id] : [item.kind, label, item.id, detail]).filter(Boolean).join(" · ");
    const working = members.some(m => m.status === "working");
    const blocked = members.some(m => m.status === "blocked");
    return h_flex().relative().id(item.kind + "-" + item.id).h(25).flex_none().items_center().rounded(4)
      .when(!compact, el => el.px(6).gap(6))
      .when(compact, el => el.w(32).justify_center())
      .bg(item.active && !picker ? t.selected : t.background).hover(el => el.bg(t.hover))
      .text_color(available ? t.foreground : t.dim).tooltip(tip)
      .when(picker, el => el.on_click((_event, cx) => toggle(item, cx)))
      .when(!picker && item.machine && item.machine !== "This computer", el =>
        el.on_mouse_down("right", (_event, cx) => {
          cx.stop_propagation();
          view.favoriteDrag = null;
          openOverlay({mod:MOD, kind:"popup", width:240, height:44,
            props:{role:"favorite-reconnect", machine:item.machine}});
        }))
      .when(!picker, el => el.on_mouse_down("left", e => {
        view.favoriteDrag = { source: item, start: e.position, moved: false };
      }).on_mouse_move((e, cx) => {
        const d = view.favoriteDrag;
        if (!d) return;
        if (e.pressed_button !== "left") { view.favoriteDrag = null; cx.notify(); return; }
        if (!d.moved && Math.hypot(e.position.x - d.start.x, e.position.y - d.start.y) < 4) return;
        d.moved = true;
        const over = sameFavorite(d.source, item) ? null : item;
        const after = e.local_position.y >= 12.5;
        if (over && d.over && sameFavorite(d.over, over) && after === d.after || !over && !d.over) return;
        d.over = over; d.after = after; cx.notify();
      }).on_mouse_up("left", (e, cx) => {
        const d = view.favoriteDrag;
        view.favoriteDrag = null;
        if (!d) return;
        if (d.moved && !sameFavorite(d.source, item)) {
          const current = entries(p.seed);
          const next = reorderFavorites(current, d.source, item, e.local_position?.y >= 12.5);
          if (next !== current) save(next, cx);
        } else if (!d.moved && sameFavorite(d.source, item) && available) {
          if (unread.length) {
            for (const m of unread) completions[m.id].unread = false;
            persist();
          }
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
      .when(compact && (blocked || working || unread.length), el => el.child(
        v_flex().absolute().right(1).top(2).gap(2).items_center()
          .when(blocked, badge => badge.child(div().text_size(10).text_color(t.blocked).child("!")))
          .when(working, badge => badge.child(svg("mods/workspace-chrome/spinner.svg").size(8).text_color(t.working).spin(900)))
          .when(Boolean(unread.length), badge => badge.child(div().size(5).rounded_full().bg(t.done)))))
      .when(!compact, el => el.child(div().flex_1().min_w(0).truncate().child(picker ? item.name : label)))
      .children((compact ? [] : members).filter(m => statusLabels[m.status]).map(m => {
        const title = [...new Set([m.program?.name, m.name].filter(Boolean))].join(" · ");
        const pending = completions[m.id]?.unread === true;
        const busy = m.status === "working" || m.status === "blocked";
        return h_flex().id("favorite-status-" + item.id + "-" + m.id).w(pending && busy ? 24 : 14).gap(2).flex_none().justify_center().items_center()
          .tooltip(title + " · " + statusLabels[m.status] + (pending ? " · 미확인 완료" : ""))
          .when(m.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900)))
          .when(m.status === "blocked", el => el.child(div().text_color(t.blocked).font_semibold().child("!")))
          .when(pending, el => el.child(div().size(7).rounded_full().bg(t.done)))
          .when(!pending && !busy, el => el.child(div().size(7).rounded_full().border(1.5).border_color(t.idle ?? t.dim)));
      }))
      .when(!available && !compact, el => el.child("Offline"));
  };
  if (picker) {
    const kind = view.favoriteKind ?? "Space";
    const items = live.concat(saved.filter(s => !live.some(v => sameFavorite(s, v))));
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
      if (!closed) rows.push(...members.map(i => row(i, live.some(v => sameFavorite(v, i)))));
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
  const compact = sidebar?.size?.px < 100;
  const section = (id, other) => {
    const hidden = find(root, id)?.hidden === true;
    return view.button("toggle-" + id, (hidden ? "▸ " : "▾ ") + (id === "spaces" ? "Spaces" : "Agents"), () => {
      if (hidden) run("layout.show", { id: "sidebar-lists" });
      run(hidden ? "layout.show" : "layout.hide", { id });
      if (!hidden && find(root, other)?.hidden) run("layout.hide", { id: "sidebar-lists" });
    });
  };
  return v_flex().size_full().min_h(0).p(compact ? 1 : 4).bg(t.background).text_size(12).text_color(t.foreground)
    .child(compact ? h_flex().justify_center().child(view.button("manage-favorites", "★", manage).tooltip("Manage favorites"))
      : h_flex().items_center().child(div().px(6).flex_1().child("Favorites")).child(view.button("manage-favorites", "Edit", manage)))
    .child(v_flex().id("favorite-list").min_h(0).flex_1().overflow_y_scrollbar().when(compact, el => el.items_center())
      .on_hover((inside, cx) => { if (!inside && view.favoriteDrag) { view.favoriteDrag = null; cx.notify(); } })
      .children(saved.map(s => {
      const item = live.find(v => sameFavorite(v, s));
      return row(item ?? s, Boolean(item), compact);
    })))
    .when(!compact, el => el.child(h_flex().child(section("spaces", "agents")).child(section("agents", "spaces"))));
}
