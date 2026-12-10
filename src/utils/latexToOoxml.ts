import katex from 'katex';
import { mml2omml } from 'mathml2omml';
import { latexToMathTypeObject, MathTypeObjectData } from './latexToMathType';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Chuyển một biểu thức LaTeX thành chuỗi OMML (<m:oMath>...</m:oMath>) cho Microsoft Word.
 */
export function latexToOmmlFragment(latex: string): string | null {
  try {
    const html = katex.renderToString(latex.trim(), {
      output: 'mathml',
      displayMode: false,
      throwOnError: false,
      strict: false,
    });
    const mathMatch = html.match(/<math[\s\S]*?<\/math>/i);
    if (!mathMatch) return null;

    let omml = mml2omml(mathMatch[0]);
    if (!omml || !/<m:oMath/i.test(omml)) return null;

    omml = omml
      .replace(/\s+xmlns:m="[^"]*"/g, '')
      .replace(/\s+xmlns:w="[^"]*"/g, '')
      .replace(/<m:sty\s+m:val="undefined"\s*\/>/g, '')
      .replace(/\s+[a-zA-Z0-9_:]+="undefined"/g, '')
      .replace(/<w:rPr\s*\/>(?=<m:rPr>)/g, '')
      // Loại bỏ mọi thuộc tính nền xám / highlight quanh thẻ công thức <m:oMath>
      .replace(/<w:shd\b[^>]*\/?>/gi, '')
      .replace(/<w:highlight\b[^>]*\/?>/gi, '')
      .replace(/\s+background-color\s*:\s*[^;"']+;?/gi, '')
      // mathml2omml không tự escape <, >, & bên trong <m:t> và m:val="..." -> làm hỏng XML của Word
      .replace(/<m:t((?:\s[^>]*)?)>([\s\S]*?)<\/m:t>/g, (_m, attrs, inner) => {
        const safeInner = inner
          .replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        return `<m:t${attrs}>${safeInner}</m:t>`;
      })
      .replace(/m:val="([^"]*)"/g, (_m, val) => {
        const safeVal = val
          .replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        return `m:val="${safeVal}"`;
      });
    return omml;
  } catch {
    return null;
  }
}

export type WordFormulaMode = 'mathtype' | 'omml' | 'latex' | 'unicode';

export interface MathTypeAttachment {
  imgRelId: string;
  oleRelId: string;
  imgTarget: string;
  oleTarget: string;
  data: MathTypeObjectData;
}

