/**
 * Cầu nối giao tiếp giữa Trợ Lý Đồ Họa Toán Học và Microsoft Word (Office.js)
 * Hỗ trợ chạy thực tế trong Word Taskpane và chế độ xem trước trên trình duyệt.
 */
import {
  buildWordMultiOptionParagraphOoxml,
  buildWordParagraphOoxml,
} from '../utils/latexToOoxml';
import { convertLatexToUnicode } from '../utils/examTools';
import {
  renderParabolicArchAsset,
  stripRedundantMarkdownBbt,
} from '../utils/aiVisualRenderer';

declare global {
  interface Window {
    Office?: any;
    Word?: any;
  }
}

export interface OfficeStatus {
  ready: boolean;
  isWordHost: boolean;
  platform?: string;
}

/**
 * Khởi tạo Office.js (tự động fallback nếu mở ngoài Microsoft Word)
 */
export function initOffice(timeoutMs = 2000): Promise<OfficeStatus> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.Office || typeof window.Office.onReady !== 'function') {
      resolve({ ready: true, isWordHost: false });
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ ready: true, isWordHost: false });
      }
    }, timeoutMs);

    try {
      window.Office.onReady((info: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const isWord = info?.host === window.Office?.HostType?.Word && typeof window.Word?.run === 'function';
        resolve({
          ready: true,
          isWordHost: Boolean(isWord),
          platform: info?.platform ? String(info.platform) : undefined,
        });
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ready: true, isWordHost: false });
      }
    }
  });
}

/**
 * Chuyển Blob ảnh PNG sang chuỗi Base64 thuần (không có tiền tố data:...)
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Không thể đọc dữ liệu ảnh Base64.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Lỗi chuyển đổi Blob sang Base64.'));
    reader.readAsDataURL(blob);
  });
}

export interface InsertImageOptions {
  /** Chiều rộng mong muốn trong Word (cm). Nếu bỏ trống sẽ giữ kích thước tự động. */
  widthCm?: number;
  /** Vị trí chèn so với vùng đang chọn */
  location?: 'replace' | 'after';
}

/**
 * Chèn ảnh PNG 300 DPI trực tiếp tại con trỏ trong Microsoft Word.
 * Nếu đang mở trên trình duyệt thường, tự động sao chép vào Clipboard.
 */
export async function insertPngBlobIntoWord(
  blob: Blob,
  options: InsertImageOptions = {}
): Promise<{ mode: 'word' | 'clipboard'; message: string }> {
  const { widthCm, location = 'replace' } = options;

  if (typeof window !== 'undefined' && window.Word && typeof window.Word.run === 'function') {
    const base64 = await blobToBase64(blob);
    await window.Word.run(async (context: any) => {
      const selection = context.document.getSelection();
      const insertLoc =
        location === 'after'
          ? window.Word.InsertLocation.after
          : window.Word.InsertLocation.replace;

      const picture = selection.insertInlinePictureFromBase64(base64, insertLoc);

      if (widthCm && widthCm > 0) {
        // 1 cm = 28.3464567 points trong hệ tọa độ Word
        picture.lockAspectRatio = true;
        picture.width = Math.round(widthCm * 28.3465);
      }

      picture.select(window.Word.SelectionMode.end);
      await context.sync();
    });

    return {
      mode: 'word',
      message: 'Đã chèn hình ảnh 300 DPI vào tài liệu Word!',
    };
  }

  // Fallback trình duyệt: sao chép vào Clipboard
  if (navigator.clipboard && window.ClipboardItem) {
    await navigator.clipboard.write([
      new window.ClipboardItem({
        'image/png': blob,
      }),
    ]);
    return {
      mode: 'clipboard',
      message: 'Đang ở chế độ xem trước: Đã sao chép ảnh 300 DPI vào Clipboard (Ctrl + V vào Word).',
    };
  }

  throw new Error('Trình duyệt không hỗ trợ Clipboard API và không kết nối với Word.');
}

/**
 * Đọc văn bản/biểu thức đang được bôi đen trong tài liệu Word
 */
