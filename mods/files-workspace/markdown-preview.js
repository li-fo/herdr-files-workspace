import ReviewNotes from "./review-notes.js";
import { div, image } from "gpui-kit";
import { v_flex, TextView } from "gpui-base";
import { theme, settings, notify, appHome } from "herdr";
import { diagramView } from "./diagram-view.js";
import { PreviewSession } from "./preview-session.js";
import { renderPreviewFiles } from "./preview-files.js";

import { openFile } from "./file-tabs.js";
import { markdownFilePath } from "./paths.js";

export default class MarkdownPreview {
  constructor(info) { this.info = info; this.review = new ReviewNotes(info); this.session = new PreviewSession((items, colors) => renderPreviewFiles(items, colors, info)); }
  openLink(href, cx) {
    if (/^(?:https?:|mailto:)/i.test(href) || href.startsWith("//")) {
      cx.open_url(href.startsWith("//") ? "https:" + href : href);
      return;
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href)) return;
    cx.spawn(async () => {
      try {
        const file = markdownFilePath(this.info.file, href);
        if (file) await openFile({...this.info, file, preview:true});
      } catch (error) {
        notify({title:"Cannot open Markdown link",body:String(error.message || error),level:"error"});
      }
    });
  }
  prepare(text, cx) {
    const t = theme();
    const colors = { "--pele-bg": t.background, "--pele-fg": t.foreground, "--pele-muted": t.muted,
      "--pele-line": t.foreground, "--pele-surface": t.surface, "--pele-surface-alt": t.raised,
      "--pele-border": t.border, "--pele-accent": t.accent };
    cx.spawn(async cx => {
      this.review.update(text);
      await this.session.update(text, colors);
      if (!this.session.closed) cx.notify();
    });
  }
  close() { this.review.close(); return this.session.close(); }
  render(fontSize = 14) {
    const t = theme(), { blocks, revision, error } = this.session;
    if (this.reviewSupported === undefined) {
      const probe = TextView.markdown("review-probe", "");
      this.reviewSupported = typeof probe.on_selection_change === "function" && typeof probe.highlight_range === "function";
    }
    const supported = this.reviewSupported;
    const body = v_flex().id("markdown-preview").flex_1().min_h(0).overflow_y_scrollbar().p(18).gap(12)
      .on_size_change((size, cx) => { const width = Math.max(100, size.width / (settings().zoom || 1) - 36); if (width !== this.width) { this.width = width; cx.notify(); } })
      .children(blocks.map((block, i) => {
        if (block.kind === "markdown") {
          let view = TextView.markdown(`preview-text-${revision}-${i}`, block.text).selectable(true);
          if (typeof view.on_link_click === "function") view = view.on_link_click((href,cx)=>this.openLink(href,cx));
          return div().flex_none().text_size(fontSize)
            .when(supported, el => el.on_mouse_down("right", () => { this.pendingMenu = this.review.contextFor(block); }))
            .child(supported ? this.review.decorate(view, block, revision, () => this.session.revision) : view);
        }
        const result = block.diagram;
        if (block.kind === "image") {
          const label = block.alt || block.src;
          if (!result?.file) return div().flex_none().text_color(t.muted)
            .child(label + " · " + (result?.error || error || "Loading image…"));
          const room = this.width || 900;
          const requested = block.percent ? room * block.width / 100 : block.width;
          const width = Math.min(room, requested > 0 ? requested : result.width);
          const path = result.file.replaceAll("\\", "/").slice(appHome().length + 1);
          return div().id("preview-image-" + i).flex_none().tooltip(label)
            .child(image(path).w(width).h(width * result.height / result.width));
        }
        if (result?.file) return diagramView(block, `diagram-${revision}-${i}`, this.width || 900);
        return v_flex().flex_none().gap(6).p(12).bg(t.surface)
          .child(div().text_color(t.muted).child(result?.error || error || "Rendering Mermaid…"))
          .when(Boolean(result?.error || error), el => el.child(TextView.markdown(`diagram-error-${i}`, "```text\n" + block.text + "\n```")));
      }));
    if (!supported) return body;
    const review = this.review;
    return v_flex().id("review-preview").relative().flex_1().min_h(0)
      .on_mouse_down("right",(e,cx)=>{
        const menu = this.pendingMenu; this.pendingMenu = null;
        if (!menu || review.draft || (!menu.selected && !menu.notes.length)) return;
        const zoom = settings().zoom || 1;
        const point = e.local_position || {x:0,y:0};
        const x = point.x / zoom, y = point.y / zoom;
        review.menu = {...menu, x:Math.max(0,Math.min(x,this.width-260)),
          y:Math.max(0,Math.min(y,(this.height || y+180)-180))};
        cx.stop_propagation(); cx.notify();
      })
      .on_size_change(size=>{this.height=size.height/(settings().zoom || 1);})
      .when(review.notes.length > 0, el=>el.child(review.toolbar())).child(body)
      .when(Boolean(review.menu || review.draft),el=>el.child(review.layer(fontSize)));
  }
}
