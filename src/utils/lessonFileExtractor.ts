import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import {
  extractEmbeddedImagesFromPdf,
  renderPdfPageToCanvas,
} from './pdfImageExtractor';
import { renderParabolicArchAsset } from './aiVisualRenderer';
import { insertDpiIntoPng } from './dpiUtils';

export interface ExtractedLessonImage {
  id: string; // e.g. 'image_1', 'image_2'
  tag: string; // e.g. '[HÌNH_1]', '[HÌNH_2]'
  dataUrl: string;
  label: string;
}

export interface ExtractedLessonPage {
  page: number;
  text: string;
}

export interface ExtractedLessonContent {
  text: string;
  images: ExtractedLessonImage[];
  pages?: ExtractedLessonPage[];
  notice?: string;
}

const MAX_TEXT_CHARS = 80000;
const MAX_IMAGES = 10;

function romanToInt(roman: string): number | null {
  const map: Record<string, number> = { i: 1, v: 5, x: 10 };
  const s = roman.toLowerCase().trim();
  if (!/^[ivx]+$/.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]];
    const next = i + 1 < s.length ? map[s[i + 1]] : 0;
    total += cur < next ? -cur : cur;
  }
  return total;
}

export function extractRequestedChapters(prompt: string): number[] {
  const chapters = new Set<number>();
  // 1. Khớp "chương I và II", "chương 1, 2", "chương I"
  const multiRe = /chương\s+([ivx\d]+(?:\s*(?:,|và|&|-|đến|tới)\s*[ivx\d]+)*)/gi;
  let m: RegExpExecArray | null;
  while ((m = multiRe.exec(prompt)) !== null) {
    const tokens = m[1].match(/[ivx]+|\d+/gi) ?? [];
    for (const tok of tokens) {
      const n = /^\d+$/.test(tok) ? Number(tok) : romanToInt(tok);
      if (n && n >= 1 && n <= 20) chapters.add(n);
    }
  }
  // 2. Nếu trong câu có nhắc tới "chương", bắt thêm các số La Mã đứng sau từ nối ("và II", ", III"...)
  //    vd: "chương I Khảo sát sự biến thiên và II Vecto trong không gian"
  if (/chương/i.test(prompt)) {
    const afterJoinRe = /(?:và|,|&|-|đến|tới)\s+(I{1,3}|IV|VI{0,3}|IX|X)\b/g;
    let jm: RegExpExecArray | null;
    while ((jm = afterJoinRe.exec(prompt)) !== null) {
      const n = romanToInt(jm[1]);
      if (n && n >= 1 && n <= 20) chapters.add(n);
    }
    const afterJoinNumRe = /(?:và|,|&|-|đến|tới)\s+(\d+)\b/gi;
    while ((jm = afterJoinNumRe.exec(prompt)) !== null) {
      const n = Number(jm[1]);
      if (n >= 1 && n <= 20) chapters.add(n);
    }
  }
  return Array.from(chapters).sort((a, b) => a - b);
}

function samplePagesWithinBudget(pages: ExtractedLessonPage[], budget: number): string[] {
  const fullLen = pages.reduce((s, p) => s + p.text.length + 15, 0);
  if (fullLen <= budget) {
    return pages.map((p) => `[Trang ${p.page}]\n${p.text}`);
  }
  const result: string[] = [];
  let used = 0;
  const avgLen = Math.max(400, fullLen / Math.max(1, pages.length));
  const targetPages = Math.max(4, Math.floor(budget / avgLen));
  const step = Math.max(1, pages.length / targetPages);
  const seen = new Set<number>();
  for (let idx = 0; idx < pages.length && used < budget; idx += step) {
    const pIdx = Math.min(pages.length - 1, Math.floor(idx));
    if (seen.has(pIdx)) continue;
    seen.add(pIdx);
    const chunk = `[Trang ${pages[pIdx].page}]\n${pages[pIdx].text}`;
    if (used + chunk.length + 2 > budget && result.length > 0) break;
    result.push(chunk);
    used += chunk.length + 2;
  }
  return result;
}