export async function getSelectedTextFromWord(): Promise<string | null> {
  if (typeof window === 'undefined' || !window.Word || typeof window.Word.run !== 'function') {
    return null;
  }

  let selected = '';
  await window.Word.run(async (context: any) => {
    const selection = context.document.getSelection();
    selection.load('text');
    await context.sync();
    selected = (selection.text || '').trim();
  });

  return selected || null;
}

/**
 * Chuẩn hóa biểu thức toán đọc từ Word (ví dụ "y = x³ - 3x + 2" -> "x^3 - 3x + 2")
 */
export function normalizeWordMathExpression(raw: string): string {
  return raw
    .replace(/^[yf]\s*\(?x?\)?\s*=\s*/i, '')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/−/g, '-')
    .replace(/×/g, '*')
    .replace(/·/g, '*')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Đọc văn bản đang bôi đen trong Word; nếu chưa bôi đen thì đọc toàn bộ thân tài liệu.
 */
export async function getDocumentOrSelectionTextFromWord(): Promise<{
  text: string;
  source: 'selection' | 'body' | 'none';
}> {
  if (typeof window === 'undefined' || !window.Word || typeof window.Word.run !== 'function') {
    return { text: '', source: 'none' };
  }

  let text = '';
  let source: 'selection' | 'body' | 'none' = 'none';

  await window.Word.run(async (context: any) => {
    const selection = context.document.getSelection();
    selection.load('text');
    await context.sync();

    const selText = (selection.text || '').trim();
    if (selText) {
      text = selText;
      source = 'selection';
      return;
    }

    const body = context.document.body;
    body.load('text');
    await context.sync();
    text = (body.text || '').trim();
    source = text ? 'body' : 'none';
  });

  return { text, source };
}

/**
 * Thay thế vùng đang chọn (hoặc toàn bộ tài liệu nếu không bôi đen) bằng văn bản mới.
 */
export async function replaceDocumentOrSelectionTextInWord(
  newText: string
): Promise<{ mode: 'word' | 'clipboard'; message: string }> {
  if (typeof window !== 'undefined' && window.Word && typeof window.Word.run === 'function') {
    await window.Word.run(async (context: any) => {
      const selection = context.document.getSelection();
      selection.load('text');
      await context.sync();

      if ((selection.text || '').trim().length > 0) {
        selection.insertText(newText, window.Word.InsertLocation.replace);
      } else {
        context.document.body.insertText(newText, window.Word.InsertLocation.replace);
      }
      await context.sync();
    });

    return {
      mode: 'word',
      message: 'Đã cập nhật nội dung đã chuẩn hóa vào tài liệu Word!',
    };
  }

  await navigator.clipboard.writeText(newText);
  return {
    mode: 'clipboard',
    message: 'Đang ở chế độ xem trước: Đã sao chép nội dung vào Clipboard.',
  };
}

export interface InsertAiContentOptions {
  formulaMode: 'mathtype' | 'omml' | 'latex' | 'unicode';
  underlineCorrect: boolean;
  autoDrawGraphs: boolean;
  widthCm?: number;
  transformText?: (text: string) => string;
  renderVisualBlob?: (kind: 'graph' | 'bbt', expr: string) => Promise<Blob | null>;
  uploadedImages?: { id: string; dataUrl: string }[];
}

export interface ParsedOptionLine {
  line: string;
  isCorrect: boolean;
}

export function parseOptionMarker(rawLine: string): ParsedOptionLine {
  let line = rawLine;
  let isCorrect = false;
  if (/^\s*\*([A-Da-d]\s*[\.\)])/i.test(line)) {
    isCorrect = true;
    line = line.replace(/^\s*\*([A-Da-d]\s*[\.\)])/, '$1');
  } else if (/^\s*([A-Da-d])\*\s*([\.\)])/i.test(line)) {
    isCorrect = true;
    line = line.replace(/^\s*([A-Da-d])\*\s*([\.\)])/, '$1$2');
  }
  if (/\[ĐÚNG\]/i.test(line)) {
    isCorrect = true;
    line = line.replace(/\s*\[ĐÚNG\]/gi, '');
  }
  if (/<u>([\s\S]*?)<\/u>/i.test(line)) {
    isCorrect = true;
    line = line.replace(/<\/?u>/gi, '');
  }
  return { line: line.trim(), isCorrect };
}