export interface MathTypeCollector {
  nextRelId: () => string;
  nextObjIndex: () => number;
  attachments: MathTypeAttachment[];
  shapetypeEmitted: boolean;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

const VML_SHAPETYPE_T75 =
  '<v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" path="m@4@5l@4@11@9@11@9@5xe" filled="f" stroked="f">' +
  '<v:stroke joinstyle="miter"/>' +
  '<v:formulas><v:f eqn="if lineDrawn pixelLineWidth 0"/><v:f eqn="sum @0 1 0"/><v:f eqn="sum 0 0 @1"/><v:f eqn="prod @2 1 2"/>' +
  '<v:f eqn="prod @3 21600 pixelWidth"/><v:f eqn="prod @3 21600 pixelHeight"/><v:f eqn="sum @0 0 1"/><v:f eqn="prod @6 1 2"/>' +
  '<v:f eqn="prod @7 21600 pixelWidth"/><v:f eqn="sum @8 21600 0"/><v:f eqn="prod @7 21600 pixelHeight"/><v:f eqn="sum @10 21600 0"/></v:formulas>' +
  '<v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect"/><o:lock v:ext="edit" aspectratio="t"/>' +
  '</v:shapetype>';

export function buildMathTypeObjectRunXml(
  mtData: MathTypeObjectData,
  collector: MathTypeCollector
): string {
  const idx = collector.nextObjIndex();
  const imgRelId = collector.nextRelId();
  const oleRelId = collector.nextRelId();
  const imgTarget = `media/mt_img_${idx}.emf`;
  const oleTarget = `embeddings/mt_ole_${idx}.bin`;

  collector.attachments.push({
    imgRelId,
    oleRelId,
    imgTarget,
    oleTarget,
    data: mtData,
  });

  const shapeId = `_x0000_i${1024 + idx}`;
  const objectId = `_${1500000000 + idx}`;
  const dxaOrig = Math.max(120, Math.round(mtData.widthPt * 20));
  const dyaOrig = Math.max(120, Math.round(mtData.heightPt * 20));
  const includeShapetype = !collector.shapetypeEmitted;
  collector.shapetypeEmitted = true;

  const posXml =
    mtData.positionHalfPt !== 0
      ? `<w:rPr><w:position w:val="${mtData.positionHalfPt}"/></w:rPr>`
      : '';

  return (
    `<w:r>${posXml}` +
    `<w:object w:dxaOrig="${dxaOrig}" w:dyaOrig="${dyaOrig}">` +
    (includeShapetype ? VML_SHAPETYPE_T75 : '') +
    `<v:shape id="${shapeId}" type="#_x0000_t75" style="width:${mtData.widthPt}pt;height:${mtData.heightPt}pt" o:ole="">` +
    `<v:imagedata r:id="${imgRelId}" o:title=""/>` +
    `</v:shape>` +
    `<o:OLEObject Type="Embed" ProgID="Equation.DSMT4" ShapeID="${shapeId}" DrawAspect="Content" ObjectID="${objectId}" r:id="${oleRelId}"/>` +
    `</w:object></w:r>`
  );
}

export interface WordParagraphOoxmlOptions {
  /** Gạch chân nhãn đáp án (vd: A. hoặc a)) */
  underlineLabel?: boolean;
  /** In đậm tiền tố "Câu 1." hoặc nhãn "A." / "a)" */
  boldPrefix?: boolean;
  /** Thụt lề trái (twips, 360 ~ 0.63cm) */
  indentLeftTwips?: number;
  /** Khoảng cách dưới đoạn (twips, 80 ~ 4pt) */
  spaceAfterTwips?: number;
  /** Khoảng cách trên đoạn (twips) */
  spaceBeforeTwips?: number;
  /** Các điểm dừng Tab (twips) để căn cột đáp án A, B, C, D */
  tabStopsTwips?: number[];
  /** Chế độ công thức: 'omml' (mặc định) hoặc 'mathtype' */
  formulaMode?: 'omml' | 'mathtype' | 'latex';
  /** Cỡ chữ mặc định trong Word (12pt hoặc 13pt) */
  fontSizePt?: 12 | 13;
}

export interface WordMultiOptionItem {
  text: string;
  underlineLabel?: boolean;
  boldPrefix?: boolean;
}

const BASE_RPR = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr>';

function makeTextRun(text: string, bold = false, fontSizeHalfPt = 24): string {
  const rPrParts = [
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>',
    `<w:sz w:val="${fontSizeHalfPt}"/>`,
  ];
  if (bold) rPrParts.push('<w:b/>');
  return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

export function buildOoxmlRunsForSegment(
  line: string,
  underlineLabel = false,
  boldPrefix = false,
  formulaMode: 'omml' | 'mathtype' | 'latex' = 'omml',
  mtCollector?: MathTypeCollector,
  fontSizePt: 12 | 13 = 12
): string[] {
  const runs: string[] = [];

  let rest = line;
  let inBold = false;
  let fontSizeHalfPt = fontSizePt * 2;

  // Xử lý tiêu đề Markdown (#, ##, ###) và bullet (*, -)
  const headingMatch = rest.match(/^\s*(#{1,3})\s+(.+)$/);
  if (headingMatch) {
    inBold = true;
    fontSizeHalfPt = headingMatch[1].length === 1 ? fontSizePt * 2 + 2 : fontSizePt * 2;
    rest = headingMatch[2].trim();
  } else if (/^\s*[-*]\s+/.test(rest)) {
    rest = rest.replace(/^\s*[-*]\s+/, '• ');
  }

  // Tách tiền tố "Câu 1." hoặc nhãn "A." / "a)" nếu có để định dạng đẹp
  const prefixMatch = rest.match(/^((?:Câu|Bài)\s+\d+[\.:]?|[A-Da-d][\.\)])(\s*)/);
  if (prefixMatch && (boldPrefix || underlineLabel)) {
    const prefixText = prefixMatch[1];
    const spaceText = prefixMatch[2] || ' ';
    const rPrParts: string[] = [
      '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>',
      `<w:sz w:val="${fontSizeHalfPt}"/>`,
    ];
    if (boldPrefix || inBold) rPrParts.push('<w:b/>');
    if (underlineLabel) rPrParts.push('<w:u w:val="single"/>');
    runs.push(`<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(prefixText)}</w:t></w:r>`);
    if (spaceText) {
      runs.push(makeTextRun(spaceText, inBold, fontSizeHalfPt));
    }
    rest = rest.slice(prefixMatch[0].length);
  }

  const parts = rest.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);

  for (const part of parts) {
    if (!part) continue;

    const isDisplay = part.startsWith('$$') && part.endsWith('$$') && part.length > 4;
    const isInline = !isDisplay && part.startsWith('$') && part.endsWith('$') && part.length > 2;

    if (isDisplay || isInline) {
      const latex = isDisplay ? part.slice(2, -2) : part.slice(1, -1);
      if (formulaMode === 'mathtype' && mtCollector) {
        const mtObj = latexToMathTypeObject(latex);
        if (mtObj) {
          runs.push(buildMathTypeObjectRunXml(mtObj, mtCollector));
          continue;
        }
      }
      if (formulaMode !== 'latex') {
        const omml = latexToOmmlFragment(latex);
        if (omml) {
          runs.push(omml);
          continue;
        }
      }
    }

    if (!isDisplay && !isInline && formulaMode !== 'latex') {
      const bareLatexRe = /(\\\{[^}\n]+\\\}|\\[a-zA-Z]{2,}(?:\{[^{}\n]*\})*)/g;
      if (bareLatexRe.test(part)) {
        bareLatexRe.lastIndex = 0;
        const subParts = part.split(bareLatexRe);
        for (const sub of subParts) {
          if (!sub) continue;
          if (/^(?:\\\{[^}\n]+\\\}|\\[a-zA-Z]{2,}(?:\{[^{}\n]*\})*)$/.test(sub)) {
            const omml = latexToOmmlFragment(sub);
            if (omml) {
              runs.push(omml);
              continue;
            }
          }
          const boldSegments = sub.split(/(\*\*)/g);
          for (const seg of boldSegments) {
            if (!seg) continue;
            if (seg === '**') {
              inBold = !inBold;
              continue;
            }
            runs.push(makeTextRun(seg, inBold, fontSizeHalfPt));
          }
        }
        continue;
      }
    }

    const boldSegments = part.split(/(\*\*)/g);
    for (const seg of boldSegments) {
      if (!seg) continue;
      if (seg === '**') {
        inBold = !inBold;
        continue;
      }
      runs.push(makeTextRun(seg, inBold, fontSizeHalfPt));
    }
  }

