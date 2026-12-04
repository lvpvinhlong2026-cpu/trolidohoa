import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import {
  extractEmbeddedImagesFromPdf,
  renderPdfPageToCanvas,
} from './pdfImageExtractor';

export interface ExtractedLessonImage {
  id: string; // e.g. 'image_1', 'image_2'
  tag: string; // e.g. '[HÌNH_1]', '[HÌNH_2]'
  dataUrl: string;
  label: string;
}

export interface ExtractedLessonContent {
  text: string;
  images: ExtractedLessonImage[];
  notice?: string;
}

const MAX_TEXT_CHARS = 18000;
const MAX_IMAGES = 6;

function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Giữ xuống dòng ở các block
  doc.querySelectorAll('p, div, li, h1, h2, h3, h4, tr, br').forEach((el) => {
    el.insertAdjacentText('afterend', '\n');
  });
  return (doc.body.textContent || '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractReadableTextFromBinaryDoc(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const head = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.slice(0, 512)
  );

  // Nhiều file .doc xuất từ web/Word thực chất là HTML hoặc XML
  if (/<html|<body|<w:document/i.test(head)) {
    const full = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return htmlToPlainText(full);
  }

  // Thử trích chuỗi UTF-16LE (đặc trưng Word 97-2003) và UTF-8/ASCII
  const utf16 = new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
  const segments = utf16.match(
    /[\p{L}\p{N}\s.,;:!?()+\-*/=^%$€£°'"“”‘’–—…]{12,}/gu
  );
  if (segments && segments.length > 0) {
    return segments
      .join('\n')
      .replace(/\s{3,}/g, ' ')
      .trim();
  }

  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const asciiSegments = utf8.match(/[A-Za-z0-9\s.,;:!?()+\-*/=^%$]{16,}/g);
  return asciiSegments ? asciiSegments.join('\n').trim() : '';
}

/**
 * Trích xuất văn bản và hình ảnh từ tệp bài học (Ảnh, PDF, .doc, .docx, .txt, .md).
 */
export async function extractLessonFromFile(
  file: File
): Promise<ExtractedLessonContent> {
  const nameLower = file.name.toLowerCase();

  // 1. Tệp ảnh
  if (file.type.startsWith('image/')) {
    const dataUrl = await fileToDataUrl(file);
    return {
      text: '',
      images: dataUrl
        ? [
            {
              id: 'image_1',
              tag: '[HÌNH_1]',
              dataUrl,
              label: file.name || 'Ảnh bài học',
            },
          ]
        : [],
    };
  }

  // 2. Tệp PDF
  if (nameLower.endsWith('.pdf') || file.type === 'application/pdf') {
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: buffer.slice(0) });
    const pdf = await loadingTask.promise;

    const maxPages = Math.min(pdf.numPages, 15);
    const pageTexts: string[] = [];
    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const pageStr = textContent.items
        .map((it: any) => (typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageStr) {
        pageTexts.push(`[Trang ${p}]\n${pageStr}`);
      }
    }

    const images: ExtractedLessonImage[] = [];
    try {
      const embedded = await extractEmbeddedImagesFromPdf(buffer.slice(0));
      for (const img of embedded) {
        if (images.length >= MAX_IMAGES) break;
        if (img.width < 40 || img.height < 40) continue;
        const idx = images.length + 1;
        images.push({
          id: `image_${idx}`,
          tag: `[HÌNH_${idx}]`,
          dataUrl: img.dataUrl,
          label: `Hình ${idx} (PDF trang ${img.pageNumber})`,
        });
      }
    } catch {
      // Fallback sang render trang PDF nếu trích ảnh nhúng lỗi
    }

    // Nếu PDF là bản scan (ít chữ) hoặc chưa có ảnh nhúng, render tối đa 2 trang đầu
    const combinedText = pageTexts.join('\n\n').slice(0, MAX_TEXT_CHARS);
    if (images.length === 0 || combinedText.length < 120) {
      const pagesToRender = Math.min(pdf.numPages, 2);
      for (let p = 1; p <= pagesToRender && images.length < MAX_IMAGES; p++) {
        try {
          const canvas = await renderPdfPageToCanvas(buffer.slice(0), p, 1.8);
          const idx = images.length + 1;
          images.push({
            id: `image_${idx}`,
            tag: `[HÌNH_${idx}]`,
            dataUrl: canvas.toDataURL('image/png'),
            label: `Trang ${p} PDF`,
          });
        } catch {
          // ignore
        }
      }
    }

    return {
      text: combinedText,
      images,
      notice:
        pdf.numPages > maxPages
          ? `Đã đọc ${maxPages}/${pdf.numPages} trang đầu của tệp PDF.`
          : undefined,
    };
  }

  // 3. Tệp Word .docx
  if (
    nameLower.endsWith('.docx') ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const buffer = await file.arrayBuffer();
    const images: ExtractedLessonImage[] = [];

    const mammothAny = mammoth as any;
    const result = await mammothAny.convertToHtml(
      { arrayBuffer: buffer },
      {
        convertImage: mammothAny.images.imgElement(async (image: any) => {
          const base64 = await image.read('base64');
          const contentType = image.contentType || 'image/png';
          const dataUrl = `data:${contentType};base64,${base64}`;
          if (images.length < MAX_IMAGES) {
            const idx = images.length + 1;
            images.push({
              id: `image_${idx}`,
              tag: `[HÌNH_${idx}]`,
              dataUrl,
              label: `Hình ${idx} (Word)`,
            });
          }
          return { src: dataUrl };
        }),
      }
    );

    const text = htmlToPlainText(result.value).slice(0, MAX_TEXT_CHARS);
    return { text, images };
  }

  // 4. Tệp Word cũ .doc
  if (nameLower.endsWith('.doc') || file.type === 'application/msword') {
    const buffer = await file.arrayBuffer();
    const text = extractReadableTextFromBinaryDoc(buffer).slice(
      0,
      MAX_TEXT_CHARS
    );
    return {
      text,
      images: [],
      notice: text
        ? 'Đã đọc nội dung chữ từ tệp .doc (để lấy cả hình ảnh nhúng từ Word, nên lưu tệp sang .docx hoặc .pdf).'
        : 'Tệp .doc định dạng nhị phân cũ không đọc được trực tiếp. Vui lòng lưu sang .docx hoặc .pdf rồi tải lại.',
    };
  }

  // 5. Tệp văn bản thuần (.txt, .md, ...)
  const text = (await file.text()).slice(0, MAX_TEXT_CHARS);
  return { text, images: [] };
}
