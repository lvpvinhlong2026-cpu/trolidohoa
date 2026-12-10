import JSZip from 'jszip';
import {
  buildOoxmlRunsForSegment,
  buildParagraphPropertiesXml,
  MathTypeCollector,
  WordFormulaMode,
} from './latexToOoxml';
import { convertLatexToUnicode } from './examTools';
import {
  renderParabolicArchAsset,
  stripRedundantMarkdownBbt,
} from './aiVisualRenderer';
import {
  blobToBase64,
  InsertAiContentOptions,
  layoutMcqOptions,
  parseOptionMarker,
  svgMarkupToPngBase64,
  tryConsumeFourMcqOptions,
} from '../word-addin/officeBridge';

interface PngAttachment {
  relId: string;
  target: string; // e.g. media/fig_1.png
  bytes: Uint8Array;
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function getPngDimensions(pngBytes: Uint8Array): { widthPx: number; heightPx: number } {
  if (
    pngBytes.length >= 24 &&
    pngBytes[0] === 0x89 &&
    pngBytes[1] === 0x50 &&
    pngBytes[2] === 0x4e &&
    pngBytes[3] === 0x47
  ) {
    const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
    const widthPx = dv.getUint32(16, false);
    const heightPx = dv.getUint32(20, false);
    if (widthPx > 0 && heightPx > 0) return { widthPx, heightPx };
  }
  return { widthPx: 600, heightPx: 400 };
}

function buildInlinePictureParagraphXml(
  relId: string,
  docPrId: number,
  pngBytes: Uint8Array,
  widthCm: number
): string {
  const { widthPx, heightPx } = getPngDimensions(pngBytes);
  const cx = Math.round((widthCm > 0 ? widthCm : 7) * 360000);
  const cy = Math.round((cx * heightPx) / Math.max(1, widthPx));

  return (
    `<w:p><w:pPr><w:spacing w:before="80" w:after="120"/><w:jc w:val="center"/></w:pPr>` +
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="Picture ${docPrId}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="Picture ${docPrId}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r></w:p>`
  );
}

/**
 * Tạo file Word (.docx) hoàn chỉnh từ nội dung đề thi AI, hỗ trợ công thức MathType (Equation.DSMT4),
 * Word Equation (OMML), LaTeX hoặc Unicode cùng hình vẽ minh họa 300 DPI.
 */
export async function exportExamToDocxBlob(
  rawContent: string,
  options: Omit<InsertAiContentOptions, 'formulaMode'> & { formulaMode: WordFormulaMode }
): Promise<Blob> {
  const {
    formulaMode,
    underlineCorrect,
    autoDrawGraphs,
    widthCm = 7,
    fontSizePt = 12,
    renderVisualBlob,
    uploadedImages = [],
  } = options;

  const uploadedImageMap = new Map<string, string>(
    uploadedImages.map((img) => [img.id.toLowerCase(), img.dataUrl])
  );

  const svgBlocks: string[] = [];
  const sanitizedContent = autoDrawGraphs ? stripRedundantMarkdownBbt(rawContent) : rawContent;
  const withSvgPlaceholders = sanitizedContent
    .replace(/\r\n/g, '\n')
    .replace(/\[(?:VẼ_HÌNH|VE_HINH|DRAW_GEOMETRY|SVG)\s*[:\]]\s*(<svg[\s\S]*?<\/svg>)\s*\]?/gi, (_m, svgCode) => {
      const idx = svgBlocks.length;
      svgBlocks.push(svgCode);
      return `\n[SVG_HÌNH_${idx}]\n`;
    });

  const preprocessed = withSvgPlaceholders
    .replace(/([^\n])\s*(\*?[A-D]\.\s+)/g, '$1\n$2')
    .replace(/([^\n])\s*(\*?[a-d]\)\s+)/g, '$1\n$2');

  const lines = preprocessed
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.trim() !== '' || (idx > 0 && arr[idx - 1].trim() !== ''));

  let relCounter = 1;
  let objCounter = 0;
  let picCounter = 0;
  const mtCollector: MathTypeCollector = {
    nextRelId: () => `rId${relCounter++}`,
    nextObjIndex: () => ++objCounter,
    attachments: [],
    shapetypeEmitted: false,
  };
  const pngAttachments: PngAttachment[] = [];
  const paragraphsXml: string[] = [];

  const ooxmlFormulaMode: 'omml' | 'mathtype' | 'latex' =
    formulaMode === 'mathtype'
      ? 'mathtype'
      : formulaMode === 'omml'
      ? 'omml'
      : 'latex';

  const appendPngParagraph = (base64: string) => {
    const cleanB64 = base64.includes(',') ? base64.split(',')[1] : base64;
    const bytes = base64ToBytes(cleanB64);
    const picId = ++picCounter;
    const relId = `rId${relCounter++}`;
    const target = `media/fig_${picId}.png`;
    pngAttachments.push({ relId, target, bytes });
    paragraphsXml.push(buildInlinePictureParagraphXml(relId, picId, bytes, widthCm));
  };

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (!line.trim()) continue;

    // 1. Uploaded image tag
    const uploadedImgMatch = line.match(/^\s*\[(?:HÌNH|HINH|IMAGE)[_\s]+(\d+)\]\s*$/i);
    if (uploadedImgMatch) {
      const dataUrl = uploadedImageMap.get(`image_${uploadedImgMatch[1]}`);
      if (dataUrl) appendPngParagraph(dataUrl);
      continue;
    }

    // 2. Inline SVG block
    const svgMatch = line.match(/^\s*\[SVG_HÌNH_(\d+)\]\s*$/i);
    if (svgMatch) {
      const svgCode = svgBlocks[Number(svgMatch[1])];
      if (svgCode) {
        const b64 = await svgMarkupToPngBase64(svgCode);
        if (b64) appendPngParagraph(b64);
      }
      continue;
    }

    // 3. Parabolic arch tag
    const archMatch = line.match(
      /^\s*\[(?:VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:\s*([^\]]+)\]\s*$/i
    );
    if (archMatch) {
      if (autoDrawGraphs) {
        try {
          const asset = await renderParabolicArchAsset(archMatch[1].trim());
          if (asset?.blob) appendPngParagraph(await blobToBase64(asset.blob));
        } catch {
          // ignore
        }
      }
      continue;
    }

    // 4. Graph / BBT tag
    const visualMatch = line.match(
      /^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT)\s*:\s*([^\]]+)\]\s*$/i
    );
    if (visualMatch) {
      if (autoDrawGraphs && renderVisualBlob) {
        const isBbt = /^\s*\[(?:VẼ_BBT|VE_BBT|BBT)/i.test(line);
        try {
          const blob = await renderVisualBlob(isBbt ? 'bbt' : 'graph', visualMatch[1].trim());
          if (blob) appendPngParagraph(await blobToBase64(blob));
        } catch {
          // ignore
        }
      }
      continue;
    }

    // 5. 4 MCQ options A, B, C, D
    const fourOptions = tryConsumeFourMcqOptions(lines, i);
    if (fourOptions) {
      const { rows, tabStopsTwips } = layoutMcqOptions(fourOptions);
      for (const row of rows) {
        const allRuns: string[] = [];
        row.forEach((opt, idx) => {
          if (idx > 0) allRuns.push('<w:r><w:tab/></w:r>');
          const text = formulaMode === 'unicode' ? convertLatexToUnicode(opt.line) : opt.line;
          allRuns.push(
            ...buildOoxmlRunsForSegment(
              text,
              opt.isCorrect && underlineCorrect,
              true,
              ooxmlFormulaMode,
              mtCollector,
              fontSizePt
            )
          );
        });
        const pPr = buildParagraphPropertiesXml({
          indentLeftTwips: 280,
          spaceAfterTwips: 40,
          tabStopsTwips,
        });
        paragraphsXml.push(`<w:p>${pPr}${allRuns.join('')}</w:p>`);
      }
      i += 3;
      continue;
    }

    // 6. Standard paragraph
    const parsedLine = parseOptionMarker(line);
    line = parsedLine.line;
    const isCorrectLine = parsedLine.isCorrect;
    const isQuestionHeader = /^(?:Câu|Bài)\s+\d+[\.:]?/i.test(line);
    const isOptionLine = /^[A-Da-d][\.\)]\s+/.test(line);
    const isDottedLine = /^\.{10,}$/.test(line.trim());

    const finalLine = formulaMode === 'unicode' ? convertLatexToUnicode(line) : line;
    const runs = buildOoxmlRunsForSegment(
      finalLine,
      isCorrectLine && underlineCorrect,
      isQuestionHeader || isOptionLine,
      ooxmlFormulaMode,
      mtCollector,
      fontSizePt
    );
    const pPr = buildParagraphPropertiesXml({
      indentLeftTwips: isOptionLine ? 280 : 0,
      spaceBeforeTwips: isQuestionHeader && paragraphsXml.length > 0 ? 120 : isDottedLine ? 20 : 0,
      spaceAfterTwips: isOptionLine ? 40 : isDottedLine ? 80 : 60,
    });
    paragraphsXml.push(`<w:p>${pPr}${runs.join('')}</w:p>`);
  }

  // Assemble DOCX ZIP archive
  const zip = new JSZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="emf" ContentType="image/x-emf"/>
  <Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsItems = [
    ...mtCollector.attachments.map(
      (att) =>
        `  <Relationship Id="${att.imgRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${att.imgTarget}"/>\n` +
        `  <Relationship Id="${att.oleRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="${att.oleTarget}"/>`
    ),
    ...pngAttachments.map(
      (att) =>
        `  <Relationship Id="${att.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${att.target}"/>`
    ),
  ];

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${docRelsItems.join('\n')}
</Relationships>`;

  const cleanedParagraphs = paragraphsXml
    .join('\n    ')
    .replace(/<w:shd\b[^>]*\/?>/gi, '')
    .replace(/<w:highlight\b[^>]*\/?>/gi, '');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
  <w:body>
    ${cleanedParagraphs}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/document.xml', documentXml);

  for (const att of mtCollector.attachments) {
    zip.file(`word/${att.imgTarget}`, att.data.emfBin);
    zip.file(`word/${att.oleTarget}`, att.data.oleBin);
  }
  for (const att of pngAttachments) {
    zip.file(`word/${att.target}`, att.bytes);
  }

  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}
