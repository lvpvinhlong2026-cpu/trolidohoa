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

    // Render tối đa 3 trang đầu của PDF (scale 3.5 ~ 252+ DPI) để AI nhìn rõ và cắt đồ thị/chú thích sắc nét
    const combinedText = pageTexts.join('\n\n').slice(0, MAX_TEXT_CHARS);
    const pagesToRender = Math.min(pdf.numPages, 3);
    const pageImages: ExtractedLessonImage[] = [];
    for (let p = 1; p <= pagesToRender; p++) {
      try {
        const canvas = await renderPdfPageToCanvas(buffer.slice(0), p, 3.5);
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
 * Tự động tỉa bỏ khoảng trắng thừa, nền xám nhạt (watermark) và mảnh chữ dính sát mép trên/dưới
 * trên canvas đã cắt thô để hình vẽ gọn, cân đối và sạch sẽ.
 */
function trimCroppedCanvas(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
  if (!ctx || w < 10 || h < 10) return sourceCanvas;

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Đánh dấu hàng/cột có pixel nội dung thực (nét đen, chữ màu, đường vẽ)
  // Bỏ qua nền trắng (>215) và nền watermark xám nhạt đồng nhất (độ bão hòa thấp <= 25 và lum >= 215)
  const rowHasInk = new Uint8Array(h);

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      const idx = rowOffset + x * 4;
      const a = data[idx + 3];
      if (a < 30) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < 235 || chroma > 18) {
        rowHasInk[y] = 1;
        break;
      }
    }
  }

  let minY = 0;
  while (minY < h && !rowHasInk[minY]) minY++;
  let maxY = h - 1;
  while (maxY >= minY && !rowHasInk[maxY]) maxY--;

  if (minY >= maxY) return sourceCanvas;

  // Loại bỏ mảnh chữ bị cắt dở dính sát mép trên/dưới (nếu bị ngăn cách bởi dải trống rõ rệt)
  const minGapRows = Math.max(4, Math.round(h * 0.02));
  const maxEdgeNoiseRows = Math.max(10, Math.round(h * 0.045));

  // Kiểm tra mảnh nhiễu ở sát mép trên
  if (minY <= 4) {
    let runEnd = minY;
    while (runEnd < maxY && rowHasInk[runEnd]) runEnd++;
    let gapEnd = runEnd;
    while (gapEnd < maxY && !rowHasInk[gapEnd]) gapEnd++;
    if (runEnd - minY <= maxEdgeNoiseRows && gapEnd - runEnd >= minGapRows) {
      minY = gapEnd;
    }
  }

  // Kiểm tra mảnh nhiễu ở sát mép dưới
  if (maxY >= h - 5) {
    let runStart = maxY;
    while (runStart > minY && rowHasInk[runStart]) runStart--;
    let gapStart = runStart;
    while (gapStart > minY && !rowHasInk[gapStart]) gapStart--;
    if (maxY - runStart <= maxEdgeNoiseRows && runStart - gapStart >= minGapRows) {
      maxY = gapStart;
    }
  }

  // Tính lại minX, maxX trong phạm vi [minY..maxY] đã lọc nhiễu mép
  let minX = w;
  let maxX = -1;
  for (let y = minY; y <= maxY; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      const idx = rowOffset + x * 4;
      const a = data[idx + 3];
      if (a < 30) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < 235 || chroma > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }

  const contentW = maxX - minX + 1;
  const contentH = maxY - minY + 1;
  if (contentW < 12 || contentH < 12) return sourceCanvas;

  const pad = Math.min(20, Math.max(8, Math.round(Math.min(contentW, contentH) * 0.03)));
  const outCanvas = document.createElement('canvas');
  outCanvas.width = contentW + pad * 2;
  outCanvas.height = contentH + pad * 2;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return sourceCanvas;

  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(sourceCanvas, minX, minY, contentW, contentH, pad, pad, contentW, contentH);

  // Giữ nguyên màu sắc & độ mượt anti-aliasing của nét vẽ/chữ, chỉ làm trắng tinh nền xám rất nhạt (>242)
  const outImgData = outCtx.getImageData(0, 0, outCanvas.width, outCanvas.height);
  const outPx = outImgData.data;
  for (let i = 0; i < outPx.length; i += 4) {
    const r = outPx[i];
    const g = outPx[i + 1];
    const b = outPx[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);

    if (lum >= 242 && chroma < 14) {
      outPx[i] = 255;
      outPx[i + 1] = 255;
      outPx[i + 2] = 255;
      outPx[i + 3] = 255;
    } else {
      // Tăng nhẹ độ tương phản vùng tối mà vẫn giữ mượt viền anti-aliasing
      if (lum < 210 && chroma < 18) {
        const factor = Math.max(0, (lum - 25) / 210);
        const dark = Math.round(factor * lum * 0.85);
        outPx[i] = dark;
        outPx[i + 1] = dark;
        outPx[i + 2] = dark;
      }
      outPx[i + 3] = 255;
    }
  }
  outCtx.putImageData(outImgData, 0, 0);

  return outCanvas;
}

/**
 * Cắt một vùng ảnh theo tọa độ chuẩn hóa [ymin, xmin, ymax, xmax] trong thang 0..1000,
 * sau đó tự động tỉa gọn khoảng trắng thừa và tạp âm sát mép.
 */
export function cropImageByNormalizedBox(
  dataUrl: string,
  box: [number, number, number, number]
): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const [rawYmin, rawXmin, rawYmax, rawXmax] = box;
      const padX = 14; // ~1.4% lề ngang an toàn tránh xén mất chữ cái sát mép
      const padY = 10; // ~1.0% lề dọc an toàn trước khi auto-trim
      const ymin = Math.max(0, Math.min(1000, rawYmin - padY));
      const xmin = Math.max(0, Math.min(1000, rawXmin - padX));
      const ymax = Math.max(0, Math.min(1000, rawYmax + padY));
      const xmax = Math.max(0, Math.min(1000, rawXmax + padX));

      if (ymax <= ymin + 10 || xmax <= xmin + 10) {
        resolve(null);
        return;
      }

      const sx = Math.round((xmin / 1000) * img.naturalWidth);
      const sy = Math.round((ymin / 1000) * img.naturalHeight);
      const sw = Math.max(1, Math.round(((xmax - xmin) / 1000) * img.naturalWidth));
      const sh = Math.max(1, Math.round(((ymax - ymin) / 1000) * img.naturalHeight));

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = sw;
      rawCanvas.height = sh;
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const trimmedCanvas = trimCroppedCanvas(rawCanvas);
      resolve(trimmedCanvas.toDataURL('image/png'));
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