/**
 * Ước lượng độ dài hiển thị thực tế của một phương án (sau khi rút gọn cú pháp LaTeX).
 */
function estimateOptionDisplayLength(optionLine: string): number {
  let s = optionLine
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, num: string, den: string) =>
      num.length >= den.length ? num : den
    )
    .replace(/\\(?:left|right|cdot|times|leq|geq|neq|approx|infty|mathbb|mathrm|text)\b/g, 'x')
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[\${}\^_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length;
}

export function tryConsumeFourMcqOptions(
  lines: string[],
  startIndex: number
): ParsedOptionLine[] | null {
  const expectedLabels = ['A', 'B', 'C', 'D'];
  const collected: ParsedOptionLine[] = [];
  for (let offset = 0; offset < 4; offset++) {
    const raw = lines[startIndex + offset];
    if (!raw) return null;
    const parsed = parseOptionMarker(raw);
    const m = parsed.line.match(/^([A-D])\.\s+/);
    if (!m || m[1] !== expectedLabels[offset]) {
      return null;
    }
    collected.push(parsed);
  }
  return collected;
}

/**
 * Tự động bố trí 4 phương án A, B, C, D thành 1 dòng (4 cột), 2 dòng (2x2) hoặc 4 dòng (1 cột)
 * tùy theo độ dài phương án dài nhất.
 */
export function layoutMcqOptions(opts: ParsedOptionLine[]): {
  rows: ParsedOptionLine[][];
  tabStopsTwips: number[];
} {
  const maxLen = Math.max(...opts.map((o) => estimateOptionDisplayLength(o.line)));
  if (maxLen <= 18) {
    return {
      rows: [opts],
      tabStopsTwips: [2400, 4800, 7200],
    };
  }
  if (maxLen <= 38) {
    return {
      rows: [
        [opts[0], opts[1]],
        [opts[2], opts[3]],
      ],
      tabStopsTwips: [4600],
    };
  }
  return {
    rows: opts.map((o) => [o]),
    tabStopsTwips: [],
  };
}

/**
 * Chuyển đổi mã SVG hình vẽ hình học sang chuỗi base64 PNG nền trắng độ phân giải cao (3x) để chèn vào Word.
 */