function buildRepresentativePdfText(pages: ExtractedLessonPage[], maxChars: number): string {
  const full = pages.map((p) => `[Trang ${p.page}]\n${p.text}`).join('\n\n');
  if (full.length <= maxChars) return full;

  const selected: string[] = [];
  let used = 0;
  const headCount = Math.min(4, pages.length);
  for (let i = 0; i < headCount; i++) {
    const chunk = `[Trang ${pages[i].page}]\n${pages[i].text}`;
    selected.push(chunk);
    used += chunk.length + 2;
  }

  const restPages = pages.slice(headCount);
  if (restPages.length > 0 && used < maxChars) {
    selected.push(...samplePagesWithinBudget(restPages, maxChars - used));
  }
  return selected.join('\n\n');
}

/**
 * Chọn lọc các trang phù hợp nhất với yêu cầu chương/bài trong prompt của giáo viên
 * (giúp file SGK dài cả trăm trang vẫn cung cấp đầy đủ Chương II, III... cho AI).
 */
export function selectRelevantLessonText(
  pages: ExtractedLessonPage[] | undefined,
  fallbackText: string,
  userPrompt: string,
  maxChars = 65000
): string {
  if (!pages || pages.length === 0) {
    return fallbackText.slice(0, maxChars);
  }
  const full = pages.map((p) => `[Trang ${p.page}]\n${p.text}`).join('\n\n');
  if (full.length <= maxChars) return full;

  const requestedChapters = extractRequestedChapters(userPrompt);
  if (requestedChapters.length === 0) {
    return buildRepresentativePdfText(pages, maxChars);
  }

  // Tìm trang bắt đầu từng chương trong sách (tự động bỏ qua các trang Mục lục)
  const chapterStarts = new Map<number, number>();
  for (let i = 0; i < pages.length; i++) {
    const t = pages[i].text;
    const isTocPage = /MỤC\s*LỤC/i.test(t);
    const allMatches = Array.from(t.matchAll(/\bCHƯƠNG\s+([IVX]+|\d+)\b/gi));
    const distinctInPage = new Set<number>();
    for (const m of allMatches) {
      const num = /^\d+$/.test(m[1]) ? Number(m[1]) : romanToInt(m[1]);
      if (num && num >= 1 && num <= 20) distinctInPage.add(num);
    }
    if (isTocPage || distinctInPage.size >= 2) continue;
    if (distinctInPage.size === 1) {
      const num = Array.from(distinctInPage)[0];
      if (!chapterStarts.has(num)) {
        chapterStarts.set(num, i);
      }
    }
  }

  const missingAnyRequested = requestedChapters.some((c) => !chapterStarts.has(c));
  const sortedChapterEntries = Array.from(chapterStarts.entries()).sort((a, b) => a[1] - b[1]);
  const tocHead = Math.min(4, pages.length);
  const outChunks: string[] = [];
  let tocUsed = 0;
  for (let i = 0; i < tocHead; i++) {
    const chunk = `[Trang ${pages[i].page}]\n${pages[i].text}`;
    outChunks.push(chunk);
    tocUsed += chunk.length + 2;
  }

  const perChapterBudget = Math.max(
    4000,
    Math.floor((maxChars - tocUsed) / requestedChapters.length)
  );

  if (missingAnyRequested) {
    // Fallback thông minh: trích xuất từ khóa trong prompt (vd: vecto, tọa độ, không gian, khảo sát...)
    // hoặc chia đều các phân đoạn trang tương ứng với vị trí chương trong sách
    const kwTokens = userPrompt
      .toLowerCase()
      .replace(/chương|bài|tạo|đề|lấy|nội|dung|và|có|theo|file|tải|lên|của|trong|về/g, ' ')
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3);

    const bodyPages = pages.slice(tocHead);
    const totalChaptersEst = Math.max(3, requestedChapters[requestedChapters.length - 1] + 1);
    const segSize = Math.max(1, Math.floor(bodyPages.length / totalChaptersEst));

    for (const chNum of requestedChapters) {
      const startIdx = chapterStarts.get(chNum);
      if (startIdx !== undefined) {
        const nextEntry = sortedChapterEntries.find(([, idx]) => idx > startIdx);
        const endIdx = nextEntry ? nextEntry[1] : pages.length;
        outChunks.push(`\n=== NỘI DUNG CHƯƠNG ${chNum} ===`);
        outChunks.push(...samplePagesWithinBudget(pages.slice(startIdx, endIdx), perChapterBudget));
      } else {
        // Ước lượng vùng trang của chương + ưu tiên các trang khớp từ khóa chủ đề
        const estStart = Math.min(bodyPages.length - 1, Math.max(0, (chNum - 1) * segSize));
        const estEnd = Math.min(bodyPages.length, chNum * segSize + Math.floor(segSize * 0.3));
        const slicePages = bodyPages.slice(estStart, estEnd);
        const kwMatched = kwTokens.length > 0
          ? bodyPages.filter((p) => {
              const lower = p.text.toLowerCase();
              return kwTokens.some((kw) => lower.includes(kw));
            })
          : [];
        const combined = Array.from(new Set([...slicePages, ...kwMatched])).sort(
          (a, b) => a.page - b.page
        );
        outChunks.push(`\n=== NỘI DUNG CHƯƠNG ${chNum} ===`);
        outChunks.push(
          ...samplePagesWithinBudget(combined.length > 0 ? combined : slicePages, perChapterBudget)
        );
      }
    }
    return outChunks.join('\n\n');
  }

  for (const chNum of requestedChapters) {
    const startIdx = chapterStarts.get(chNum)!;
    const nextEntry = sortedChapterEntries.find(([, idx]) => idx > startIdx);
    const endIdx = nextEntry ? nextEntry[1] : pages.length;
    const chPages = pages.slice(startIdx, endIdx);
    outChunks.push(`\n=== NỘI DUNG CHƯƠNG ${chNum} ===`);
    outChunks.push(...samplePagesWithinBudget(chPages, perChapterBudget));
  }

  return outChunks.join('\n\n');
}

