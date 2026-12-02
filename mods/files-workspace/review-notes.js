import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { agents, spaces, theme, hc, exec, notify } from "herdr";
import { relativePath } from "./paths.js";

export function recipientName(agent) {
  const tab = agent.tab_name?.trim();
  if (tab && !/^\d+$/.test(tab) && tab !== agent.address) return tab;
  return agent.title?.trim() && !/^\d+$/.test(agent.title.trim()) && agent.title.trim() !== agent.address
    ? agent.title.trim() : agent.program?.name || agent.app || agent.space_name || "Agent";
}

function readyForReview(agent) {
  return agent.status === "idle" || agent.status === "done";
}

function refusedCompletedTurn(result, address) {
  for (const output of [result.stderr, result.stdout]) {
    try {
      const { error } = JSON.parse(output);
      if (error?.kind === "status_mismatch" && error.hint === "nothing was typed" &&
          [address,address.split("/").pop()].some(id => error.message === id + " is done, not idle")) return true;
    } catch { /* Other diagnostics cannot establish that nothing was typed. */ }
  }
  return false;
}

export function anchor(text, start, end) {
  return { quote: text.slice(start, end), start, before: text.slice(Math.max(0,start-32),start),
    after: text.slice(end,end+32), line: text.slice(0,start).split("\n").length };
}

// Only reattach to a unique match with the original surrounding text.
export function relocate(note, text) {
  const needle = note.before + note.quote + note.after;
  const index = text.indexOf(needle);
  return index < 0 || text.indexOf(needle, index + 1) >= 0 ? null : index + note.before.length;
}