  return runs;
}

export function buildParagraphPropertiesXml(options: WordParagraphOoxmlOptions): string {
  const {
    indentLeftTwips = 0,
    spaceAfterTwips = 60,
    spaceBeforeTwips = 0,
    tabStopsTwips = [],
  } = options;

  const pPrParts: string[] = [];
  if (tabStopsTwips.length > 0) {
    const tabsXml = tabStopsTwips
      .map((pos) => `<w:tab w:val="left" w:pos="${pos}"/>`)
      .join('');
    pPrParts.push(`<w:tabs>${tabsXml}</w:tabs>`);
  }
  if (spaceBeforeTwips > 0 || spaceAfterTwips > 0) {
    pPrParts.push(`<w:spacing w:before="${spaceBeforeTwips}" w:after="${spaceAfterTwips}" w:line="276" w:lineRule="auto"/>`);
  }
  if (indentLeftTwips > 0) {
    pPrParts.push(`<w:ind w:left="${indentLeftTwips}"/>`);
  }
  pPrParts.push('<w:jc w:val="left"/>');
  return `<w:pPr>${pPrParts.join('')}</w:pPr>`;
}

function createLocalMathTypeCollector(): MathTypeCollector {
  let relCounter = 1;
  let objCounter = 0;
  return {
    nextRelId: () => `rIdMt${relCounter++}`,
    nextObjIndex: () => ++objCounter,
    attachments: [],
    shapetypeEmitted: false,
  };
}

