import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { agents, spaces, theme, hc } from "herdr";
import { relativePath } from "./paths.js";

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
    this.text = text; this.selected = null;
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
  send(address, cx) {
    if (this.sending || !this.notes.length || this.notes.some(n => n.start === null)) return;
    const agent = this.targets().find(a => a.address === address && a.status === "idle");
    if (!agent) { this.status = "Agent is no longer idle."; cx.notify(); return; }
    const notes = [...this.notes].sort((a,b) => a.start-b.start);
    const path = relativePath(this.info.file,this.info.projectRoot || this.info.root,!this.info.on);
    const message = ["Markdown review: " + path, ...notes.map(n => "Line " + n.line + "\n" +
      n.quote.split("\n").map(line => "> " + line).join("\n") + "\nComment: " + n.comment)].join("\n\n");
    this.sending = true; cx.notify();
    cx.spawn(async cx => {
      try {
        const r = await hc(["send","--if","idle","--",address,message]);
        if (r.code !== 0) throw new Error(r.stderr || r.stdout || "Send failed");
        this.notes = this.notes.filter(n => !notes.includes(n));
        this.status = "Sent to " + address;
      } catch (e) { this.status = String(e.message || e); }
      finally { this.sending = false; if (!this.closed) cx.notify(); }
    });
  }
  toolbar() {
    const t = theme();
    const button = (id,label,fn) => div().id("review-"+id).px(6).py(3).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_mouse_down("left",(_e,cx) => { cx.stop_propagation(); fn(cx); cx.notify(); }).child(label);
    const hasDetails = this.draft || this.notes.length || this.status;
    let row = h_flex().items_center().gap(5)
      .child(button("list","Review notes ("+this.notes.length+")",()=>{ this.open=!this.open; }));
    if (this.selected && !this.draft) row = row.child(button("add","+ Note",cx=>{
      if (!this.selected) return;
      this.draft = {...this.selected}; this.open=true;
      this.input ||= InputState.new({placeholder:"Review comment"});
      this.input.set_value(""); this.input.focus();
    }));
    if (!this.open || !hasDetails) return row.h(28).flex_none().px(5).text_size(12);
    let panel = v_flex().flex_none().max_h(230).overflow_y_scrollbar().p(5).gap(4).text_size(12).child(row);
    if (this.draft) panel = panel.child(v_flex().gap(3).child(div().truncate().child(this.draft.quote))
      .child(Input.new(this.input).h(28).bg(t.raised))
      .child(h_flex().child(button("save","Add note",()=>{
        const comment=this.input.value().trim();
        if (comment) { this.notes.push({...this.draft,id:++this.seq,comment}); this.draft=null; this.status=""; }
      })).child(button("cancel","Cancel",()=>{this.draft=null;}))));
    for (const n of this.notes) panel = panel.child(h_flex().items_center().gap(5)
      .child(div().flex_1().child((n.start === null ? "Check source" : "L"+n.line)+" · "+n.quote+" — "+n.comment))
      .child(button("remove-"+n.id,"Remove",()=>{if (!this.sending) this.notes=this.notes.filter(item=>item!==n);})));
    if (this.notes.length && !this.notes.some(n=>n.start===null)) {
      const targets=this.targets().filter(a=>a.status==="idle");
      if (!targets.length) panel = panel.child(div().child("No idle agent in this Space."));
      for (const a of targets) panel = panel.child(button("send-"+a.address,
        this.sending ? "Sending…" : "Send "+this.notes.length+" to "+a.space_name+" / "+a.tab_name+" ("+a.address+")",cx=>this.send(a.address,cx)));
    }
    if (this.status) panel = panel.child(div().child(this.status));
    return panel;
  }
}