export default class ReviewNotes {
  constructor(info) { this.info = info; this.notes = []; this.seq = 0; }
  update(text) {
    if (this.text === text) return;
    this.text = text; this.selected = null; this.menu = null;
    for (const n of [...this.notes, ...(this.draft ? [this.draft] : [])]) {
      n.start = relocate(n, text);
      if (n.start !== null) n.line = text.slice(0,n.start).split("\n").length;
    }
  }
  close() { this.closed = true; this.input?.release(); }
  decorate(view, block, revision, current) {
    for (const n of this.notes) {
      const start = n.start === null ? -1 : n.start - block.start;
      if (start >= 0 && start + n.quote.length <= block.text.length)
        view = view.highlight_range(start, start + n.quote.length, theme().ansi3 + "55");
    }
    return view.on_selection_change((sel,cx) => {
      if (revision !== current() || this.closed) return;
      const r = sel?.range;
      if (r && r.end > r.start && r.start >= 0 && r.end <= block.text.length) {
        this.selected = anchor(this.text,block.start+r.start,block.start+r.end);
        this.selectedBlock = block.start;
      } else if (this.selected && this.selectedBlock === block.start) this.selected = null;
      else return;
      cx.notify();
    });
  }
  targets() {
    const space = this.info.space || spaces().find(s => s.tabs?.some(t => t.id === this.info.tab))?.id;
    return agents().filter(a => space && a.space === space);
  }
  send(address, cx, selection = this.notes) {
    if (this.sending || !selection.length) return;
    if (selection.some(n => n.start === null || !this.notes.includes(n))) {
      notify({title:"Review selection changed",body:"Check the highlighted text before sending.",level:"info"});
      return;
    }
    const agent = this.targets().find(a => a.address === address && readyForReview(a));
    if (!agent) { notify({title:"Agent is no longer idle.",level:"info",timeout:3000}); return; }
    const notes = [...selection].sort((a,b) => a.start-b.start);
    const path = relativePath(this.info.file,this.info.projectRoot || this.info.root,!this.info.on);
    const message = ["Markdown review: " + path, ...notes.map(n => "Line " + n.line + "\n" +
      n.quote.split("\n").map(line => "> " + line).join("\n") + "\nComment: " + n.comment)].join("\n\n");
    // Run the CLI locally even for SSH recipients. Core routes machine/tN.
    // Allow time for Core's draft wait and the remote submission receipt.
    const submit = args => address.includes("/")
      ? exec("hc", args, {timeout:120000})
      : hc(args);
    this.sendIssue = null;
    this.sending = address; cx.notify();
    cx.spawn(async cx => {
      try {
        let r = await submit(["send","--json","--if","idle","--",address,message]);
        if (r.code !== 0 && refusedCompletedTurn(r, address) &&
            this.targets().some(a => a.address === address && readyForReview(a))) {
          r = await submit(["send","--json","--",address,message]);
        }
        if (r.code !== 0) throw new Error(r.stderr || r.stdout || "Send failed");
        let receipt;
        try { receipt = JSON.parse(r.stdout); } catch { /* Older cores may omit the receipt. */ }
        if (receipt?.started !== true) {
          this.sendIssue = "Submission unconfirmed · " + address + ". Check the agent input before retrying.";
          notify({title:"Submission not confirmed · " + recipientName(agent),
            body:"Check the agent input before sending again. If the review is still there, press Enter.",level:"info",timeout:5500});
          return;
        }
        if (this.draft && notes.some(n => n.id === this.draft.id && this.notes.includes(n))) {
          delete this.draft.id;
        }
        this.notes = this.notes.filter(n => !notes.includes(n));
        this.open = false;
        notify({title:"Sent to " + recipientName(agent),level:"success",timeout:2000});
      } catch (e) {
        this.sendIssue = address + " · " + String(e.message || e);
        notify({title:"Could not send review notes",body:this.sendIssue,level:"error",timeout:4500});
      }
      finally { this.sending = false; if (!this.closed) cx.notify(); }
    });
  }
  contextFor(block) {
    const selected = this.selectedBlock === block.start ? this.selected : null;
    const end = block.start + block.text.length;
    const notes = this.notes.filter(n => n.start !== null && n.start >= block.start && n.start < end);
    // TextView exposes the selection, but not a source offset for a pointer press.
    // Without a selection show named candidates instead of guessing a character.
    const matches = selected ? notes.filter(n => n.start < selected.start + selected.quote.length &&
      selected.start < n.start + n.quote.length) : notes;
    return { selected: selected && {...selected}, notes: matches };
  }
  beginEdit(item, cx) {
    this.menu = null;
    this.draft = {...item};
    this.input ||= TextareaState.new({placeholder:"Review comment", rows:6});
    this.input.set_value(item.comment || "");
    const draft = this.draft;
    cx.notify();
    cx.timer.after(0, () => { if (!this.closed && this.draft === draft) this.input.focus(); });
  }
  finishEdit(selectRecipient = false) {
    const comment = this.input.value().trim();
    if (!comment) return;
    let note;
    if (this.draft.id) {
      note = this.notes.find(n => n.id === this.draft.id);
      if (note && note.comment !== comment) {
        const updated = {...note, comment};
        this.notes = this.notes.map(n => n === note ? updated : n);
        note = updated;
      }
    } else {
      note = {...this.draft, id:++this.seq, comment};
      this.notes.push(note);
    }
    if (selectRecipient && note) this.menu = {notes:[note], sendNotes:[note]};
    this.draft = null;
  }
  layer(fontSize) {
    if (!this.menu && !this.draft) return null;
    const t = theme(), editing = Boolean(this.draft);
    const dismiss = cx => { this.menu = null; this.draft = null; cx.notify(); };
    const glyph = name => svg("mods/files-workspace/"+name+".svg").size(fontSize).flex_none().text_color(t.accent);
    const action = (id,label,fn, menuItem = false, icon, detail) => h_flex().items_center().gap(8).rounded(4).id("review-popup-"+id).px(8).py(5).cursor_pointer()
      .hover(s=>s.bg(t.hover))
      .when(menuItem, el => el.on_mouse_down("left",(_e,cx)=>{cx.stop_propagation();fn(cx);}))
      .when(!menuItem, el => el.on_click((_e,cx)=>{cx.stop_propagation();fn(cx);cx.notify();}))
      .when(Boolean(icon), el=>el.child(glyph(icon)))
      .when(Boolean(label),el=>el.child(div().truncate().child(label)))
      .when(Boolean(detail),el=>el.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(detail)));
    let card = v_flex().id(editing ? "review-editor-card" : "review-menu-card").max_w_full().text_size(fontSize).text_color(t.foreground).gap(3).p(6)
      .bg(t.popover).border_1().border_color(t.border).rounded(6);
    if (editing) {
      const noteIcon = this.draft.id ? "pen" : "file-plus";
      card = card.w(560).max_h_full().gap(8).p(12)
        .child(h_flex().w_full().items_center().gap(8).child(glyph(noteIcon))
          .child(div().flex_1().child(this.draft.id ? "Edit Note" : "Add Note"))
          .child(action("close","",dismiss,false,"close")))
        .child(div().max_h(fontSize*4).overflow_y_scrollbar().text_color(t.muted).child(this.draft.quote))
        .child(div().id("review-comment-field").w_full().cursor_text()
          .on_click((_e,cx)=>{ cx.stop_propagation(); this.input.focus(); })
          .child(Textarea.new(this.input).w_full().h(Math.max(130,Math.min(240,fontSize*10))).px(10).py(6).text_size(fontSize).rounded(4).bg(t.raised)))
        .child(h_flex().w_full().justify_end().gap(6).child(action("save",this.draft.id ? "Save changes" : "Add note",()=>this.finishEdit(),false,noteIcon))
          .when(!this.sending && this.draft.start !== null, el=>el.child(action("send-draft","Send…",()=>this.finishEdit(true),false,"send")))
          .child(action("cancel","Cancel",dismiss,false,"close")));
    } else {
      card = card.w(260);
      if (this.menu.x != null) card = card.absolute().left(this.menu.x).top(this.menu.y);
      const menu = this.menu;
      const targets = menu.sendNotes ? this.targets().filter(readyForReview) : [];
      if (menu.notes.length > 3 || targets.length > 3 || fontSize > 24) card = card.h(180).overflow_y_scrollbar();
      if (menu.sendNotes) {
        card = card.child(div().px(8).text_color(t.muted).child("Send "+menu.sendNotes.length+" to"));
        if (!targets.length) card = card.child(div().px(8).child("No idle agent in this Space."));
        for (const a of targets) card = card.child(action(a.address, recipientName(a), cx=>{
          this.menu = null; this.send(a.address,cx,menu.sendNotes); cx.notify();
        },true,"send",a.address));
      } else if (menu.pickNote) {
        for (const n of menu.notes) card = card.child(action(n.id,"L"+n.line,cx=>{
          menu.sendNotes=[n]; cx.notify();
        },true,"send",n.quote));
      } else {
        if (menu.selected) card = card.child(action("add","Add Note",cx=>this.beginEdit(menu.selected,cx),true,"file-plus"));
        for (const n of menu.notes) card = card.child(action(n.id,"Edit Note",cx=>this.beginEdit(n,cx),true,"pen",
          menu.notes.length > 1 ? "L"+n.line+" · "+n.quote : ""));
        if (!this.sending && menu.notes.length) card = card.child(div().h(1).bg(t.border)).child(action("send","Send",cx=>{
          if (menu.notes.length === 1) menu.sendNotes = [menu.notes[0]];
          else menu.pickNote = true;
          cx.notify();
        },true,"send"));
        if (!this.sending && menu.notes.length && this.notes.length > 1) {
          const count = this.notes.length;
          card = card.child(action("send-all","Send ("+count+")",cx=>{
            if (this.notes.some(n=>n.start===null)) {
              this.menu=null; this.open=true; notify({title:"Check unresolved notes before sending all.",level:"info",timeout:3500});
            } else menu.sendNotes=[...this.notes];
            cx.notify();
          },true,"send"));
        }
      }
    }
    return div().absolute().inset_0().flex().items_center().justify_center()
      .on_key_down((e,cx)=>{if(e.key==="escape"){cx.stop_propagation();dismiss(cx);}})
      .child(card.when(!editing, el=>el.on_mouse_down_out((e,cx)=>{ if (e.button === "left") dismiss(cx); })));
  }
  toolbar() {
    const t = theme();
    const button = (id,label,fn) => div().id("review-"+id).px(6).py(3).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_mouse_down("left",(_e,cx) => { cx.stop_propagation(); fn(cx); cx.notify(); }).child(label);
    let row = h_flex().items_center().gap(5)
      .child(button("list","Review notes ("+this.notes.length+")",()=>{ this.open=!this.open; }));
    if (this.sending) row = row.child(div().child("Sending to " + this.sending + "…"));
    if (this.sendIssue) row = row.child(div().min_w(0).truncate().child(this.sendIssue));
    if (!this.open) return row.h(28).flex_none().px(5).text_size(12);
    let panel = v_flex().flex_none().max_h(230).overflow_y_scrollbar().p(5).gap(4).text_size(12).child(row);
    for (const n of this.notes) panel = panel.child(h_flex().items_center().gap(5)
      .child(div().flex_1().child((n.start === null ? "Check source" : "L"+n.line)+" · "+n.quote+" — "+n.comment))
      .child(button("remove-"+n.id,"Remove",()=>{if (!this.sending) this.notes=this.notes.filter(item=>item!==n);})));
    if (!this.sending && this.notes.length && !this.notes.some(n=>n.start===null)) {
      const targets=this.targets().filter(readyForReview);
      if (!targets.length) panel = panel.child(div().child("No idle agent in this Space."));
      for (const a of targets) panel = panel.child(button("send-"+a.address,
        this.sending ? "Sending…" : "Send "+this.notes.length+" to "+a.space_name+" / "+recipientName(a)+" ("+a.address+")",cx=>this.send(a.address,cx)));
    }
    return panel;
  }
}