export async function svgMarkupToPngBase64(svgMarkup: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      let width = 320;
      let height = 220;
      const vbMatch = svgMarkup.match(/viewBox\s*=\s*["']\s*([\d.-]+)[\s,]+([\d.-]+)[\s,]+([\d.-]+)[\s,]+([\d.-]+)\s*["']/i);
      if (vbMatch) {
        const vbW = Number(vbMatch[3]);
        const vbH = Number(vbMatch[4]);
        if (vbW > 0 && vbH > 0) {
          width = vbW;
          height = vbH;
        }
      }

      const normalizedSvg = /xmlns\s*=/.test(svgMarkup)
        ? svgMarkup
        : svgMarkup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      const svgBlob = new Blob([normalizedSvg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();

      img.onload = () => {
        try {
          const w = img.naturalWidth > 0 ? img.naturalWidth : width;
          const h = img.naturalHeight > 0 ? img.naturalHeight : height;
          const scale = 3;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(w * scale);
          canvas.height = Math.round(h * scale);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            resolve(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/png');
          URL.revokeObjectURL(url);
          resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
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
 * Chèn nội dung do AI soạn vào Word, hỗ trợ gạch chân đáp án đúng, cân chỉnh phương án A/B/C/D (1, 2 hoặc 4 dòng)
 * và tự động vẽ hình minh họa 300 DPI.
 */
export async function insertAiContentIntoWord(
  rawContent: string,
  options: InsertAiContentOptions
): Promise<{ mode: 'word' | 'clipboard'; message: string; imagesInserted: number }> {
  const {
    formulaMode,
    underlineCorrect,
    autoDrawGraphs,
    widthCm = 7,
    transformText,
    renderVisualBlob,
    uploadedImages = [],
  } = options;

  const uploadedImageMap = new Map<string, string>(
    uploadedImages.map((img) => [img.id.toLowerCase(), img.dataUrl])
  );

  // Tách các khối [VẼ_HÌNH: <svg>...</svg>] nhiều dòng thành placeholder 1 dòng để chèn ảnh vào Word
  const svgBlocks: string[] = [];
  const sanitizedContent = autoDrawGraphs ? stripRedundantMarkdownBbt(rawContent) : rawContent;
  const withSvgPlaceholders = sanitizedContent
    .replace(/\r\n/g, '\n')
    .replace(/\[(?:VẼ_HÌNH|VE_HINH)\s*:\s*(<svg[\s\S]*?<\/svg>)\s*\]/gi, (_m, svgCode) => {
      const idx = svgBlocks.length;
      svgBlocks.push(svgCode);
      return `\n[SVG_HÌNH_${idx}]\n`;
    });

  // Tách các phương án bị dính trên cùng 1 dòng (vd: "đúng hay sai?a) ..." hoặc "... (Đúng)b) ...")
  const preprocessed = withSvgPlaceholders
    .replace(/([^\n])\s*(\*?[A-D]\.\s+)/g, '$1\n$2')
    .replace(/([^\n])\s*(\*?[a-d]\)\s+)/g, '$1\n$2');

  const lines = preprocessed
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.trim() !== '' || (idx > 0 && arr[idx - 1].trim() !== ''));

  let imagesInserted = 0;

  if (typeof window !== 'undefined' && window.Word && typeof window.Word.run === 'function') {
    // Ưu tiên chèn trực tiếp gói .docx hoàn chỉnh qua insertFileFromBase64 khi dùng MathType/OMML
    // vì Word hỗ trợ đầy đủ OLE Equation.DSMT4 và ảnh nhúng trong .docx (insertOoxml thường từ chối OLE).
    if (formulaMode === 'mathtype' || formulaMode === 'omml') {
      try {
        const { exportExamToDocxBlob } = await import('../utils/docxExporter');
        const docxBlob = await exportExamToDocxBlob(rawContent, {
          formulaMode,
          underlineCorrect,
          autoDrawGraphs,
          widthCm,
          renderVisualBlob,
          uploadedImages,
        });
        // Giới hạn của Office.js insertFileFromBase64 là 4 MB
        if (docxBlob.size > 0 && docxBlob.size < 3.8 * 1024 * 1024) {
          const docxBase64 = await blobToBase64(docxBlob);
          let fileInserted = false;
          await window.Word.run(async (context: any) => {
            const selection = context.document.getSelection();
            if (typeof selection.insertFileFromBase64 === 'function') {
              const insertedRange = selection.insertFileFromBase64(
                docxBase64,
                window.Word.InsertLocation.replace
              );
              insertedRange.select(window.Word.SelectionMode.end);
              await context.sync();
              fileInserted = true;
            }
          });
          if (fileInserted) {
            return {
              mode: 'word',
              message:
                formulaMode === 'mathtype'
                  ? 'Đã chèn nội dung kèm công thức MathType vào tài liệu Word!'
                  : 'Đã chèn nội dung kèm công thức Equation vào tài liệu Word!',
              imagesInserted: 0,
            };
          }
        }
      } catch {
        // Nếu insertFileFromBase64 không khả dụng hoặc bị từ chối, fallback sang chèn từng đoạn
      }
    }

    await window.Word.run(async (context: any) => {
      let cursor = context.document.getSelection();
      cursor.insertText('', window.Word.InsertLocation.replace);
      await context.sync();
      let hasInsertedAny = false;
      let mathtypeSupported = formulaMode === 'mathtype';
      const ommlSupported = formulaMode === 'omml' || formulaMode === 'mathtype';

      const tryInsertOoxml = async (ooxml: string): Promise<boolean> => {
        try {
          const ooxmlRange = hasInsertedAny
            ? cursor.insertOoxml(ooxml, window.Word.InsertLocation.after)
            : cursor.insertOoxml(ooxml, window.Word.InsertLocation.replace);
          const nextCursor = ooxmlRange.getRange(window.Word.RangeLocation.end);
          await context.sync();
          cursor = nextCursor;
          hasInsertedAny = true;
          return true;
        } catch {
          return false;
        }
      };

      const tryInsertParagraphOoxml = async (
        buildOoxml: (mode: 'mathtype' | 'omml') => string
      ): Promise<boolean> => {
        if (mathtypeSupported) {
          try {
            if (await tryInsertOoxml(buildOoxml('mathtype'))) {
              return true;
            }
          } catch {
            // Chuyển sang OMML nếu không dựng được OOXML MathType
          }
          mathtypeSupported = false;
        }
        if (ommlSupported) {
          try {
            if (await tryInsertOoxml(buildOoxml('omml'))) {
              return true;
            }
          } catch {
            // Chuyển sang văn bản thuần nếu Word từ chối OOXML
          }
        }
        return false;
      };

      for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (!line.trim()) continue;

        // Kiểm tra thẻ chèn hình ảnh trích xuất từ tệp bài học: [HÌNH_1], [HÌNH 2], [IMAGE_1]
        const uploadedImgMatch = line.match(/^\s*\[(?:HÌNH|HINH|IMAGE)[_\s]+(\d+)\]\s*$/i);
        if (uploadedImgMatch) {
          const key = `image_${uploadedImgMatch[1]}`;
          const dataUrl = uploadedImageMap.get(key);
          if (dataUrl) {
            try {
              const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
              const imgPara = cursor.insertParagraph('', window.Word.InsertLocation.after);
              imgPara.alignment = window.Word.Alignment?.centered ?? 'Centered';
              imgPara.spaceBefore = 4;
              imgPara.spaceAfter = 6;
              const imgRange = imgPara.getRange(window.Word.RangeLocation.start);
              const pic = imgRange.insertInlinePictureFromBase64(base64, window.Word.InsertLocation.start);
              if (widthCm > 0) {
                pic.lockAspectRatio = true;
                pic.width = Math.round(widthCm * 28.3465);
              }
              await context.sync();
              cursor = imgPara.getRange(window.Word.RangeLocation.end);
              hasInsertedAny = true;
              imagesInserted += 1;
            } catch {
              // Bỏ qua lỗi chèn ảnh để không làm mất nội dung sau
            }
          }
          continue;
        }

        // Kiểm tra thẻ hình vẽ SVG: [SVG_HÌNH_0]
        const svgMatch = line.match(/^\s*\[SVG_HÌNH_(\d+)\]\s*$/i);
        if (svgMatch) {
          const svgIdx = Number(svgMatch[1]);
          const svgCode = svgBlocks[svgIdx];
          if (svgCode) {
            try {
              const base64 = await svgMarkupToPngBase64(svgCode);
              if (base64) {
                const imgPara = cursor.insertParagraph('', window.Word.InsertLocation.after);
                imgPara.alignment = window.Word.Alignment?.centered ?? 'Centered';
                imgPara.spaceBefore = 4;
                imgPara.spaceAfter = 6;
                const imgRange = imgPara.getRange(window.Word.RangeLocation.start);
                const pic = imgRange.insertInlinePictureFromBase64(base64, window.Word.InsertLocation.start);
                if (widthCm > 0) {
                  pic.lockAspectRatio = true;
                  pic.width = Math.round(widthCm * 28.3465);
                }
                await context.sync();
                cursor = imgPara.getRange(window.Word.RangeLocation.end);
                hasInsertedAny = true;
                imagesInserted += 1;
              }
            } catch {
              // Bỏ qua lỗi render SVG để không làm mất nội dung sau
            }
          }
          continue;
        }

        // Kiểm tra thẻ tự động vẽ đồ thị / bảng biến thiên: [VẼ_ĐỒ_THỊ: x^3 - 3x + 2] hoặc [VẼ_BBT: ...]
        const visualMatch = line.match(/^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT)\s*:\s*([^\]]+)\]\s*$/i);
        if (visualMatch) {
          if (autoDrawGraphs && renderVisualBlob) {
            try {
              const isBbt = /BBT/i.test(line);
              const expr = visualMatch[1].trim();
              const blob = await renderVisualBlob(isBbt ? 'bbt' : 'graph', expr);
              if (blob) {
                const base64 = await blobToBase64(blob);
                const imgPara = cursor.insertParagraph('', window.Word.InsertLocation.after);
                imgPara.alignment = window.Word.Alignment?.centered ?? 'Centered';
                imgPara.spaceBefore = 4;
                imgPara.spaceAfter = 6;
                const imgRange = imgPara.getRange(window.Word.RangeLocation.start);
                const pic = imgRange.insertInlinePictureFromBase64(base64, window.Word.InsertLocation.start);
                if (widthCm > 0) {
                  pic.lockAspectRatio = true;
                  pic.width = Math.round(widthCm * 28.3465);
                }
                await context.sync();
                cursor = imgPara.getRange(window.Word.RangeLocation.end);
                hasInsertedAny = true;
                imagesInserted += 1;
              }
            } catch {
              // Bỏ qua lỗi vẽ hình để không làm mất các câu hỏi phía sau
            }
          }
          continue;
        }

        // Kiểm tra thẻ vẽ cổng parabol thực tế: [VẼ_CỔNG_PARABOL: ...]
        const archMatch = line.match(
          /^\s*\[(?:VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:\s*([^\]]+)\]\s*$/i
        );
        if (archMatch) {
          if (autoDrawGraphs) {
            try {
              const asset = await renderParabolicArchAsset(archMatch[1]);
              if (asset?.blob) {
                const base64 = await blobToBase64(asset.blob);
                const imgPara = cursor.insertParagraph('', window.Word.InsertLocation.after);
                imgPara.alignment = window.Word.Alignment?.centered ?? 'Centered';
                imgPara.spaceBefore = 4;
                imgPara.spaceAfter = 6;
                const imgRange = imgPara.getRange(window.Word.RangeLocation.start);
                const pic = imgRange.insertInlinePictureFromBase64(base64, window.Word.InsertLocation.start);
                if (widthCm > 0) {
                  pic.lockAspectRatio = true;
                  pic.width = Math.round(widthCm * 28.3465);
                }
                await context.sync();
                cursor = imgPara.getRange(window.Word.RangeLocation.end);
                hasInsertedAny = true;
                imagesInserted += 1;
              }
            } catch {
              // Bỏ qua lỗi render cổng parabol để không làm mất nội dung sau
            }
          }
          continue;
        }

        // Kiểm tra nhóm 4 phương án A., B., C., D. để tự động căn 1 dòng, 2 dòng hoặc 4 dòng
        const fourOptions = tryConsumeFourMcqOptions(lines, i);
        if (fourOptions) {
          const { rows, tabStopsTwips } = layoutMcqOptions(fourOptions);
          for (const row of rows) {
            const rowItems = row.map((opt) => ({
              text: opt.line,
              underlineLabel: opt.isCorrect && underlineCorrect,
              boldPrefix: true,
            }));
            const rowOoxmlOpts = {
              indentLeftTwips: 280,
              spaceAfterTwips: 40,
              tabStopsTwips,
            };

            if (
              await tryInsertParagraphOoxml((mode) =>
                buildWordMultiOptionParagraphOoxml(rowItems, { ...rowOoxmlOpts, formulaMode: mode })
              )
            ) {
              continue;
            }

            const fallbackTransform =
              transformText ??
              (formulaMode === 'omml' || formulaMode === 'mathtype'
                ? convertLatexToUnicode
                : undefined);
            const rowText = row
              .map((opt) => (fallbackTransform ? fallbackTransform(opt.line) : opt.line))
              .join('\t');
            const para = hasInsertedAny
              ? cursor.insertParagraph(rowText, window.Word.InsertLocation.after)
              : (() => {
                  const r = cursor.insertText(rowText, window.Word.InsertLocation.replace);
                  return r.paragraphs.getFirst();
                })();
            para.alignment = window.Word.Alignment?.left ?? 'Left';
            para.spaceBefore = 0;
            para.spaceAfter = 2;
            para.leftIndent = 14;
            const nextCursor = para.getRange(window.Word.RangeLocation.end);
            await context.sync();
            cursor = nextCursor;
            hasInsertedAny = true;
          }
          i += 3;
          continue;
        }

        // Kiểm tra đánh dấu đáp án đúng (*A., A*., *a), [ĐÚNG], <u>...</u>)
        const parsedLine = parseOptionMarker(line);
        line = parsedLine.line;
        const isCorrectLine = parsedLine.isCorrect;

        const isQuestionHeader = /^(?:Câu|Bài)\s+\d+[\.:]?/i.test(line);
        const isOptionLine = /^[A-Da-d][\.\)]\s+/.test(line);
        const isDottedLine = /^\.{10,}$/.test(line.trim());

        // Nếu chọn Equation Word (OMML) hoặc MathType (OLE), dùng OOXML để chèn từng đoạn chuẩn đẹp
        const lineOoxmlOpts = {
          underlineLabel: isCorrectLine && underlineCorrect,
          boldPrefix: isQuestionHeader || isOptionLine,
          indentLeftTwips: isOptionLine ? 280 : 0,
          spaceBeforeTwips: isQuestionHeader && hasInsertedAny ? 120 : isDottedLine ? 20 : 0,
          spaceAfterTwips: isOptionLine ? 40 : isDottedLine ? 80 : 60,
        };

        if (
          await tryInsertParagraphOoxml((mode) =>
            buildWordParagraphOoxml(line, { ...lineOoxmlOpts, formulaMode: mode })
          )
        ) {
          continue;
        }

        const fallbackTransform =
          transformText ??
          (formulaMode === 'omml' || formulaMode === 'mathtype'
            ? convertLatexToUnicode
            : undefined);
        const finalLine = fallbackTransform ? fallbackTransform(line) : line;
        const para = hasInsertedAny
          ? cursor.insertParagraph(finalLine, window.Word.InsertLocation.after)
          : (() => {
              const r = cursor.insertText(finalLine, window.Word.InsertLocation.replace);
              return r.paragraphs.getFirst();
            })();

        para.alignment = window.Word.Alignment?.left ?? 'Left';
        para.spaceBefore = isQuestionHeader && hasInsertedAny ? 6 : 0;
        para.spaceAfter = isOptionLine ? 2 : 4;
        if (isOptionLine) {
          para.leftIndent = 14;
        }
        if (isCorrectLine && underlineCorrect) {
          const optMatch = finalLine.match(/^[A-Da-d][\.\)]/);
          if (optMatch) {
            para.font.underline = window.Word.UnderlineType?.single ?? 'Single';
          }
        }
        const nextCursor = para.getRange(window.Word.RangeLocation.end);
        await context.sync();
        cursor = nextCursor;
        hasInsertedAny = true;
      }
    });

    return {
      mode: 'word',
      message:
        imagesInserted > 0
          ? `Đã chèn nội dung và ${imagesInserted} hình minh họa 300 DPI vào Word!`
          : 'Đã chèn nội dung vào tài liệu Word!',
      imagesInserted,
    };
  }

  // Fallback trình duyệt: làm sạch thẻ vẽ, cân chỉnh A/B/C/D & sao chép text
  const filteredLines = lines.filter(
    (l) =>
      !/^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT|VẼ_CỔNG_PARABOL|VE_CONG_PARABOL|VẼ_PARABOL_THỰC_TẾ|VE_PARABOL_THUC_TE|PARABOLIC_ARCH)\s*:/i.test(
        l
      ) && !/^\s*\[(?:HÌNH|HINH|IMAGE)[_\s]+\d+\]\s*$/i.test(l)
  );
  const formattedClipboardLines: string[] = [];
  for (let i = 0; i < filteredLines.length; i++) {
    const fourOptions = tryConsumeFourMcqOptions(filteredLines, i);
    if (fourOptions) {
      const { rows } = layoutMcqOptions(fourOptions);
      for (const row of rows) {
        formattedClipboardLines.push(
          row.map((opt) => (transformText ? transformText(opt.line) : opt.line)).join('\t')
        );
      }
      i += 3;
      continue;
    }
    const clean = parseOptionMarker(filteredLines[i]).line;
    formattedClipboardLines.push(transformText ? transformText(clean) : clean);
  }
  const cleanLines = formattedClipboardLines.join('\n');

  await navigator.clipboard.writeText(cleanLines);
  return {
    mode: 'clipboard',
    message: 'Đang ở chế độ xem trước: Đã sao chép nội dung vào Clipboard (Ctrl + V vào Word).',
    imagesInserted: 0,
  };
}
