// Pane actions follow Herdr's shipped menu (Apache-2.0).
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { agents, closeOverlay, exec, focused, notify, openOverlay, panes, run, shared, setShared, spaces, terminals, theme } from "herdr";
import { favoriteMark } from "./favorites.js";
import * as host from "herdr";
import { favoriteChoices } from "./favorite-state.js";

const mod = "files-workspace-agents";
const ready = a => a && (a.status === "idle" || a.status === "done");

// Codex can leave a multiline paste in its composer after the first Enter.
function matchesCodexDraft(screen, message) {
  const lines = screen.split(/\r?\n/);
  const start = lines.findLastIndex(line => /^\s*› /.test(line));
  if (start < 0) return false;
  const footer = lines.findIndex((line, i) => i > start && / · .*Context .*% left/i.test(line));
  if (footer < 0) return false;
  const normalize = text => text.replace(/\s+/g, " ").trim();
  const draft = normalize(lines.slice(start, footer).join("\n").replace(/^\s*› /, ""));
  return draft === normalize(message) ||
    /^<hc from="[^"<>]+">/.test(draft) && draft === draft.match(/^<hc from="[^"<>]+">/)[0] + normalize(message) + "</hc>";
}

async function confirmCodexSubmission(address, message, receipt) {
  if (receipt.started !== false || !Number.isInteger(receipt.turn)) return false;
  async function inspect(command) {
    const result = await exec("hc", [command, "--json", "--", address], {timeout:15000});
    return result.code === 0 ? JSON.parse(result.stdout) : {};
  }
  const began = t => t.turn > receipt.turn || t.status?.state === "working";
  const eligible = t => t.address === address && t.status?.app?.toLowerCase() === "codex" &&
    t.turn === receipt.turn && ["idle","done"].includes(t.status.state);
  let state = await inspect("get");
  if (began(state)) return true;
  if (!eligible(state) || !matchesCodexDraft((await inspect("read")).text ?? "", message)) return false;
  state = await inspect("get");
  if (began(state)) return true;
  if (!eligible(state)) return false;
  const key = await exec("hc", ["keys","--json","--",address,"enter"], {timeout:15000});
  if (key.code !== 0) return false;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (began(await inspect("get"))) return true;
  }
  return false;
}

const handoffQueue = mod + ".pending-handoffs";

// The tab bar outlives the popup. Claim each job before awaiting any I/O.
export async function drainHandoffs() {
  for (;;) {
    const jobs = shared(handoffQueue) ?? [];
    if (!jobs.length) return;
    const [job, ...rest] = jobs;
    setShared(handoffQueue, rest.length ? rest : null);
    await deliverHandoff(job);
  }
}

async function deliverHandoff(a) {
  const message = a.message;
  try {
    if (!ready(agents().find(agent => agent.address === a.id))) throw Error("Recipient is no longer ready.");
    const submit = guard => exec("hc", ["send", "--json", ...guard, "--", a.id, message], {timeout:120000});
    let result = await submit(["--if", "idle"]);
    if (result.code !== 0 && ready(agents().find(agent => agent.address === a.id))) {
      // Older cores accept only idle/working as guards. Retry only an explicit no-input refusal.
      const refused = [result.stderr, result.stdout].some(output => {
        try {
          const {error} = JSON.parse(output);
          return error?.kind === "status_mismatch" && error.hint === "nothing was typed" &&
            [a.id, a.id.split("/").pop()].some(id => error.message === id + " is done, not idle");
        } catch { return false; }
      });
      if (refused) result = await submit([]);
    }
    if (result.code !== 0) throw Error(result.stderr || result.stdout || "Send failed");
    const receipt = JSON.parse(result.stdout || "{}");
    if (!receipt.started && !await confirmCodexSubmission(a.id, message, receipt))
      throw Error("Start unconfirmed. Check the recipient’s input before sending again.");
    notify({title:"Sent to " + a.name,level:"success"});
  } catch (error) {
    notify({title:"Could not confirm send to " + a.name, body:String(error.message || error), level:"error", timeout:6500});
  }
}

export class SelectionHandoff {
  constructor(view, props, cx) {
    this.view = view;
    this.props = props;
    this.at = 0;
    if (props.role === "selection-handoff") {
      this.dialogSize = { width: 760, height: 570 };
      this.input = TextareaState.new({ rows: 7 });
      const initialText = props.draft ?? cx.read_from_clipboard() ?? "";
      this.target = props.recipient;
      this.input.set_value(initialText);
      this.clipboardDraft = !props.copiedSelection && Boolean(initialText);
      const ss = spaces();
      const source = favoriteChoices(ss, agents(), terminals()).find(a => a.kind === "Agent" && a.id === props.source);
      const space = ss.find(s => s.id === source?.space);
      this.sender = [...new Set([space?.name, source?.program?.name, source?.machine, props.source]
        .filter(Boolean))].join(" · ");
    } else {
      this.nativeSource = this.canCopySource();
      this.focus = cx.focus_handle();
      this.focus.focus();
    }
  }

