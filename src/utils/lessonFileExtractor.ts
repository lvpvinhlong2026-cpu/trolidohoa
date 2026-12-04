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

    // Render tối đa 3 trang đầu của PDF (scale 2.0) để AI nhìn thấy cả đồ thị vector trong SGK và tự cắt hình cần thiết
    const combinedText = pageTexts.join('\n\n').slice(0, MAX_TEXT_CHARS);
    const pagesToRender = Math.min(pdf.numPages, 3);
    const pageImages: ExtractedLessonImage[] = [];
    for (let p = 1; p <= pagesToRender; p++) {
      try {
        const canvas = await renderPdfPageToCanvas(buffer.slice(0), p, 2.0);
        const idx = pageImages.length + 1;
        pageImages.push({
          id: `image_${idx}`,
          tag: `[HÌNH_${idx}]`,
          dataUrl: canvas.toDataURL('image/png'),
          label: `Trang ${p} PDF`,
        });
      } catch {
        // ignore
      }
    }

    // Nếu render trang thành công thì ưu tiên dùng trang PDF (giữ nguyên bố cục đồ thị + chú thích SGK để AI tự cắt);
    // chỉ dùng ảnh nhúng rời nếu không render được trang.
    if (pageImages.length > 0) {
      images.splice(0, images.length, ...pageImages);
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

/**
 * Cắt một vùng ảnh theo tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] trong thang 0..1000.
 */
export function cropImageByNormalizedBox(
  dataUrl: string,
  box: [number, number, number, number]
): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const [rawYmin, rawXmin, rawYmax, rawXmax] = box;
      const pad = 12; // ~1.2% lề an toàn để không mất nhãn trục
      const ymin = Math.max(0, Math.min(1000, rawYmin - pad));
      const xmin = Math.max(0, Math.min(1000, rawXmin - pad));
      const ymax = Math.max(0, Math.min(1000, rawYmax + pad));
      const xmax = Math.max(0, Math.min(1000, rawXmax + pad));

      if (ymax <= ymin + 10 || xmax <= xmin + 10) {
        resolve(null);
        return;
      }

      const sx = Math.round((xmin / 1000) * img.naturalWidth);
      const sy = Math.round((ymin / 1000) * img.naturalHeight);
      const sw = Math.max(1, Math.round(((xmax - xmin) / 1000) * img.naturalWidth));
      const sh = Math.max(1, Math.round(((ymax - ymin) / 1000) * img.naturalHeight));

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Chuyển chuỗi SVG hình học thành PNG DataURL độ phân giải cao để hiển thị và chèn vào Word.
 */
export function svgStringToPngDataUrl(svgRaw: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      let svg = svgRaw.trim();
      if (!/<svg[\s>]/i.test(svg)) {
        resolve(null);
        return;
      }
      if (!/xmlns=/i.test(svg)) {
        svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
      }

      const vbMatch = svg.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      const wMatch = svg.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)/i);
      const hMatch = svg.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)/i);
      const baseW = vbMatch ? Number(vbMatch[1]) : wMatch ? Number(wMatch[1]) : 360;
      const baseH = vbMatch ? Number(vbMatch[2]) : hMatch ? Number(hMatch[2]) : 240;

      const scale = 2.5;
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(100, Math.round(baseW * scale));
        canvas.height = Math.max(80, Math.round(baseH * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}

/**
 * Tự động cắt các thẻ [CẮT_HÌNH: ...] và chuyển các thẻ [VẼ_HÌNH: <svg>...</svg>] do AI trả về
 * thành các thẻ [HÌNH_X] trỏ tới ảnh PNG sắc nét.
 */
export async function resolveAiAutoCrops(
  rawText: string,
  sourceImages: ExtractedLessonImage[]
): Promise<{ processedText: string; finalImages: ExtractedLessonImage[] }> {
  const finalImages: ExtractedLessonImage[] = [...sourceImages];

  // 1. Xử lý khối [VẼ_HÌNH: <svg>...</svg>] (nhiều dòng) trước
  let textWithSvgReplaced = rawText.replace(/\r\n/g, '\n');
  const svgBlockRegex = /\[(?:VẼ_HÌNH|VE_HINH|DRAW_GEOMETRY|SVG)\s*:\s*([\s\S]*?<\/svg>)\s*\]/gi;
  const svgMatches = Array.from(textWithSvgReplaced.matchAll(svgBlockRegex));
  for (const match of svgMatches) {
    const pngUrl = await svgStringToPngDataUrl(match[1]);
    if (pngUrl) {
      const nextNum = finalImages.length + 1;
      const newTag = `[HÌNH_${nextNum}]`;
      finalImages.push({
        id: `image_${nextNum}`,
        tag: newTag,
        dataUrl: pngUrl,
        label: `Hình vẽ hình học ${nextNum}`,
      });
      textWithSvgReplaced = textWithSvgReplaced.replace(match[0], `\n${newTag}\n`);
    }
  }

  // 2. Xử lý các dòng [CẮT_HÌNH: số_ảnh | ymin, xmin, ymax, xmax | mô_tả]
  const lines = textWithSvgReplaced.split('\n');
  const outLines: string[] = [];

  for (const line of lines) {
    const m = line.match(
      /^\s*\[(?:CẮT_HÌNH|CAT_HINH|CROP_IMAGE|CROP)\s*:\s*(\d+)\s*\|\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*\|\s*([^\]]*))?\]\s*$/i
    );
    if (!m) {
      outLines.push(line);
      continue;
    }

    const srcIdx = Number(m[1]) - 1;
    const srcImg = sourceImages[srcIdx];
    if (!srcImg) continue;

    const ymin = Number(m[2]);
    const xmin = Number(m[3]);
    const ymax = Number(m[4]);
    const xmax = Number(m[5]);
    const label = (m[6] || `Hình cắt từ ${srcImg.label}`).trim();

    const croppedUrl = await cropImageByNormalizedBox(srcImg.dataUrl, [
      ymin,
      xmin,
      ymax,
      xmax,
    ]);
    if (croppedUrl) {
      const nextNum = finalImages.length + 1;
      const newTag = `[HÌNH_${nextNum}]`;
      finalImages.push({
        id: `image_${nextNum}`,
        tag: newTag,
        dataUrl: croppedUrl,
        label,
      });
      outLines.push(newTag);
    }
  }

  return {
    processedText: outLines.join('\n'),
    finalImages,
  };
}
