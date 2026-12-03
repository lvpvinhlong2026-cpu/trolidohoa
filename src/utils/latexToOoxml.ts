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

    omml = omml.replace(/\s+xmlns:m="[^"]*"/g, '');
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
}

/**
 * Tạo gói OOXML (Flat OPC) cho một đoạn văn Word (<w:p>), hỗ trợ trộn văn bản thường + công thức OMML ($...$),
 * in đậm "Câu X.", thụt lề và gạch chân gọn nhãn đáp án đúng.
 */
export function buildWordParagraphOoxml(
  line: string,
  options: WordParagraphOoxmlOptions = {}
): string {
  const {
    underlineLabel = false,
    boldPrefix = false,
    indentLeftTwips = 0,
    spaceAfterTwips = 60,
    spaceBeforeTwips = 0,
  } = options;

  const runs: string[] = [];

  // Tách tiền tố "Câu 1." hoặc nhãn "A." / "a)" nếu có để định dạng đẹp
  let rest = line;
  const prefixMatch = rest.match(/^((?:Câu|Bài)\s+\d+[\.:]?|[A-Da-d][\.\)])(\s*)/);
  if (prefixMatch && (boldPrefix || underlineLabel)) {
    const prefixText = prefixMatch[1];
    const spaceText = prefixMatch[2] || ' ';
    const rPrParts: string[] = ['<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>', '<w:sz w:val="24"/>'];
    if (boldPrefix) rPrParts.push('<w:b/>');
    if (underlineLabel) rPrParts.push('<w:u w:val="single"/>');
    runs.push(`<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(prefixText)}</w:t></w:r>`);
    if (spaceText) {
      runs.push(`<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${escapeXml(spaceText)}</w:t></w:r>`);
    }
    rest = rest.slice(prefixMatch[0].length);
  }

  const parts = rest.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  const baseRPr = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr>';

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

    runs.push(`<w:r>${baseRPr}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`);
  }

  const pPrParts: string[] = [];
  if (spaceBeforeTwips > 0 || spaceAfterTwips > 0) {
    pPrParts.push(`<w:spacing w:before="${spaceBeforeTwips}" w:after="${spaceAfterTwips}" w:line="276" w:lineRule="auto"/>`);
  }
  if (indentLeftTwips > 0) {
    pPrParts.push(`<w:ind w:left="${indentLeftTwips}"/>`);
  }
  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join('')}</w:pPr>` : '';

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
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
        <w:body>
          <w:p>${pPr}${runs.join('')}</w:p>
        </w:body>
      </w:document>
    </pkg:xmlData>
  </pkg:part>
</pkg:package>`;
}
