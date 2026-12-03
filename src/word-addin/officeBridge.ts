/**
 * Cầu nối giao tiếp giữa Trợ Lý Đồ Họa Toán Học và Microsoft Word (Office.js)
 * Hỗ trợ chạy thực tế trong Word Taskpane và chế độ xem trước trên trình duyệt.
 */
import { buildWordParagraphOoxml } from '../utils/latexToOoxml';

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
  formulaMode: 'omml' | 'latex' | 'unicode';
  underlineCorrect: boolean;
  autoDrawGraphs: boolean;
  widthCm?: number;
  transformText?: (text: string) => string;
  renderVisualBlob?: (kind: 'graph' | 'bbt', expr: string) => Promise<Blob | null>;
}

/**
 * Chèn nội dung do AI soạn vào Word, hỗ trợ gạch chân đáp án đúng và tự động vẽ hình minh họa 300 DPI.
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
  } = options;

  // Tách các phương án bị dính trên cùng 1 dòng (vd: "đúng hay sai?a) ..." hoặc "... (Đúng)b) ...")
  const preprocessed = rawContent
    .replace(/\r\n/g, '\n')
    .replace(/([^\n])\s*(\*?[A-D]\.\s+)/g, '$1\n$2')
    .replace(/([^\n])\s*(\*?[a-d]\)\s+)/g, '$1\n$2');

  const lines = preprocessed
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.trim() !== '' || (idx > 0 && arr[idx - 1].trim() !== ''));

  let imagesInserted = 0;

  if (typeof window !== 'undefined' && window.Word && typeof window.Word.run === 'function') {
    await window.Word.run(async (context: any) => {
      let cursor = context.document.getSelection();
      cursor.insertText('', window.Word.InsertLocation.replace);
      let hasInsertedAny = false;

      for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (!line.trim()) continue;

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

        // Kiểm tra đánh dấu đáp án đúng (*A., A*., *a), [ĐÚNG], <u>...</u>)
        let isCorrectLine = false;
        if (/^\s*\*([A-Da-d]\s*[\.\)])/i.test(line)) {
          isCorrectLine = true;
          line = line.replace(/^\s*\*([A-Da-d]\s*[\.\)])/, '$1');
        } else if (/^\s*([A-Da-d])\*\s*([\.\)])/i.test(line)) {
          isCorrectLine = true;
          line = line.replace(/^\s*([A-Da-d])\*\s*([\.\)])/, '$1$2');
        }
        if (/\[ĐÚNG\]/i.test(line)) {
          isCorrectLine = true;
          line = line.replace(/\s*\[ĐÚNG\]/gi, '');
        }
        if (/<u>([\s\S]*?)<\/u>/i.test(line)) {
          isCorrectLine = true;
          line = line.replace(/<\/?u>/gi, '');
        }

        const isQuestionHeader = /^(?:Câu|Bài)\s+\d+[\.:]?/i.test(line);
        const isOptionLine = /^[A-Da-d][\.\)]\s+/.test(line);

        // Nếu chọn Equation Word (OMML), dùng OOXML để chèn từng đoạn chuẩn đẹp
        if (formulaMode === 'omml') {
          try {
            const ooxml = buildWordParagraphOoxml(line, {
              underlineLabel: isCorrectLine && underlineCorrect,
              boldPrefix: isQuestionHeader || isOptionLine,
              indentLeftTwips: isOptionLine ? 320 : 0,
              spaceBeforeTwips: isQuestionHeader && hasInsertedAny ? 120 : 0,
              spaceAfterTwips: isOptionLine ? 40 : 60,
            });
            const para = hasInsertedAny
              ? cursor.insertParagraph('', window.Word.InsertLocation.after)
              : cursor.getParagraphs().getFirstOrNullObject();
            const targetRange = hasInsertedAny
              ? para.getRange(window.Word.RangeLocation.whole)
              : cursor;
            const ooxmlRange = targetRange.insertOoxml(ooxml, window.Word.InsertLocation.replace);
            cursor = ooxmlRange.getRange(window.Word.RangeLocation.end);
            hasInsertedAny = true;
            continue;
          } catch {
            // Fallback sang insertText nếu Word từ chối OOXML
          }
        }

        const finalLine = transformText ? transformText(line) : line;
        const para = hasInsertedAny
          ? cursor.insertParagraph(finalLine, window.Word.InsertLocation.after)
          : (() => {
              const r = cursor.insertText(finalLine, window.Word.InsertLocation.replace);
              return r.paragraphs.getFirst();
            })();

        para.spaceBefore = isQuestionHeader && hasInsertedAny ? 6 : 0;
        para.spaceAfter = isOptionLine ? 2 : 4;
        if (isOptionLine) {
          para.leftIndent = 16;
        }
        if (isCorrectLine && underlineCorrect) {
          const optMatch = finalLine.match(/^[A-Da-d][\.\)]/);
          if (optMatch) {
            const labelRanges = para.search(optMatch[0], { matchCase: true });
            labelRanges.load('items');
            // Đánh dấu gạch chân trên đoạn nếu không tìm riêng nhãn
            para.font.underline = window.Word.UnderlineType?.single ?? 'Single';
          }
        }
        cursor = para.getRange(window.Word.RangeLocation.end);
        hasInsertedAny = true;
      }

      await context.sync();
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

  // Fallback trình duyệt: làm sạch thẻ vẽ & sao chép text
  const cleanLines = lines
    .filter((l) => !/^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT)\s*:/i.test(l))
    .map((l) => {
      let clean = l
        .replace(/^\s*\*([A-D]\s*[\.\)])/, '$1')
        .replace(/^\s*([A-D])\*\s*([\.\)])/, '$1$2')
        .replace(/\s*\[ĐÚNG\]/gi, '')
        .replace(/<\/?u>/gi, '');
      return transformText ? transformText(clean) : clean;
    })
    .join('\n');

  await navigator.clipboard.writeText(cleanLines);
  return {
    mode: 'clipboard',
    message: 'Đang ở chế độ xem trước: Đã sao chép nội dung vào Clipboard (Ctrl + V vào Word).',
    imagesInserted: 0,
  };
}