  canCopySource() {
    const source = this.props.target.terminal;
    const active = focused();
    return active?.terminal === source &&
      Boolean(active.selection || terminals().find(t => t.address === source)?.selection);
  }

  openDraft() {
    // Overlay focus can hide focused().selection. Never copy a different pane.
    const active = focused();
    const copiedSelection = this.canCopySource() ||
      (this.nativeSource && active?.terminal === this.props.target.terminal);
    if (copiedSelection) run("terminal.copy");
    openOverlay({ mod, kind:"dialog", frame:"none", width:1, height:1,
      props:{ role:"selection-handoff", source:this.props.target.terminal, copiedSelection } });
  }

  menu(cx) {
    const { target, overlay } = this.props;
    const { pane, terminal } = target;
    const all = terminals();
    const term = all.find(t => t.address === terminal);
    const inTab = panes().some(p => p.pane === pane);
    const parent = term?.parent && all.find(t => t.address === term.parent);
    const program = term?.labels?.["herdr.right-click"] === "program";
    const actions = [
      ["Send selection to agent…", () => this.openDraft()],
      ...(inTab ? [["Rename","pane.rename",{pane}],["Split right","pane.split",{pane,direction:"right"}],
        ["Split down","pane.split",{pane,direction:"down"}],["Zoom","pane.zoom",{pane}]] : []),
      ...(term ? [[program ? "Use Herdr right-click menu" : "Send right-clicks to pane","terminal.right_click",
        {terminal,to:program ? "menu" : "program"}]] : []),
      ...(parent ? [["Send back to " + (parent.name || parent.address),"terminal.park",{terminal}]] : []),
      ...(inTab ? [["Close pane","pane.close",{pane}]] : [])
    ];
    const choose = i => {
      const [,command,args] = actions[i];
      closeOverlay(overlay);
      if (typeof command === "function") command(); else run(command,args);
    };
    return v_flex().track_focus(this.focus).bg(theme().popover).p(4).on_key_down((e,c) => {
      if (e.key === "escape") closeOverlay(overlay);
      else if (e.key === "enter") choose(this.at);
      else if (e.key === "up" || e.key === "down") {
        this.at = (this.at + (e.key === "up" ? -1 : 1) + actions.length) % actions.length;
        c.notify();
      }
    }).children(actions.map(([label],i) => div().id("pane-action-"+i).h(29).px(8).rounded(4)
      .when(i === this.at, el=>el.bg(theme().selected)).hover(el=>el.bg(theme().hover))
      .on_click(()=>choose(i)).child(label)));
  }

  recipients() {
    const choices = favoriteChoices(spaces(), agents(), terminals());
    const pinned = JSON.parse(shared("files-workspace.sidebar-favorites") || "[]");
    return choices.filter(a => a.kind === "Agent" && a.id !== this.props.source)
      .map(a => ({ ...a, pin: pinned.findIndex(p => p.kind === "Space" ? p.id === a.space : p.id === a.id) }))
      .sort((a,b) => (a.pin < 0 ? Infinity : a.pin) - (b.pin < 0 ? Infinity : b.pin));
  }

  send(cx) {
    const a = this.recipients().find(a => a.id === this.target);
    const body = this.input.value();
    if (this.busy || !ready(a) || !body.trim()) return;
    const message = "From: " + this.sender + "\n\n" + body;
    this.busy = true;
    const queued = shared(handoffQueue) ?? [];
    setShared(handoffQueue, [...queued, { id:a.id, name:a.name, message }]);
    run(mod + ".send-handoff");
    closeOverlay(this.props.overlay);
  }

