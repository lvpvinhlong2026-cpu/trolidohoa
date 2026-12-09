import katex from 'katex';
import CFB from 'cfb';

/**
 * Dữ liệu đối tượng MathType OLE (Equation.DSMT4) hoàn chỉnh để nhúng vào Word OOXML / DOCX.
 */
export interface MathTypeObjectData {
  /** Nội dung file nhị phân OLE Compound File (word/embeddings/oleObjectX.bin) */
  oleBin: Uint8Array;
  /** Nội dung ảnh vector EMF preview (word/media/imageX.emf) */
  emfBin: Uint8Array;
  /** Chiều rộng hiển thị trong Word (pt) */
  widthPt: number;
  /** Chiều cao hiển thị trong Word (pt) */
  heightPt: number;
  /** Độ dịch chuyển dọc tính bằng half-points (âm = đẩy xuống để thẳng hàng baseline) */
  positionHalfPt: number;
}

// ============================================================================
// 1. HẰNG SỐ NHỊ PHÂN CHUẨN CỦA MATHTYPE OLE (Equation.DSMT4)
// ============================================================================

function base64ToUint8Array(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

const OLE_STREAM_BYTES = base64ToUint8Array('AQAAAggAAAAAAAAAAAAAAAAAAAA=');
const COMPOBJ_STREAM_BYTES = base64ToUint8Array(
  'AQD+/wMKAAD/////A84CAAAAAADAAAAAAAAARhYAAABNYXRoVHlwZSA2LjAgRXF1YXRpb24ADAAAAE1hdGhUeXBlIEVGAA8AAABFcXVhdGlvbi5EU01UNAD0ObJxAAAAAAAAAAAAAAAA'
);
const OBJINFO_STREAM_BYTES = base64ToUint8Array('AAADAAQA');
const EQNOLEFILEHDR_BYTES = base64ToUint8Array('HAAAAAIAIsPAAAAAVADjAFDxVQAAAAAADADjAA==');
const MTEF_PREFIX_BYTES = base64ToUint8Array(
  'BQEABgVEU01UNgAAE1dpbkFsbEJhc2ljQ29kZVBhZ2VzABEFVGltZXMgTmV3IFJvbWFuABEDU3ltYm9sABEFQ291cmllciBOZXcAEQRNVCBFeHRyYQASAAghLyfyXyGPIS9HX0FQ8h8eQVD0FQ9BAPRF9CX0j0JfQQD0EA9DX0EA8h8gpfIKJfSPIfQQD0EA9A9I9Bf0j0EA8hpfRF9F9F9F9F9BDwwBAAEAAQICAgIAAgABAQEAAwABAAQAAA=='
);

const EQUATION_DSMT4_CLSID = '03ce020000000000c000000000000046';

// ============================================================================
// 2. BỘ PHÂN TÍCH XML NHẸ CHO MATHML (CHẠY ĐƯỢC CẢ BROWSER VÀ NODE/BUN)
// ============================================================================

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function parseMathMl(xml: string): XmlNode | null {
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  const tokenRe = /<(\/?)([a-zA-Z0-9_:]+)([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    if (m[4] !== undefined) {
      const txt = decodeXmlEntities(m[4]);
      if (stack.length > 0 && txt) {
        stack[stack.length - 1].text += txt;
      }
      continue;
    }

    const isClose = m[1] === '/';
    const rawTag = m[2].replace(/^.*:/, '');
    const attrStr = m[3] || '';

    if (isClose) {
      if (stack.length > 0) {
        stack.pop();
      }
      continue;
    }

    const selfClosing = /\/\s*$/.test(attrStr);
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      attrs[am[1]] = decodeXmlEntities(am[2] ?? am[3] ?? '');
    }

    const node: XmlNode = { tag: rawTag, attrs, children: [], text: '' };
    if (stack.length === 0) {
      root = node;
    } else {
      stack[stack.length - 1].children.push(node);
    }
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function getSemanticsContent(node: XmlNode): XmlNode {
  if (node.tag === 'math' && node.children.length === 1 && node.children[0].tag === 'semantics') {
    const sem = node.children[0];
    const nonAnnotation = sem.children.filter((c) => c.tag !== 'annotation' && c.tag !== 'annotation-xml');
    if (nonAnnotation.length === 1) return nonAnnotation[0];
    return { tag: 'mrow', attrs: {}, children: nonAnnotation, text: '' };
  }
  if (node.tag === 'semantics') {
    const nonAnnotation = node.children.filter((c) => c.tag !== 'annotation' && c.tag !== 'annotation-xml');
    if (nonAnnotation.length === 1) return nonAnnotation[0];
    return { tag: 'mrow', attrs: {}, children: nonAnnotation, text: '' };
  }
  return node;
}

function getNodePlainText(node: XmlNode): string {
  if (node.children.length === 0) return node.text.trim();
  return node.children.map(getNodePlainText).join('').trim();
}

// ============================================================================
// 3. BIÊN DỊCH MATHML -> MTEF v5 BINARY
// ============================================================================

const MTEF_END = 0x00;
const MTEF_LINE = 0x01;
const MTEF_CHAR = 0x02;
const MTEF_TMPL = 0x03;
const MTEF_MATRIX = 0x05;
const MTEF_EMBELL = 0x06;

const XF_NULL = 0x01;

// Built-in MTEF v5 typeface values (stored as id + 128)
const FN_TEXT = 1 + 128;
const FN_FUNCTION = 2 + 128;
const FN_VARIABLE = 3 + 128;
const FN_LCGREEK = 4 + 128;
const FN_UCGREEK = 5 + 128;
const FN_SYMBOL = 6 + 128;
const FN_VECTOR = 7 + 128;
const FN_NUMBER = 8 + 128;

// MTEF v5 Template Selectors
const TM_ANGLE = 0;
const TM_PAREN = 1;
const TM_BRACE = 2;
const TM_BRACK = 3;
const TM_BAR = 4;
const TM_DBAR = 5;
const TM_FLOOR = 6;
const TM_CEILING = 7;
const TM_ROOT = 10;
const TM_FRACT = 11;
const TM_SUB = 14;
const TM_SUP = 15;
const TM_SUBSUP = 16;
const TM_LIM = 17;
const TM_INTEG = 21;
const TM_SUM = 22;
const TM_PROD = 23;
const TM_COPROD = 24;
const TM_UNION = 25;
const TM_INTER = 26;
const TM_OBAR = 32;
const TM_UBAR = 33;
const TM_HAT = 37;
const TM_VEC = 35;

// Embellishment codes
const EMB_VECTOR = 11;
const EMB_OVER_BAR = 13;
const EMB_HAT = 16;
const EMB_PRIME = 2;

class ByteWriter {
  private buf: number[] = [];

  pushByte(b: number) {
    this.buf.push(b & 0xff);
  }

  pushUint16LE(v: number) {
    this.buf.push(v & 0xff, (v >> 8) & 0xff);
  }

  pushUint32LE(v: number) {
    this.buf.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
  }

  pushBytes(arr: Uint8Array) {
    for (let i = 0; i < arr.length; i++) this.buf.push(arr[i]);
  }

  pushVariation(v: number) {
    if (v >= 0x80) {
      this.pushByte(0x80 | (v & 0x7f));
      this.pushByte((v >> 7) & 0xff);
    } else {
      this.pushByte(v);
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

function classifyCharTypeface(ch: string, tag: string, mathvariant?: string): number {
  const cp = ch.codePointAt(0) ?? 0x20;
  if (mathvariant === 'bold' || mathvariant === 'bold-italic') return FN_VECTOR;
  if (tag === 'mn' || (cp >= 0x30 && cp <= 0x39)) return FN_NUMBER;
  if (tag === 'mtext') return FN_TEXT;
  // Lowercase Greek
  if (cp >= 0x03b1 && cp <= 0x03c9) return FN_LCGREEK;
  // Uppercase Greek
  if (cp >= 0x0391 && cp <= 0x03a9) return FN_UCGREEK;
  // Math operators & symbols
  if (tag === 'mo' || cp > 0x7e || '+-=*/<>()[]{}.,:;!|'.includes(ch)) {
    if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) {
      return FN_FUNCTION;
    }
    return FN_SYMBOL;
  }
  if (tag === 'mi') {
    return FN_VARIABLE;
  }
  return FN_TEXT;
}

function normalizeMathCharCode(ch: string): number {
  // Map common Unicode math operators to standard MTCode (Unicode-compatible in MTEF v5)
  switch (ch) {
    case '\u2212': // minus sign -> ASCII minus/hyphen or keep 0x2212
      return 0x2212;
    case '\u2061': // function application (invisible)
    case '\u2062': // invisible times
    case '\u2063': // invisible separator
      return 0;
    default:
      return ch.codePointAt(0) ?? 0x20;
  }
}

function writeMtefNullLine(w: ByteWriter) {
  w.pushByte(MTEF_LINE);
  w.pushByte(XF_NULL);
}

function writeMtefChar(w: ByteWriter, ch: string, typeface: number) {
  const code = normalizeMathCharCode(ch);
  if (code === 0 || code > 0xffff) return;
  w.pushByte(MTEF_CHAR);
  w.pushByte(0x00); // options = 0 (mtcode follows)
  w.pushByte(typeface);
  w.pushUint16LE(code);
}

function writeMtefText(w: ByteWriter, text: string, tag: string, mathvariant?: string) {
  const isFuncWord = tag === 'mi' && text.length > 1 && /^[a-zA-Z]+$/.test(text);
  for (const ch of text) {
    const tf = isFuncWord ? FN_FUNCTION : classifyCharTypeface(ch, tag, mathvariant);
    writeMtefChar(w, ch, tf);
  }
}

function writeMtefLine(w: ByteWriter, fn: () => void) {
  w.pushByte(MTEF_LINE);
  w.pushByte(0x00);
  fn();
  w.pushByte(MTEF_END);
}

function writeMtefTemplate(
  w: ByteWriter,
  selector: number,
  variation: number,
  slots: Array<(() => void) | null>
) {
  w.pushByte(MTEF_TMPL);
  w.pushByte(0x00); // options
  w.pushByte(selector);
  w.pushVariation(variation);
  w.pushByte(0x00); // template options
  for (const slot of slots) {
    if (slot === null) {
      writeMtefNullLine(w);
    } else {
      writeMtefLine(w, slot);
    }
  }
  w.pushByte(MTEF_END);
}

function getNarySelector(opText: string): number | null {
  if (opText.includes('∫') || opText.includes('∬') || opText.includes('∭') || opText.includes('∮')) {
    return TM_INTEG;
  }
  if (opText.includes('∑')) return TM_SUM;
  if (opText.includes('∏')) return TM_PROD;
  if (opText.includes('∐')) return TM_COPROD;
  if (opText.includes('⋃')) return TM_UNION;
  if (opText.includes('⋂')) return TM_INTER;
  return null;
}

function getFenceSelector(openCh: string, closeCh: string): number | null {
  if (openCh === '(' && closeCh === ')') return TM_PAREN;
  if (openCh === '[' && closeCh === ']') return TM_BRACK;
  if (openCh === '{' && closeCh === '}') return TM_BRACE;
  if (openCh === '|' && closeCh === '|') return TM_BAR;
  if ((openCh === '‖' || openCh === '||') && (closeCh === '‖' || closeCh === '||')) return TM_DBAR;
  if (openCh === '⌊' && closeCh === '⌋') return TM_FLOOR;
  if (openCh === '⌈' && closeCh === '⌉') return TM_CEILING;
  if (openCh === '⟨' && closeCh === '⟩') return TM_ANGLE;
  if (openCh === '{' && closeCh === '') return TM_BRACE;
  return null;
}

function emitMtefNode(w: ByteWriter, node: XmlNode) {
  const n = getSemanticsContent(node);
  const tag = n.tag;

  if (tag === 'math' || tag === 'mrow' || tag === 'mstyle' || tag === 'mpadded' || tag === 'mphantom') {
    // Check if mrow is a fenced expression: <mo>(</mo> ... <mo>)</mo>
    if (
      n.children.length >= 2 &&
      n.children[0].tag === 'mo' &&
      n.children[n.children.length - 1].tag === 'mo'
    ) {
      const openCh = getNodePlainText(n.children[0]);
      const closeCh = getNodePlainText(n.children[n.children.length - 1]);
      const sel = getFenceSelector(openCh, closeCh);
      if (sel !== null && (openCh !== '(' || n.children.length > 2)) {
        // Use fence template when it wraps complex content (or braces/bars)
        const inner = n.children.slice(1, -1);
        const variation = sel === TM_BRACE && closeCh === '' ? 0x01 : 0x00;
        writeMtefTemplate(w, sel, variation, [
          () => {
            for (const child of inner) emitMtefNode(w, child);
          },
        ]);
        return;
      }
    }

    for (let i = 0; i < n.children.length; i++) {
      const child = n.children[i];
      // Check n-ary operator with limits followed by integrand/body
      emitMtefNode(w, child);
    }
    return;
  }

  if (tag === 'mi' || tag === 'mn' || tag === 'mo' || tag === 'mtext') {
    const txt = getNodePlainText(n);
    if (txt) {
      writeMtefText(w, txt, tag, n.attrs.mathvariant);
    }
    return;
  }

  if (tag === 'mspace') {
    writeMtefChar(w, ' ', FN_TEXT);
    return;
  }

  if (tag === 'mfrac') {
    const num = n.children[0];
    const den = n.children[1];
    writeMtefTemplate(w, TM_FRACT, 0x00, [
      num ? () => emitMtefNode(w, num) : null,
      den ? () => emitMtefNode(w, den) : null,
    ]);
    return;
  }

  if (tag === 'msqrt') {
    writeMtefTemplate(w, TM_ROOT, 0x00, [
      () => {
        for (const c of n.children) emitMtefNode(w, c);
      },
      null,
    ]);
    return;
  }

  if (tag === 'mroot') {
    const base = n.children[0];
    const deg = n.children[1];
    writeMtefTemplate(w, TM_ROOT, 0x01, [
      base ? () => emitMtefNode(w, base) : null,
      deg ? () => emitMtefNode(w, deg) : null,
    ]);
    return;
  }

  if (tag === 'msup') {
    const base = n.children[0];
    const sup = n.children[1];
    if (base) emitMtefNode(w, base);
    writeMtefTemplate(w, TM_SUP, 0x00, [
      null,
      sup ? () => emitMtefNode(w, sup) : null,
    ]);
    return;
  }

  if (tag === 'msub') {
    const base = n.children[0];
    const sub = n.children[1];
    if (base) emitMtefNode(w, base);
    writeMtefTemplate(w, TM_SUB, 0x00, [
      sub ? () => emitMtefNode(w, sub) : null,
      null,
    ]);
    return;
  }

  if (tag === 'msubsup') {
    const base = n.children[0];
    const sub = n.children[1];
    const sup = n.children[2];
    const baseText = base ? getNodePlainText(base) : '';
    const narySel = getNarySelector(baseText);
    if (narySel !== null) {
      // Integral / Sum / Product with lower & upper limits
      writeMtefTemplate(w, narySel, 0x03, [
        null, // body
        sub ? () => emitMtefNode(w, sub) : null,
        sup ? () => emitMtefNode(w, sup) : null,
      ]);
      return;
    }
    if (base) emitMtefNode(w, base);
    writeMtefTemplate(w, TM_SUBSUP, 0x00, [
      sub ? () => emitMtefNode(w, sub) : null,
      sup ? () => emitMtefNode(w, sup) : null,
    ]);
    return;
  }

  if (tag === 'munderover' || tag === 'munder' || tag === 'mover') {
    const base = n.children[0];
    const arg1 = n.children[1];
    const arg2 = n.children[2];
    const baseText = base ? getNodePlainText(base) : '';
    const narySel = getNarySelector(baseText);

    if (narySel !== null) {
      if (tag === 'munderover') {
        writeMtefTemplate(w, narySel, 0x03, [
          null,
          arg1 ? () => emitMtefNode(w, arg1) : null,
          arg2 ? () => emitMtefNode(w, arg2) : null,
        ]);
      } else if (tag === 'munder') {
        writeMtefTemplate(w, narySel, 0x01, [
          null,
          arg1 ? () => emitMtefNode(w, arg1) : null,
          null,
        ]);
      } else {
        writeMtefTemplate(w, narySel, 0x02, [
          null,
          null,
          arg1 ? () => emitMtefNode(w, arg1) : null,
        ]);
      }
      return;
    }

    if (tag === 'mover' && arg1) {
      const overTxt = getNodePlainText(arg1);
      if (overTxt === '→' || overTxt === '⃗' || overTxt === '⇀') {
        writeMtefTemplate(w, TM_VEC, 0x01, [base ? () => emitMtefNode(w, base) : null]);
        return;
      }
      if (overTxt === '¯' || overTxt === '―' || overTxt === '−' || overTxt === '_') {
        writeMtefTemplate(w, TM_OBAR, 0x00, [base ? () => emitMtefNode(w, base) : null]);
        return;
      }
      if (overTxt === '^' || overTxt === 'ˆ') {
        writeMtefTemplate(w, TM_HAT, 0x00, [base ? () => emitMtefNode(w, base) : null]);
        return;
      }
    }

    if (tag === 'munder' && arg1) {
      writeMtefTemplate(w, TM_LIM, 0x00, [
        base ? () => emitMtefNode(w, base) : null,
        () => emitMtefNode(w, arg1),
      ]);
      return;
    }

    if (base) emitMtefNode(w, base);
    if (arg1) {
      writeMtefTemplate(w, tag === 'mover' ? TM_SUP : TM_SUB, 0x00, [
        tag === 'mover' ? null : () => emitMtefNode(w, arg1),
        tag === 'mover' ? () => emitMtefNode(w, arg1) : null,
      ]);
    }
    return;
  }

  if (tag === 'mfenced') {
    const openCh = n.attrs.open ?? '(';
    const closeCh = n.attrs.close ?? ')';
    const sel = getFenceSelector(openCh, closeCh) ?? TM_PAREN;
    writeMtefTemplate(w, sel, 0x00, [
      () => {
        n.children.forEach((c, idx) => {
          if (idx > 0) writeMtefChar(w, ',', FN_SYMBOL);
          emitMtefNode(w, c);
        });
      },
    ]);
    return;
  }

  if (tag === 'mtable') {
    const rows = n.children.filter((c) => c.tag === 'mtr' || c.tag === 'mlabeledtr');
    const numRows = rows.length;
    const numCols = rows.reduce((max, r) => Math.max(max, r.children.filter((c) => c.tag === 'mtd').length), 0);
    if (numRows > 0 && numCols > 0) {
      w.pushByte(MTEF_MATRIX);
      w.pushByte(0x00); // options
      w.pushByte(1); // valign = center
      w.pushByte(1); // halign = left
      w.pushByte(1); // vjust = center
      w.pushByte(numRows);
      w.pushByte(numCols);
      // row partition lines (numRows + 1 entries, 2 bits each -> ceil((numRows+1)/4) bytes)
      const rowPartBytes = Math.ceil((numRows + 1) / 4);
      for (let i = 0; i < rowPartBytes; i++) w.pushByte(0);
      const colPartBytes = Math.ceil((numCols + 1) / 4);
      for (let i = 0; i < colPartBytes; i++) w.pushByte(0);

      for (const r of rows) {
        const cells = r.children.filter((c) => c.tag === 'mtd');
        for (let cIdx = 0; cIdx < numCols; cIdx++) {
          const cell = cells[cIdx];
          if (cell) {
            writeMtefLine(w, () => emitMtefNode(w, cell));
          } else {
            writeMtefNullLine(w);
          }
        }
      }
      w.pushByte(MTEF_END);
      return;
    }
  }

  if (tag === 'mtd') {
    for (const c of n.children) emitMtefNode(w, c);
    return;
  }

  // Fallback: emit children or text
  if (n.children.length > 0) {
    for (const c of n.children) emitMtefNode(w, c);
  } else if (n.text.trim()) {
    writeMtefText(w, n.text.trim(), 'mtext');
  }
}

function buildMtefFromMathMl(root: XmlNode): Uint8Array {
  const w = new ByteWriter();
  w.pushBytes(MTEF_PREFIX_BYTES);
  writeMtefLine(w, () => emitMtefNode(w, root));
  w.pushByte(MTEF_END);
  return w.toUint8Array();
}

function buildMathTypeOleBin(mtefBytes: Uint8Array): Uint8Array {
  const eqNative = new Uint8Array(EQNOLEFILEHDR_BYTES.length + mtefBytes.length);
  eqNative.set(EQNOLEFILEHDR_BYTES, 0);
  eqNative.set(mtefBytes, EQNOLEFILEHDR_BYTES.length);
  // Update cbObject (offset 8, uint32 LE) with exact MTEF length
  const dv = new DataView(eqNative.buffer);
  dv.setUint32(8, mtefBytes.length, true);

  const cfb = CFB.utils.cfb_new();
  cfb.FileIndex[0].clsid = EQUATION_DSMT4_CLSID;
  try {
    CFB.utils.cfb_del(cfb, '/\u0001Sh33tJ5');
  } catch {
    // ignore if absent
  }
  CFB.utils.cfb_add(cfb, '/\u0001Ole', OLE_STREAM_BYTES);
  CFB.utils.cfb_add(cfb, '/\u0001CompObj', COMPOBJ_STREAM_BYTES);
  CFB.utils.cfb_add(cfb, '/\u0003ObjInfo', OBJINFO_STREAM_BYTES);
  CFB.utils.cfb_add(cfb, '/Equation Native', eqNative);

  const raw = CFB.write(cfb, { type: 'array' });
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}

// ============================================================================
// 4. BỘ LAYOUT & RENDER ẢNH PREVIEW VECTOR EMF (100% UNICODE, KHÔNG CẦN DOM)
// ============================================================================

interface LayoutBox {
  width: number;  // pt
  ascent: number; // pt (above baseline)
  descent: number; // pt (below baseline)
  draw: (ctx: EmfBuilder, x: number, baselineY: number) => void;
}

const FONT_REGULAR = 0;
const FONT_ITALIC = 1;
const FONT_BOLD = 2;
const FONT_SYMBOL = 3;

class EmfBuilder {
  private records: Uint8Array[] = [];
  private currentFontKey = '';
  private currentPenKey = '';
  private fontHandles = new Map<string, number>();
  private penHandles = new Map<string, number>();
  private nextHandle = 1;
  private scale = 20; // 20 logical units per pt (1 twip = 1/20 pt -> 1440 DPI)

  constructor(private widthPt: number, private heightPt: number) {
    // EMR_SETMAPMODE (17): MM_TEXT = 1
    this.pushRecord(17, (w) => w.pushUint32LE(1));
    // EMR_SETBKMODE (18): TRANSPARENT = 1
    this.pushRecord(18, (w) => w.pushUint32LE(1));
    // EMR_SETTEXTCOLOR (24): Black = 0x00000000
    this.pushRecord(24, (w) => w.pushUint32LE(0));
    // EMR_SETTEXTALIGN (22): TA_LEFT (0) | TA_BASELINE (24) = 24
    this.pushRecord(22, (w) => w.pushUint32LE(24));
  }

  private pushRecord(iType: number, writeBody: (w: ByteWriter) => void) {
    const body = new ByteWriter();
    writeBody(body);
    const bodyBytes = body.toUint8Array();
    const paddedLen = Math.ceil(bodyBytes.length / 4) * 4;
    const totalSize = 8 + paddedLen;

    const rec = new ByteWriter();
    rec.pushUint32LE(iType);
    rec.pushUint32LE(totalSize);
    rec.pushBytes(bodyBytes);
    for (let i = bodyBytes.length; i < paddedLen; i++) rec.pushByte(0);
    this.records.push(rec.toUint8Array());
  }

  private ensureFont(style: number, sizePt: number) {
    const key = `${style}_${sizePt.toFixed(1)}`;
    if (this.currentFontKey === key) return;

    let handle = this.fontHandles.get(key);
    if (!handle) {
      handle = this.nextHandle++;
      this.fontHandles.set(key, handle);
      const heightUnits = -Math.round(sizePt * this.scale);
      const italic = style === FONT_ITALIC ? 1 : 0;
      const weight = style === FONT_BOLD ? 700 : 400;
      const faceName = style === FONT_SYMBOL ? 'Cambria Math' : 'Times New Roman';

      // EMR_EXTCREATEFONTINDIRECTW (82)
      this.pushRecord(82, (w) => {
        w.pushUint32LE(handle!);
        // LOGFONTW (92 bytes):
        w.pushUint32LE(heightUnits >>> 0); // lfHeight
        w.pushUint32LE(0); // lfWidth
        w.pushUint32LE(0); // lfEscapement
        w.pushUint32LE(0); // lfOrientation
        w.pushUint32LE(weight); // lfWeight
        w.pushByte(italic); // lfItalic
        w.pushByte(0); // lfUnderline
        w.pushByte(0); // lfStrikeOut
        w.pushByte(1); // lfCharSet = DEFAULT_CHARSET
        w.pushByte(0); // lfOutPrecision
        w.pushByte(0); // lfClipPrecision
        w.pushByte(0); // lfQuality
        w.pushByte(0); // lfPitchAndFamily
        for (let i = 0; i < 32; i++) {
          const ch = i < faceName.length ? faceName.charCodeAt(i) : 0;
          w.pushUint16LE(ch);
        }
      });
    }

    // EMR_SELECTOBJECT (37)
    this.pushRecord(37, (w) => w.pushUint32LE(handle!));
    this.currentFontKey = key;
  }

  private ensurePen(thicknessPt: number) {
    const px = Math.max(1, Math.round(thicknessPt * this.scale));
    const key = `${px}`;
    if (this.currentPenKey === key) return;

    let handle = this.penHandles.get(key);
    if (!handle) {
      handle = this.nextHandle++;
      this.penHandles.set(key, handle);
      // EMR_CREATEPEN (38): ihPen, lopn.lopnStyle (0=PS_SOLID), lopn.lopnWidth (x,y), lopn.lopnColor
      this.pushRecord(38, (w) => {
        w.pushUint32LE(handle!);
        w.pushUint32LE(0); // PS_SOLID
        w.pushUint32LE(px); // width x
        w.pushUint32LE(0); // width y
        w.pushUint32LE(0); // black
      });
    }

    this.pushRecord(37, (w) => w.pushUint32LE(handle!));
    this.currentPenKey = key;
  }

  drawText(text: string, xPt: number, baselineYPt: number, sizePt: number, style: number) {
    if (!text) return;
    this.ensureFont(style, sizePt);
    const x = Math.round(xPt * this.scale);
    const y = Math.round(baselineYPt * this.scale);
    const utf16Len = text.length;
    const offString = 76; // offset from start of EMR_EXTTEXTOUTW record (header 8 + body 68 = 76)

    // EMR_EXTTEXTOUTW (84)
    this.pushRecord(84, (w) => {
      // rclBounds (16 bytes)
      w.pushUint32LE(0);
      w.pushUint32LE(0);
      w.pushUint32LE(Math.round(this.widthPt * this.scale));
      w.pushUint32LE(Math.round(this.heightPt * this.scale));
      w.pushUint32LE(1); // iGraphicsMode = GM_COMPATIBLE
      // exScale, eyScale (floats = 1.0 -> 0x3f800000)
      w.pushUint32LE(0x3f800000);
      w.pushUint32LE(0x3f800000);
      // EMRTEXT:
      w.pushUint32LE(x >>> 0); // ptlReference.x
      w.pushUint32LE(y >>> 0); // ptlReference.y
      w.pushUint32LE(utf16Len); // nChars
      w.pushUint32LE(offString); // offString
      w.pushUint32LE(0); // fOptions
      // rcl (16 bytes)
      w.pushUint32LE(0);
      w.pushUint32LE(0);
      w.pushUint32LE(0);
      w.pushUint32LE(0);
      w.pushUint32LE(0); // offDx
      // UTF-16LE chars
      for (let i = 0; i < utf16Len; i++) {
        w.pushUint16LE(text.charCodeAt(i));
      }
    });
  }

  drawLine(x1Pt: number, y1Pt: number, x2Pt: number, y2Pt: number, thicknessPt = 0.6) {
    this.ensurePen(thicknessPt);
    const x1 = Math.round(x1Pt * this.scale);
    const y1 = Math.round(y1Pt * this.scale);
    const x2 = Math.round(x2Pt * this.scale);
    const y2 = Math.round(y2Pt * this.scale);

    // EMR_MOVETOEX (27)
    this.pushRecord(27, (w) => {
      w.pushUint32LE(x1 >>> 0);
      w.pushUint32LE(y1 >>> 0);
    });
    // EMR_LINETO (54)
    this.pushRecord(54, (w) => {
      w.pushUint32LE(x2 >>> 0);
      w.pushUint32LE(y2 >>> 0);
    });
  }

  build(): Uint8Array {
    // Cleanup handles
    for (const h of this.fontHandles.values()) {
      this.pushRecord(40, (w) => w.pushUint32LE(h)); // EMR_DELETEOBJECT
    }
    for (const h of this.penHandles.values()) {
      this.pushRecord(40, (w) => w.pushUint32LE(h));
    }
    // EMR_EOF (14)
    this.pushRecord(14, (w) => {
      w.pushUint32LE(0); // nPalEntries
      w.pushUint32LE(16); // offPalEntries
      w.pushUint32LE(20); // nSizeLast
    });

    const headerSize = 108;
    const bodySize = this.records.reduce((s, r) => s + r.length, 0);
    const totalBytes = headerSize + bodySize;
    const totalRecords = 1 + this.records.length;

    const wPx = Math.max(1, Math.round(this.widthPt * this.scale));
    const hPx = Math.max(1, Math.round(this.heightPt * this.scale));
    const wMm01 = Math.max(1, Math.round((this.widthPt / 72) * 2540));
    const hMm01 = Math.max(1, Math.round((this.heightPt / 72) * 2540));

    const hdr = new ByteWriter();
    hdr.pushUint32LE(1); // EMR_HEADER
    hdr.pushUint32LE(headerSize);
    // rclBounds
    hdr.pushUint32LE(0);
    hdr.pushUint32LE(0);
    hdr.pushUint32LE(wPx);
    hdr.pushUint32LE(hPx);
    // rclFrame (0.01 mm)
    hdr.pushUint32LE(0);
    hdr.pushUint32LE(0);
    hdr.pushUint32LE(wMm01);
    hdr.pushUint32LE(hMm01);
    hdr.pushUint32LE(0x464d4520); // " EMF"
    hdr.pushUint32LE(0x00010000); // nVersion
    hdr.pushUint32LE(totalBytes);
    hdr.pushUint32LE(totalRecords);
    hdr.pushUint16LE(this.nextHandle); // nHandles
    hdr.pushUint16LE(0); // sReserved
    hdr.pushUint32LE(0); // nDescription
    hdr.pushUint32LE(0); // offDescription
    hdr.pushUint32LE(0); // nPalEntries
    // szlDevice (1440 x 1440)
    hdr.pushUint32LE(1440);
    hdr.pushUint32LE(1440);
    // szlMillimeters (25.4mm -> 25 x 25)
    hdr.pushUint32LE(25);
    hdr.pushUint32LE(25);
    // cbPixelFormat, offPixelFormat, bOpenGL
    hdr.pushUint32LE(0);
    hdr.pushUint32LE(0);
    hdr.pushUint32LE(0);
    // szlMicrometers (25400 x 25400)
    hdr.pushUint32LE(25400);
    hdr.pushUint32LE(25400);

    const out = new Uint8Array(totalBytes);
    out.set(hdr.toUint8Array(), 0);
    let off = headerSize;
    for (const r of this.records) {
      out.set(r, off);
      off += r.length;
    }
    return out;
  }
}

function estimateCharWidthPt(ch: string, fontSize: number): number {
  if ('ijlrtIf.,:;!\'|()[]{}'.includes(ch)) return fontSize * 0.34;
  if ('mwWM∑∏∫∬∭'.includes(ch)) return fontSize * 0.72;
  if ('+-=<>≤≥≠≈±×·÷→⇒⇔∈∉⊂∪∩'.includes(ch)) return fontSize * 0.62;
  if (ch === ' ') return fontSize * 0.28;
  return fontSize * 0.54;
}

function estimateTextWidthPt(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) w += estimateCharWidthPt(ch, fontSize);
  return w;
}

function layoutMathMlBox(node: XmlNode, fontSize = 12): LayoutBox {
  const n = getSemanticsContent(node);
  const tag = n.tag;

  if (tag === 'math' || tag === 'mrow' || tag === 'mstyle' || tag === 'mpadded' || tag === 'mphantom' || tag === 'mtd') {
    const boxes = n.children.map((c) => layoutMathMlBox(c, fontSize));
    if (boxes.length === 0) {
      return { width: 0, ascent: fontSize * 0.75, descent: fontSize * 0.25, draw: () => {} };
    }
    const width = boxes.reduce((s, b) => s + b.width, 0);
    const ascent = boxes.reduce((m, b) => Math.max(m, b.ascent), fontSize * 0.75);
    const descent = boxes.reduce((m, b) => Math.max(m, b.descent), fontSize * 0.25);
    return {
      width,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        let curX = x;
        for (const b of boxes) {
          b.draw(ctx, curX, baselineY);
          curX += b.width;
        }
      },
    };
  }

  if (tag === 'mi' || tag === 'mn' || tag === 'mo' || tag === 'mtext') {
    const raw = getNodePlainText(n).replace(/[\u2061\u2062\u2063]/g, '');
    if (!raw) {
      return { width: 0, ascent: fontSize * 0.75, descent: fontSize * 0.25, draw: () => {} };
    }
    const pad = tag === 'mo' && raw.length === 1 && '+-=<>≤≥≠≈±×÷→⇒⇔∈∉⊂∪∩'.includes(raw) ? fontSize * 0.22 : 0;
    const textW = estimateTextWidthPt(raw, fontSize);
    const style =
      n.attrs.mathvariant === 'bold'
        ? FONT_BOLD
        : tag === 'mi' && raw.length === 1 && /[a-zA-Z\u03b1-\u03c9]/.test(raw)
        ? FONT_ITALIC
        : tag === 'mo' && /[^\x00-\x7F]/.test(raw)
        ? FONT_SYMBOL
        : FONT_REGULAR;
    return {
      width: textW + pad * 2,
      ascent: fontSize * 0.78,
      descent: fontSize * 0.24,
      draw: (ctx, x, baselineY) => {
        ctx.drawText(raw, x + pad, baselineY, fontSize, style);
      },
    };
  }

  if (tag === 'mspace') {
    return { width: fontSize * 0.3, ascent: fontSize * 0.75, descent: fontSize * 0.25, draw: () => {} };
  }

  if (tag === 'mfrac') {
    const subSize = Math.max(8, fontSize * 0.82);
    const numBox = n.children[0] ? layoutMathMlBox(n.children[0], subSize) : { width: 6, ascent: 8, descent: 2, draw: () => {} };
    const denBox = n.children[1] ? layoutMathMlBox(n.children[1], subSize) : { width: 6, ascent: 8, descent: 2, draw: () => {} };
    const innerW = Math.max(numBox.width, denBox.width) + 4;
    const barOffset = fontSize * 0.28; // above baseline
    const gap = 2;
    const ascent = barOffset + gap + numBox.descent + numBox.ascent;
    const descent = Math.max(fontSize * 0.25, -barOffset + gap + denBox.ascent + denBox.descent);
    return {
      width: innerW + 2,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        const barY = baselineY - barOffset;
        ctx.drawLine(x + 1, barY, x + 1 + innerW, barY, 0.55);
        const numX = x + 1 + (innerW - numBox.width) / 2;
        const denX = x + 1 + (innerW - denBox.width) / 2;
        numBox.draw(ctx, numX, barY - gap - numBox.descent);
        denBox.draw(ctx, denX, barY + gap + denBox.ascent);
      },
    };
  }

  if (tag === 'msqrt' || tag === 'mroot') {
    const innerNode = tag === 'msqrt' ? { tag: 'mrow', attrs: {}, children: n.children, text: '' } : n.children[0];
    const degNode = tag === 'mroot' ? n.children[1] : null;
    const innerBox = innerNode ? layoutMathMlBox(innerNode, fontSize) : { width: 8, ascent: 9, descent: 3, draw: () => {} };
    const degBox = degNode ? layoutMathMlBox(degNode, Math.max(7, fontSize * 0.62)) : null;

    const hookW = fontSize * 0.65;
    const degW = degBox ? Math.max(0, degBox.width - hookW * 0.4) : 0;
    const topPad = 2.5;
    const ascent = innerBox.ascent + topPad;
    const descent = innerBox.descent;
    return {
      width: degW + hookW + innerBox.width + 2,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        const rx = x + degW;
        const topY = baselineY - innerBox.ascent - topPad + 1;
        const botY = baselineY + innerBox.descent - 1;
        const midY = baselineY - fontSize * 0.2;
        if (degBox) {
          degBox.draw(ctx, x, midY - 2);
        }
        ctx.drawLine(rx, midY, rx + hookW * 0.35, botY, 0.55);
        ctx.drawLine(rx + hookW * 0.35, botY, rx + hookW * 0.85, topY, 0.65);
        ctx.drawLine(rx + hookW * 0.85, topY, rx + hookW + innerBox.width + 1, topY, 0.55);
        innerBox.draw(ctx, rx + hookW, baselineY);
      },
    };
  }

  if (tag === 'msup' || tag === 'msub' || tag === 'msubsup') {
    const baseBox = n.children[0] ? layoutMathMlBox(n.children[0], fontSize) : { width: 4, ascent: 9, descent: 2, draw: () => {} };
    const scriptSize = Math.max(7.5, fontSize * 0.68);
    const subBox = tag !== 'msup' && n.children[1] ? layoutMathMlBox(n.children[1], scriptSize) : null;
    const supNode = tag === 'msup' ? n.children[1] : tag === 'msubsup' ? n.children[2] : null;
    const supBox = supNode ? layoutMathMlBox(supNode, scriptSize) : null;

    const scriptW = Math.max(subBox?.width ?? 0, supBox?.width ?? 0);
    const supRaise = fontSize * 0.42;
    const subDrop = fontSize * 0.24;
    const ascent = Math.max(baseBox.ascent, supBox ? supRaise + supBox.ascent : 0);
    const descent = Math.max(baseBox.descent, subBox ? subDrop + subBox.descent : 0);
    return {
      width: baseBox.width + scriptW,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        baseBox.draw(ctx, x, baselineY);
        if (supBox) supBox.draw(ctx, x + baseBox.width, baselineY - supRaise);
        if (subBox) subBox.draw(ctx, x + baseBox.width, baselineY + subDrop);
      },
    };
  }

  if (tag === 'mover' || tag === 'munder' || tag === 'munderover') {
    const baseBox = n.children[0] ? layoutMathMlBox(n.children[0], fontSize) : { width: 6, ascent: 9, descent: 2, draw: () => {} };
    const overText = tag === 'mover' && n.children[1] ? getNodePlainText(n.children[1]) : '';
    if (tag === 'mover' && (overText === '→' || overText === '⃗' || overText === '¯' || overText === '―')) {
      const ascent = baseBox.ascent + 3.5;
      return {
        width: baseBox.width + 1,
        ascent,
        descent: baseBox.descent,
        draw: (ctx, x, baselineY) => {
          baseBox.draw(ctx, x, baselineY);
          const y = baselineY - baseBox.ascent - 1.5;
          ctx.drawLine(x, y, x + baseBox.width, y, 0.55);
          if (overText === '→' || overText === '⃗') {
            ctx.drawLine(x + baseBox.width - 2.5, y - 1.5, x + baseBox.width, y, 0.55);
            ctx.drawLine(x + baseBox.width - 2.5, y + 1.5, x + baseBox.width, y, 0.55);
          }
        },
      };
    }

    const scriptSize = Math.max(7.5, fontSize * 0.68);
    const underBox = tag !== 'mover' && n.children[1] ? layoutMathMlBox(n.children[1], scriptSize) : null;
    const overNode = tag === 'mover' ? n.children[1] : tag === 'munderover' ? n.children[2] : null;
    const overBox = overNode ? layoutMathMlBox(overNode, scriptSize) : null;
    const w = Math.max(baseBox.width, underBox?.width ?? 0, overBox?.width ?? 0);
    const ascent = baseBox.ascent + (overBox ? overBox.ascent + overBox.descent + 1.5 : 0);
    const descent = baseBox.descent + (underBox ? underBox.ascent + underBox.descent + 1.5 : 0);
    return {
      width: w,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        baseBox.draw(ctx, x + (w - baseBox.width) / 2, baselineY);
        if (overBox) {
          overBox.draw(ctx, x + (w - overBox.width) / 2, baselineY - baseBox.ascent - 1.5 - overBox.descent);
        }
        if (underBox) {
          underBox.draw(ctx, x + (w - underBox.width) / 2, baselineY + baseBox.descent + 1.5 + underBox.ascent);
        }
      },
    };
  }

  if (tag === 'mfenced') {
    const openCh = n.attrs.open ?? '(';
    const closeCh = n.attrs.close ?? ')';
    const innerBoxes = n.children.map((c) => layoutMathMlBox(c, fontSize));
    const commaW = fontSize * 0.35;
    const innerW = innerBoxes.reduce((s, b, idx) => s + b.width + (idx > 0 ? commaW : 0), 0);
    const ascent = innerBoxes.reduce((m, b) => Math.max(m, b.ascent), fontSize * 0.75);
    const descent = innerBoxes.reduce((m, b) => Math.max(m, b.descent), fontSize * 0.25);
    const openW = openCh ? fontSize * 0.42 : 0;
    const closeW = closeCh ? fontSize * 0.42 : 0;
    return {
      width: openW + innerW + closeW,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        if (openCh) ctx.drawText(openCh, x, baselineY, fontSize, FONT_REGULAR);
        let curX = x + openW;
        innerBoxes.forEach((b, idx) => {
          if (idx > 0) {
            ctx.drawText(',', curX, baselineY, fontSize, FONT_REGULAR);
            curX += commaW;
          }
          b.draw(ctx, curX, baselineY);
          curX += b.width;
        });
        if (closeCh) ctx.drawText(closeCh, curX, baselineY, fontSize, FONT_REGULAR);
      },
    };
  }

  if (tag === 'mtable') {
    const rows = n.children.filter((c) => c.tag === 'mtr' || c.tag === 'mlabeledtr');
    const cellGrid = rows.map((r) =>
      r.children.filter((c) => c.tag === 'mtd').map((c) => layoutMathMlBox(c, fontSize * 0.92))
    );
    const colCount = cellGrid.reduce((m, r) => Math.max(m, r.length), 0);
    const colWidths = new Array(colCount).fill(0);
    const rowHeights = cellGrid.map((r) => {
      let maxA = fontSize * 0.7;
      let maxD = fontSize * 0.25;
      r.forEach((c, ci) => {
        colWidths[ci] = Math.max(colWidths[ci], c.width);
        maxA = Math.max(maxA, c.ascent);
        maxD = Math.max(maxD, c.descent);
      });
      return { ascent: maxA, descent: maxD };
    });

    const colGap = 6;
    const rowGap = 3;
    const totalW = colWidths.reduce((s, w) => s + w, 0) + Math.max(0, colCount - 1) * colGap;
    const totalH =
      rowHeights.reduce((s, r) => s + r.ascent + r.descent, 0) + Math.max(0, rows.length - 1) * rowGap;
    const ascent = totalH / 2 + fontSize * 0.25;
    const descent = totalH - ascent;

    return {
      width: totalW + 4,
      ascent,
      descent,
      draw: (ctx, x, baselineY) => {
        let curY = baselineY - ascent;
        cellGrid.forEach((r, ri) => {
          const rh = rowHeights[ri];
          const rBaseY = curY + rh.ascent;
          let curX = x + 2;
          r.forEach((c, ci) => {
            c.draw(ctx, curX, rBaseY);
            curX += colWidths[ci] + colGap;
          });
          curY += rh.ascent + rh.descent + rowGap;
        });
      },
    };
  }

  // Fallback
  if (n.children.length > 0) {
    return layoutMathMlBox({ tag: 'mrow', attrs: {}, children: n.children, text: '' }, fontSize);
  }
  const txt = n.text.trim();
  return {
    width: estimateTextWidthPt(txt, fontSize),
    ascent: fontSize * 0.75,
    descent: fontSize * 0.25,
    draw: (ctx, x, baselineY) => ctx.drawText(txt, x, baselineY, fontSize, FONT_REGULAR),
  };
}

