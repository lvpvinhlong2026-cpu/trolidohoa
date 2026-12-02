/**
 * Cầu nối giao tiếp giữa Trợ Lý Đồ Họa Toán Học và Microsoft Word (Office.js)
 * Hỗ trợ chạy thực tế trong Word Taskpane và chế độ xem trước trên trình duyệt.
 */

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