  render(cx) {
    if (!this.input) return this.menu(cx);
    const choices = this.recipients();
    const names = new Map(spaces().map(s => [s.id, s.name]));
    const target = choices.find(a=>a.id === this.target);
    const button = (...args) => this.view.button(...args);
    const t = theme();
    const label = text => div().text_size(12).font_semibold().text_color(t.muted).child(text);
    const rows = [];
    for (const [index, a] of choices.entries()) {
      if (!index || choices[index-1].pin >= 0 && a.pin < 0)
        rows.push(label(a.pin >= 0 ? "Favorites" : "Other agents"));
      const selected = this.target === a.id;
      const enabled = ready(a);
      const name = names.get(a.space) || a.name;
      rows.push(h_flex().id("to-"+a.id).h(36).flex_none().gap(8).px(9).items_center()
        .rounded(5).border(1).border_color(selected ? t.accent : t.popover)
        .bg(selected ? t.selected : t.popover)
        .when(enabled, el => el.cursor_pointer().hover(row => row.bg(t.hover)))
        .on_click((_e,c) => { if (enabled) { this.target = a.id; c.notify(); } })
        .tooltip([name,a.name,a.machine,a.id].join(" · "))
        .child(a.program?.icon ? favoriteMark(a, {}, false, t) :
          favoriteMark({kind:"Space",id:a.space,name}, shared("space.colors") ?? {}, host.layoutOptions?.()?.space_marks === "letter", t))
        .child(div().min_w(0).truncate().font_semibold().text_color(enabled ? t.foreground : t.dim).child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(
          [a.program?.name, a.machine, a.id.split("/").pop()].filter(Boolean).join(" · ")))
        .child(div().text_size(12).text_color(t[a.status] ?? t.muted).child(a.status)));
    }
    const canSend = !this.busy && Boolean(ready(target));
    const zoom = host.settings().zoom || 1;
    const extent = this.extent || this.dialogSize;
    const width = Math.min(this.dialogSize.width, extent.width);
    const height = Math.min(this.dialogSize.height, extent.height);
    const card = v_flex().id("handoff-card").on_click((_e, c) => c.stop_propagation())
      .w(width).h(height).rounded(7).border(1).border_color(t.border)
      .overflow_hidden().bg(t.popover)
      .child(v_flex().flex_none().px(16).py(10).gap(4).border_b(1).border_color(t.border)
        .child(div().text_size(16).font_semibold().child("Send selection to agent"))
        .child(div().text_size(12).text_color(t.muted).child("From: " + this.sender)))
      .child(v_flex().px(16).py(8).gap(5).flex_none()
        .child(h_flex().items_center().justify_between().child(label("Message"))
          .child(button("paste-copied-text","Paste copied text", c => {
            const text = c.read_from_clipboard();
            if (text) this.input.set_value(text);
            else notify({title:"Clipboard contains no text.",level:"info"});
            c.notify();
          }, !this.busy).text_size(12)))
        .when(!this.props.copiedSelection, el => el.child(div().text_size(12).text_color(t.muted).child(this.clipboardDraft
          ? "Loaded from clipboard. Check that it matches your selection."
          : "Shift-drag to select terminal text, or paste copied text here."))))
      .child(div().relative().mx(12).mb(6).h(Math.max(58, height - 416)).flex_none()
        .child(Textarea.new(this.input).size_full().px(10).py(6).rounded(5).bg(t.raised))
        .child(div().id("handoff-resize").absolute().bottom(0).right(0).w(22).h(22)
          .rounded(4).bg(t.raised).text_color(t.muted).cursor_nwse_resize().child("◢")
          .tooltip("Drag to resize the message and dialog")
          .on_mouse_down("left", (e, c) => {
            c.stop_propagation();
            this.drag = { point:e.position, width, height };
          })))
      .child(v_flex().id("handoff-recipients").flex_1().min_h(0).px(16).py(6).gap(3)
        .border_t(1).border_color(t.border).overflow_y_scrollbar()
        .when(!choices.length,el=>el.child("No other agent is available.")).children(rows))
      .child(h_flex().flex_none().px(16).py(9).gap(8).justify_end().border_t(1).border_color(t.border)
        .child(button("cancel","Cancel",()=>closeOverlay(this.props.overlay),!this.busy).border(1).border_color(t.border))
        .child(button("send","Send",c=>this.send(c),canSend).px(16).bg(canSend ? t.accent : t.raised)
          .text_color(canSend ? t.background : t.dim)));
    return v_flex().id("handoff-surface").relative().size_full().items_center().justify_center()
      .on_size_change((size, c) => {
        const width = Math.max(1, size.width / zoom - 12);
        const height = Math.max(1, size.height / zoom - 12);
        if (width === this.extent?.width && height === this.extent?.height) return;
        this.extent = { width, height };
        c.notify();
      })
      .on_mouse_move((e, c) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") { this.drag = null; return; }
        // The card stays centered, so its corner travels half the size delta.
        const d = this.drag;
        this.dialogSize = {
          width: Math.min(extent.width, Math.max(330, d.width + 2 * (e.position.x - d.point.x) / zoom)),
          height: Math.min(extent.height, Math.max(474, d.height + 2 * (e.position.y - d.point.y) / zoom))
        };
        c.notify();
      })
      .on_mouse_up("left", () => { this.drag = null; })
      .on_click(() => closeOverlay(this.props.overlay))
      .child(card);
  }
}
