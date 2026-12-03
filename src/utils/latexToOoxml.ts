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

    // Bỏ xmlns:m lặp lại vì đã khai báo trên <w:document>
    omml = omml.replace(/\s+xmlns:m="[^"]*"/g, '');
    return omml;
  } catch {
    return null;
  }
}

/**
 * Tạo gói OOXML (Flat OPC) cho một dòng văn bản có chứa công thức $...$ / $$...$$.
 * Trả về null nếu dòng không có công thức hoặc không chuyển đổi được.
 */
export function buildWordParagraphOoxml(
  line: string,
  options: { underline?: boolean } = {}
): string | null {
  if (!/\$[^$\n]+?\$/.test(line)) {
    return null;
  }

  const parts = line.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  const runs: string[] = [];
  const underlineXml = options.underline ? '<w:u w:val="single"/>' : '';
  const rPr = underlineXml ? `<w:rPr>${underlineXml}</w:rPr>` : '';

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

    runs.push(`<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`);
  }

  if (runs.length === 0) return null;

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
          <w:p>${runs.join('')}</w:p>
        </w:body>
      </w:document>
    </pkg:xmlData>
  </pkg:part>
</pkg:package>`;
}
