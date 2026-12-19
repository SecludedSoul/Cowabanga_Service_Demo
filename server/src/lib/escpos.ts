/**
 * Minimal ESC/POS builder for 80 mm thermal printers (48 characters per line in font A), plain text only.
 * Everything printed is English (owner decision 2026-12-19). Characters outside printable ASCII are replaced with "?"
 * because the printer has no Thai code page set; a Thai line note therefore prints as question marks.
 */
export const LINE_WIDTH = 48;

const ESC = 0x1b;
const GS = 0x1d;

/** Keep printable ASCII only (Thai or emoji typed into a note would otherwise print as garbage). */
export function asciiOnly(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '?');
}

/** "left ........ right" on one line of `width` characters (at least one space between). */
export function leftRight(left: string, right: string, width = LINE_WIDTH): string {
  const gap = Math.max(1, width - left.length - right.length);
  return left + ' '.repeat(gap) + right;
}

/** Word-wrap to `width`; a single word longer than the width is cut. */
export function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (let word of words) {
    while (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ' ' + word;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

export class EscPos {
  private chunks: number[] = [];

  constructor() {
    this.raw(ESC, 0x40); // initialise
    this.raw(ESC, 0x74, 0x00); // code page 0 (PC437): plain ASCII
  }

  raw(...bytes: number[]) {
    this.chunks.push(...bytes);
    return this;
  }

  text(s: string) {
    for (const ch of asciiOnly(s)) this.chunks.push(ch.charCodeAt(0));
    return this;
  }

  line(s = '') {
    return this.text(s).raw(0x0a);
  }

  lines(rows: string[]) {
    rows.forEach((r) => this.line(r));
    return this;
  }

  align(a: 'left' | 'center' | 'right') {
    return this.raw(ESC, 0x61, a === 'left' ? 0 : a === 'center' ? 1 : 2);
  }

  bold(on: boolean) {
    return this.raw(ESC, 0x45, on ? 1 : 0);
  }

  /** Character size: 1 or 2 times wide / tall. A double-wide line holds only 24 characters. */
  size(wide: 1 | 2, tall: 1 | 2) {
    return this.raw(GS, 0x21, ((wide - 1) << 4) | (tall - 1));
  }

  rule(ch = '-') {
    return this.line(ch.repeat(LINE_WIDTH));
  }

  /** Feed a few lines and cut (partial cut). This printer beeps on every cut ("Cutter with Alarm"). */
  cut(feedLines = 4) {
    return this.raw(ESC, 0x64, feedLines).raw(GS, 0x56, 0x42, 0x00);
  }

  bytes(): Buffer {
    return Buffer.from(this.chunks);
  }
}
