export const MAX_TEXT = 1024 * 1024;
export function byteLength(text) {
  let count = 0;
  for (const char of text) { const n = char.codePointAt(0); count += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4; }
  return count;
}
export class TextBuffer {
  constructor(raw) {
    if (typeof raw !== "string") throw new Error("File no longer exists.");
    if (byteLength(raw) > MAX_TEXT) throw new Error("Text editing is limited to 1 MiB; this file was not truncated.");
    if (/[\x00-\x08\x0e-\x1f]/.test(raw)) throw new Error("Binary file — text editing is unavailable.");
    this.bom = raw.startsWith("\ufeff") ? "\ufeff" : "";
    const body = raw.slice(this.bom.length);
    const withoutPairs = body.replaceAll("\r\n", "");
    this.readOnly = withoutPairs.includes("\r") || (body.includes("\r\n") && withoutPairs.includes("\n"));
    this.eol = body.includes("\r\n") ? "\r\n" : "\n";
    this.baseRaw = raw;
    this.text = this.baseText = body.replace(/\r\n?/g, "\n");
  }
  get dirty() { return this.text !== this.baseText; }
  snapshot(convertTo) {
    if (this.readOnly) {
      if (this.dirty) throw new Error("Read-only line endings.");
      if (convertTo === undefined) return { raw:this.baseRaw, text:this.text, expected:this.baseRaw };
    }
    if (convertTo !== undefined && convertTo !== "\n" && convertTo !== "\r\n") throw new Error("Invalid line ending.");
    const raw = this.bom + this.text.replaceAll("\r\n", "\n").replaceAll("\n", convertTo ?? this.eol);
    if (byteLength(raw) > MAX_TEXT) throw new Error("Text exceeds 1 MiB; your edits have not been saved.");
    return { raw, text: this.text, expected: this.baseRaw };
  }
  saved(snapshot) { this.baseRaw = snapshot.raw; this.baseText = snapshot.text; }
}
