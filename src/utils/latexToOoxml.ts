import katex from 'katex';
import { mml2omml } from 'mathml2omml';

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
      .replace(/<w:rPr\s*\/>(?=<m:rPr>)/g, '');
    return omml;
  } catch {
    return null;
  }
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

function buildOoxmlRunsForSegment(
  line: string,
  underlineLabel = false,
  boldPrefix = false
): string[] {
  const runs: string[] = [];

  let rest = line;
  let inBold = false;
  let fontSizeHalfPt = 24;

  // Xử lý tiêu đề Markdown (#, ##, ###) và bullet (*, -)
  const headingMatch = rest.match(/^\s*(#{1,3})\s+(.+)$/);
  if (headingMatch) {
    inBold = true;
    fontSizeHalfPt = headingMatch[1].length === 1 ? 26 : 24;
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
      const omml = latexToOmmlFragment(latex);
      if (omml) {
        runs.push(omml);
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

function buildParagraphPropertiesXml(options: WordParagraphOoxmlOptions): string {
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

function wrapParagraphOoxml(pPr: string, runsXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">
  <pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml">
    <pkg:xmlData>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
      </Relationships>
    </pkg:xmlData>
  </pkg:part>
  <pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml">
    <pkg:xmlData>
      <w:document xmlns:w="http://schemas.microsoft.com/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
        <w:body>
          <w:p>${pPr}${runsXml}</w:p>
        </w:body>
      </w:document>
    </pkg:xmlData>
  </pkg:part>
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
  const { underlineLabel = false, boldPrefix = false } = options;
  const runs = buildOoxmlRunsForSegment(line, underlineLabel, boldPrefix);
  const pPr = buildParagraphPropertiesXml(options);
  return wrapParagraphOoxml(pPr, runs.join(''));
}

/**
 * Tạo gói OOXML cho một dòng chứa nhiều phương án (2 cột hoặc 4 cột) căn thẳng hàng bằng Tab stops.
 */
export function buildWordMultiOptionParagraphOoxml(
  items: WordMultiOptionItem[],
  options: WordParagraphOoxmlOptions = {}
): string {
  const allRuns: string[] = [];
  items.forEach((item, idx) => {
    if (idx > 0) {
      allRuns.push('<w:r><w:tab/></w:r>');
    }
    allRuns.push(
      ...buildOoxmlRunsForSegment(
        item.text,
        Boolean(item.underlineLabel),
        item.boldPrefix ?? true
      )
    );
  });
  const pPr = buildParagraphPropertiesXml(options);
  return wrapParagraphOoxml(pPr, allRuns.join(''));
}