/**
 * Nén ảnh sang JPEG kích thước hợp lý (mặc định tối đa 1280px, chất lượng 0.78)
 * trước khi gửi cho Gemini AI để giảm dung lượng payload và tăng tốc xử lý,
 * trong khi vẫn giữ nguyên ảnh gốc độ phân giải cao để tự động cắt hình.
 */
export function compressImageForAi(
  dataUrl: string,
  maxDim = 1280,
  quality = 0.78
): Promise<string> {
  return new Promise((resolve) => {
    try {
      if (!dataUrl || typeof dataUrl !== 'string') {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) {
            resolve(dataUrl);
            return;
          }
          const scale = Math.max(w, h) > maxDim ? maxDim / Math.max(w, h) : 1;
          const targetW = Math.max(1, Math.round(w * scale));
          const targetH = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed || dataUrl);
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    } catch {
      resolve(dataUrl);
    }
  });
}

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
 * Render các trang của một file PDF (dạng base64) thành ảnh JPEG nhẹ (tối đa 1280px) để AI đọc siêu nhanh mà vẫn nét rõ BBT/đồ thị.
 */
export async function renderPdfBase64ToImages(
  pdfBase64: string,
  maxPages = 6,
  labelPrefix = 'Trang Word/PDF'
): Promise<ExtractedLessonImage[]> {
  try {
    const raw = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    const count = Math.min(pdf.numPages, maxPages);
    const out: ExtractedLessonImage[] = [];
    for (let p = 1; p <= count; p++) {
      const canvas = await renderPdfPageToCanvas(bytes.buffer.slice(0), p, 1.8);
      out.push({
        id: `pdf_page_${p}`,
        tag: `[HÌNH_${p}]`,
        dataUrl: canvas.toDataURL('image/jpeg', 0.82),
        label: `${labelPrefix} ${p}`,
      });
    }
    return out;
  } catch {
    return [];
  }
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

    const maxPages = Math.min(pdf.numPages, 160);
    const pages: ExtractedLessonPage[] = [];
    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const pageStr = textContent.items
        .map((it: any) => (typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageStr) {
        pages.push({ page: p, text: pageStr });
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
    const combinedText = buildRepresentativePdfText(pages, MAX_TEXT_CHARS);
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
      pages,
      notice:
        pdf.numPages > maxPages
          ? `Đã đọc ${maxPages}/${pdf.numPages} trang đầu của tệp PDF.`
          : `Đã đọc toàn bộ ${pdf.numPages} trang của tệp PDF.`,
    };
  }

  // 3. Tệp Word .docx (giữ nguyên cả công thức OMML <m:oMath>, bảng biểu <w:tbl> và ảnh raster)
  if (
    nameLower.endsWith('.docx') ||
    file.type ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const buffer = await file.arrayBuffer();
    const images: ExtractedLessonImage[] = [];
    let skippedWmfCount = 0;

    // Trích xuất ảnh raster bằng mammoth (bỏ qua WMF/EMF để không chiếm suất ảnh thật)
    const mammothAny = mammoth as any;
    const result = await mammothAny.convertToHtml(
      { arrayBuffer: buffer },
      {
        convertImage: mammothAny.images.imgElement(async (image: any) => {
          const contentType = String(image.contentType || 'image/png').toLowerCase();
          if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(contentType)) {
            skippedWmfCount++;
            return { src: '' };
          }
          const base64 = await image.read('base64');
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

    // Đọc trực tiếp word/document.xml để giữ lại toàn bộ công thức OMML (<m:oMath>) & bảng biến thiên (<w:tbl>)
    let richDocxText = '';
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(buffer);
      const docXmlFile = zip.file('word/document.xml');
      if (docXmlFile) {
        const xmlStr = await docXmlFile.async('string');
        const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');

        const ommlToText = (node: Element): string => {
          const ln = node.localName;
          if (ln === 't') return node.textContent || '';
          if (ln === 'f') {
            const num = node.getElementsByTagNameNS('*', 'num')[0];
            const den = node.getElementsByTagNameNS('*', 'den')[0];
            const nTxt = num ? Array.from(num.childNodes).map((c) => (c.nodeType === 1 ? ommlToText(c as Element) : '')).join('') : '';
            const dTxt = den ? Array.from(den.childNodes).map((c) => (c.nodeType === 1 ? ommlToText(c as Element) : '')).join('') : '';
            return `(${nTxt})/(${dTxt})`;
          }
          if (ln === 'sSup') {
            const e = node.getElementsByTagNameNS('*', 'e')[0];
            const sup = node.getElementsByTagNameNS('*', 'sup')[0];
            const eTxt = e ? ommlToText(e) : '';
            const sTxt = sup ? ommlToText(sup) : '';
            return `${eTxt}^(${sTxt})`;
          }
          if (ln === 'sSub') {
            const e = node.getElementsByTagNameNS('*', 'e')[0];
            const sub = node.getElementsByTagNameNS('*', 'sub')[0];
            const eTxt = e ? ommlToText(e) : '';
            const sTxt = sub ? ommlToText(sub) : '';
            return `${eTxt}_(${sTxt})`;
          }
          if (ln === 'sSubSup') {
            const e = node.getElementsByTagNameNS('*', 'e')[0];
            const sub = node.getElementsByTagNameNS('*', 'sub')[0];
            const sup = node.getElementsByTagNameNS('*', 'sup')[0];
            return `${e ? ommlToText(e) : ''}_(${sub ? ommlToText(sub) : ''})^(${sup ? ommlToText(sup) : ''})`;
          }
          if (ln === 'rad') {
            const deg = node.getElementsByTagNameNS('*', 'deg')[0];
            const e = node.getElementsByTagNameNS('*', 'e')[0];
            const degTxt = deg ? ommlToText(deg).trim() : '';
            const eTxt = e ? ommlToText(e) : '';
            return degTxt ? `căn bậc ${degTxt} của (${eTxt})` : `√(${eTxt})`;
          }
          if (ln === 'd') {
            const dPr = node.getElementsByTagNameNS('*', 'dPr')[0];
            const begChr = dPr?.getElementsByTagNameNS('*', 'begChr')[0]?.getAttribute('m:val') ?? '(';
            const endChr = dPr?.getElementsByTagNameNS('*', 'endChr')[0]?.getAttribute('m:val') ?? ')';
            const inner = Array.from(node.childNodes)
              .filter((c) => c.nodeType === 1 && (c as Element).localName === 'e')
              .map((c) => ommlToText(c as Element))
              .join('; ');
            return `${begChr}${inner}${endChr}`;
          }
          if (ln === 'acc') {
            const chr = node.getElementsByTagNameNS('*', 'chr')[0]?.getAttribute('m:val') || '';
            const e = node.getElementsByTagNameNS('*', 'e')[0];
            const eTxt = e ? ommlToText(e) : '';
            if (chr === '\u20d7' || chr === '→') return `vectơ(${eTxt})`;
            if (chr === '^' || chr === '̂') return `góc(${eTxt})`;
            return eTxt;
          }
          if (ln === 'm') {
            const rows = Array.from(node.getElementsByTagNameNS('*', 'mr')).map((mr) =>
              Array.from(mr.childNodes)
                .filter((c) => c.nodeType === 1)
                .map((c) => ommlToText(c as Element))
                .join(' ; ')
            );
            return `{ ${rows.join(' | ')} }`;
          }
          let out = '';
          node.childNodes.forEach((c) => {
            if (c.nodeType === 1) out += ommlToText(c as Element);
          });
          return out;
        };

        const paragraphToText = (p: Element): string => {
          let out = '';
          p.childNodes.forEach((child) => {
            if (child.nodeType !== 1) return;
            const el = child as Element;
            const ln = el.localName;
            if (ln === 'r') {
              const tNodes = el.getElementsByTagNameNS('*', 't');
              for (let i = 0; i < tNodes.length; i++) {
                out += tNodes[i].textContent || '';
              }
              if (el.getElementsByTagNameNS('*', 'tab').length > 0) {
                out += ' ';
              }
            } else if (ln === 'oMath' || ln === 'oMathPara') {
              out += ` ${ommlToText(el)} `;
            } else if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt') {
              out += paragraphToText(el);
            }
          });
          return out.replace(/\s+/g, ' ').trim();
        };

        const body = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
        if (body) {
          const lines: string[] = [];
          body.childNodes.forEach((child) => {
            if (child.nodeType !== 1) return;
            const el = child as Element;
            if (el.localName === 'p') {
              const pTxt = paragraphToText(el);
              if (pTxt) lines.push(pTxt);
            } else if (el.localName === 'tbl') {
              const rows = Array.from(el.getElementsByTagNameNS('*', 'tr'));
              for (const tr of rows) {
                const cells = Array.from(tr.childNodes)
                  .filter((c) => c.nodeType === 1 && (c as Element).localName === 'tc')
                  .map((tc) =>
                    Array.from((tc as Element).getElementsByTagNameNS('*', 'p'))
                      .map((p) => paragraphToText(p))
                      .filter(Boolean)
                      .join(' ')
                  );
                if (cells.some(Boolean)) {
                  lines.push(`| ${cells.join(' | ')} |`);
                }
              }
            }
          });
          richDocxText = lines.join('\n').trim();
        }
      }
    } catch {
      // Fallback sang mammoth nếu không đọc được XML
    }

    const fallbackText = htmlToPlainText(result.value);
    const text = (richDocxText.length >= fallbackText.length ? richDocxText : fallbackText).slice(
      0,
      MAX_TEXT_CHARS
    );

    return {
      text,
      images,
      notice:
        skippedWmfCount > 0
          ? `Tệp .docx có ${skippedWmfCount} hình dạng WMF/EMF cũ (trình duyệt không đọc trực tiếp được). Nếu thiếu đồ thị/bảng biến thiên dạng ảnh, thầy/cô lưu tệp sang .pdf rồi tải lại để AI đọc trọn vẹn 100%.`
          : undefined,
    };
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

function applyUnsharpMask(imgData: ImageData, amount = 0.35): ImageData {
  const { width: w, height: h, data: src } = imgData;
  const copy = new Uint8ClampedArray(src);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const neighbors =
          copy[((y - 1) * w + x) * 4 + c] +
          copy[((y + 1) * w + x) * 4 + c] +
          copy[(y * w + (x - 1)) * 4 + c] +
          copy[(y * w + (x + 1)) * 4 + c];
        const laplacian = center * 4 - neighbors;
        src[idx + c] = Math.max(0, Math.min(255, Math.round(center + amount * laplacian)));
      }
    }
  }
  return imgData;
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

  const scale = contentW < 900 ? Math.min(3, Math.max(1, 900 / contentW)) : 1;
  const targetW = Math.round(contentW * scale);
  const targetH = Math.round(contentH * scale);
  const pad = 24;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW + pad * 2;
  outCanvas.height = targetH + pad * 2;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return sourceCanvas;

  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(sourceCanvas, minX, minY, contentW, contentH, pad, pad, targetW, targetH);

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
  applyUnsharpMask(outImgData, 0.35);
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
      trimmedCanvas.toBlob(async (blob) => {
        if (!blob) {
          resolve(trimmedCanvas.toDataURL('image/png'));
          return;
        }
        try {
          const buf = new Uint8Array(await blob.arrayBuffer());
          const dpiBytes = insertDpiIntoPng(buf, 300);
          const dpiBlob = new Blob([dpiBytes], { type: 'image/png' });
          const reader = new FileReader();
          reader.onloadend = () =>
            resolve(typeof reader.result === 'string' ? reader.result : trimmedCanvas.toDataURL('image/png'));
          reader.onerror = () => resolve(trimmedCanvas.toDataURL('image/png'));
          reader.readAsDataURL(dpiBlob);
        } catch {
          resolve(trimmedCanvas.toDataURL('image/png'));
        }
      }, 'image/png');
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export function sanitizeSvgForImg(svgRaw: string): { svg: string; width: number; height: number } | null {
  let svg = svgRaw.trim();
  const svgStart = svg.search(/<svg[\s>]/i);
  if (svgStart < 0) return null;
  svg = svg.slice(svgStart);

  const vbMatch = svg.match(/viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  const wMatch = svg.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)/i);
  const hMatch = svg.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)/i);
  const width = vbMatch ? Number(vbMatch[1]) : wMatch ? Number(wMatch[1]) : 360;
  const height = vbMatch ? Number(vbMatch[2]) : hMatch ? Number(hMatch[2]) : 240;

  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  // Đảm bảo có width/height tường minh trên thẻ <svg> để <img> trong WebView2 không bị naturalWidth=0
  if (!/<svg[^>]*\bwidth\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, `<svg width="${width}"`);
  }
  if (!/<svg[^>]*\bheight\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, `<svg height="${height}"`);
  }

  // Escape ký tự &, <, > chưa mã hóa bên trong <text>...</text> và <tspan>...</tspan>
  svg = svg
    .replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;')
    .replace(/(<(?:text|tspan)\b[^>]*>)([\s\S]*?)(<\/(?:text|tspan)>)/gi, (_m, open, inner, close) => {
      if (/<[a-zA-Z]/.test(inner)) return `${open}${inner}${close}`;
      const safe = inner.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `${open}${safe}${close}`;
    });

  return { svg, width, height };
}