function renderMathMlToEmf(root: XmlNode): {
  emfBin: Uint8Array;
  widthPt: number;
  heightPt: number;
  positionHalfPt: number;
} {
  const box = layoutMathMlBox(root, 12);
  const padX = 1.5;
  const padY = 1.0;
  const widthPt = Math.max(8, Number((box.width + padX * 2).toFixed(2)));
  const heightPt = Math.max(12, Number((box.ascent + box.descent + padY * 2).toFixed(2)));
  const descentPt = box.descent + padY;
  // Baseline alignment offset in half-points (negative lowers the inline object)
  const positionHalfPt = -Math.round(descentPt * 2);

  const emf = new EmfBuilder(widthPt, heightPt);
  box.draw(emf, padX, padY + box.ascent);

  return {
    emfBin: emf.build(),
    widthPt,
    heightPt,
    positionHalfPt,
  };
}

// ============================================================================
// 5. API CHÍNH: LATEX -> MATHTYPE OBJECT DATA
// ============================================================================

const mathTypeCache = new Map<string, MathTypeObjectData>();

/**
 * Chuyển đổi một biểu thức LaTeX thành đối tượng MathType OLE (Equation.DSMT4)
 * kèm ảnh preview vector EMF sắc nét.
 */
export function latexToMathTypeObject(latex: string): MathTypeObjectData | null {
  const clean = latex.trim();
  if (!clean) return null;

  const cached = mathTypeCache.get(clean);
  if (cached) return cached;

  try {
    const html = katex.renderToString(clean, {
      output: 'mathml',
      displayMode: false,
      throwOnError: false,
      strict: false,
    });
    const mathMatch = html.match(/<math[\s\S]*?<\/math>/i);
    if (!mathMatch) return null;

    const root = parseMathMl(mathMatch[0]);
    if (!root) return null;

    const mtefBytes = buildMtefFromMathMl(root);
    const oleBin = buildMathTypeOleBin(mtefBytes);
    const { emfBin, widthPt, heightPt, positionHalfPt } = renderMathMlToEmf(root);

    const data: MathTypeObjectData = {
      oleBin,
      emfBin,
      widthPt,
      heightPt,
      positionHalfPt,
    };

    if (mathTypeCache.size > 500) {
      mathTypeCache.clear();
    }
    mathTypeCache.set(clean, data);
    return data;
  } catch {
    return null;
  }
}