function wrapParagraphOoxml(
  pPr: string,
  runsXml: string,
  mtCollector?: MathTypeCollector
): string {
  const attachments = mtCollector?.attachments ?? [];
  const docRelsPart =
    attachments.length > 0
      ? `\n  <pkg:part pkg:name="/word/_rels/document.xml.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml">
    <pkg:xmlData>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        ${attachments
          .map(
            (att) =>
              `<Relationship Id="${att.imgRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${att.imgTarget}"/>` +
              `<Relationship Id="${att.oleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="${att.oleTarget}"/>`
          )
          .join('\n        ')}
      </Relationships>
    </pkg:xmlData>
  </pkg:part>`
      : '';

  const binaryParts = attachments
    .map(
      (att) =>
        `\n  <pkg:part pkg:name="/word/${att.imgTarget}" pkg:contentType="image/x-emf" pkg:compression="store">` +
        `\n    <pkg:binaryData>${uint8ToBase64(att.data.emfBin)}</pkg:binaryData>\n  </pkg:part>` +
        `\n  <pkg:part pkg:name="/word/${att.oleTarget}" pkg:contentType="application/vnd.openxmlformats-officedocument.oleObject" pkg:compression="store">` +
        `\n    <pkg:binaryData>${uint8ToBase64(att.data.oleBin)}</pkg:binaryData>\n  </pkg:part>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">
  <pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-officedocument.relationships+xml">
    <pkg:xmlData>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
      </Relationships>
    </pkg:xmlData>
  </pkg:part>${docRelsPart}
  <pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml">
    <pkg:xmlData>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
        <w:body>
          <w:p>${pPr}${runsXml}</w:p>
        </w:body>
      </w:document>
    </pkg:xmlData>
  </pkg:part>${binaryParts}
</pkg:package>`;
}

/**
 * Tạo gói OOXML (Flat OPC) cho một đoạn văn Word (<w:p>), hỗ trợ trộn văn bản thường + công thức OMML ($...$),
 * in đậm "Câu X.", thụt lề và gạch chân gọn nhãn đáp án đúng.
 */
export function buildWordParagraphOoxml(
  line: string,
  options: WordParagraphOoxmlOptions = {}
): string {
  const { underlineLabel = false, boldPrefix = false, formulaMode = 'omml', fontSizePt = 12 } = options;
  const mtCollector = formulaMode === 'mathtype' ? createLocalMathTypeCollector() : undefined;
  const runs = buildOoxmlRunsForSegment(line, underlineLabel, boldPrefix, formulaMode, mtCollector, fontSizePt);
  const pPr = buildParagraphPropertiesXml(options);
  return wrapParagraphOoxml(pPr, runs.join(''), mtCollector);
}

/**
 * Tạo gói OOXML cho một dòng chứa nhiều phương án (2 cột hoặc 4 cột) căn thẳng hàng bằng Tab stops.
 */
export function buildWordMultiOptionParagraphOoxml(
  items: WordMultiOptionItem[],
  options: WordParagraphOoxmlOptions = {}
): string {
  const { formulaMode = 'omml', fontSizePt = 12 } = options;
  const mtCollector = formulaMode === 'mathtype' ? createLocalMathTypeCollector() : undefined;
  const allRuns: string[] = [];
  items.forEach((item, idx) => {
    if (idx > 0) {
      allRuns.push('<w:r><w:tab/></w:r>');
    }
    allRuns.push(
      ...buildOoxmlRunsForSegment(
        item.text,
        Boolean(item.underlineLabel),
        item.boldPrefix ?? true,
        formulaMode,
        mtCollector,
        fontSizePt
      )
    );
  });
  const pPr = buildParagraphPropertiesXml(options);
  return wrapParagraphOoxml(pPr, allRuns.join(''), mtCollector);
}