/**
 * Chuyển chuỗi SVG hình học thành PNG DataURL độ phân giải cao để hiển thị và chèn vào Word.
 */
export function svgStringToPngDataUrl(svgRaw: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const prepared = sanitizeSvgForImg(svgRaw);
      if (!prepared) {
        resolve(null);
        return;
      }
      const { svg, width: baseW, height: baseH } = prepared;

      const scale = 3;
      const pad = 24;
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const drawW = Math.max(100, Math.round(baseW * scale));
        const drawH = Math.max(80, Math.round(baseH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = drawW + pad * 2;
        canvas.height = drawH + pad * 2;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, pad, pad, drawW, drawH);
        URL.revokeObjectURL(url);
        canvas.toBlob(async (pngBlob) => {
          if (!pngBlob) {
            resolve(canvas.toDataURL('image/png'));
            return;
          }
          try {
            const buf = new Uint8Array(await pngBlob.arrayBuffer());
            const dpiBytes = insertDpiIntoPng(buf, 300);
            const dpiBlob = new Blob([dpiBytes], { type: 'image/png' });
            const reader = new FileReader();
            reader.onloadend = () =>
              resolve(typeof reader.result === 'string' ? reader.result : canvas.toDataURL('image/png'));
            reader.onerror = () => resolve(canvas.toDataURL('image/png'));
            reader.readAsDataURL(dpiBlob);
          } catch {
            resolve(canvas.toDataURL('image/png'));
          }
        }, 'image/png');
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
  const svgBlockRegex = /\[(?:VẼ_HÌNH|VE_HINH|DRAW_GEOMETRY|SVG)\s*[:\]]\s*([\s\S]*?<\/svg>)\s*\]?/gi;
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

  // 1b. Xử lý thẻ [VẼ_CỔNG_PARABOL: ...] cho các bài toán thực tế cổng/vòm parabol chuẩn toán học 300 DPI
  const parabolicArchRegex =
    /\[(?:VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:\s*([^\]]+)\]/gi;
  const archMatches = Array.from(textWithSvgReplaced.matchAll(parabolicArchRegex));
  for (const match of archMatches) {
    const asset = await renderParabolicArchAsset(match[1]);
    if (asset?.dataUrl) {
      const nextNum = finalImages.length + 1;
      const newTag = `[HÌNH_${nextNum}]`;
      finalImages.push({
        id: `image_${nextNum}`,
        tag: newTag,
        dataUrl: asset.dataUrl,
        label: `Hình cổng parabol ${nextNum}`,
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
