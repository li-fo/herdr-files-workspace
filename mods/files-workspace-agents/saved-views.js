import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { theme, closeOverlay, shared } from "herdr";
import { KEY, leaves } from "./split.js";
import { currentState, request } from "./actions.js";

export function savedViews(view, props) {
  const t = theme();
  const key = KEY + ".favorite-layouts";
  const entries = JSON.parse(localStorage.getItem(key) || "[]");
  const active = currentState();
  const last = JSON.parse(shared(KEY + ".last-view") || "null");
  const snapshot = view.favoriteSource || (active.tree ? active : last);
  const source = view.favoriteSource ? "selection" : active.tree ? "current view" : "last view";
  const button = (...args) => view.button(...args);
  function save(next, cx) {
    localStorage.setItem(key, JSON.stringify(next));
    view.confirmDelete = null;
    cx.notify();
  }
  function name(cx) {
    const value = view.favoriteName.value().trim();
    view.nameError = !value || entries.some(e => e.name === value && e.id !== view.renaming)
      ? "Enter a unique favorite name." : "";
    cx.notify();
    return view.nameError ? null : value;
  }
  return v_flex().size_full().bg(t.popover).text_color(t.foreground)
    .child(div().px(16).py(12).border_b(1).border_color(t.border).text_size(16).font_semibold().child("Favorite layouts"))
    .child(h_flex().px(16).py(10).gap(6).items_center()
      .child(Input.new(view.favoriteName).flex_1().min_w(0).h(30).px(8).rounded(5).bg(t.raised))
      .child(button("save-favorite", view.renaming ? "Save name" : "Save " + source, cx => {
        const title = name(cx);
        if (!title) return;
        const next = view.renaming ? entries.map(e => e.id === view.renaming ? {...e,name:title} : e)
          : [...entries,{id:Date.now().toString(36),name:title,snapshot}];
        view.renaming = null;
        view.favoriteName.set_value("");
        save(next,cx);
      }, Boolean(view.renaming || snapshot?.tree))))
    .when(Boolean(view.nameError), el => el.child(div().px(16).child(view.nameError)))
    .child(v_flex().id("favorite-layout-list").flex_1().min_h(0).px(16).py(6).overflow_y_scrollbar().gap(6)
      .when(!entries.length, el => el.child(div().text_color(t.muted).child("No favorite layouts yet.")))
      .children(entries.map(e => h_flex().id("layout-"+e.id).flex_none().p(6).items_center().gap(3).rounded(5).border(1).border_color(t.border)
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().child(e.name))
          .child(div().text_size(11).text_color(t.muted).truncate().child(
            leaves(e.snapshot.tree).map(n => n.agent.name || n.agent.address).join(" · "))))
        .child(button("open-"+e.id,"Open",() => {
          if (request("restore",{snapshot:e.snapshot})) closeOverlay(props.overlay);
        }))
        .child(button("rename-"+e.id,"Rename",cx => {
          view.renaming = e.id;
          view.favoriteName.set_value(e.name);
          view.nameError = "";
          cx.notify();
        }))
        .child(button("update-"+e.id,"Replace",cx => {
          save(entries.map(item => item.id === e.id ? {...item,snapshot} : item),cx);
        }, Boolean(snapshot?.tree)).tooltip("Replace with " + source))
        .child(button("delete-"+e.id,view.confirmDelete === e.id ? "Confirm delete" : "Delete",cx => {
          if (view.confirmDelete !== e.id) { view.confirmDelete = e.id; cx.notify(); return; }
          if (view.renaming === e.id) { view.renaming = null; view.favoriteName.set_value(""); }
          save(entries.filter(item => item.id !== e.id),cx);
        })))))
    .child(h_flex().flex_none().px(16).py(9).border_t(1).border_color(t.border).justify_end().child(button("back-favorites",props.mode === "favorites" ? "Done" : "Back",cx => {
      if (props.mode === "favorites") closeOverlay(props.overlay);
      else { view.showFavorites = false; view.favoriteSource = null; cx.notify(); }
    })));
}
