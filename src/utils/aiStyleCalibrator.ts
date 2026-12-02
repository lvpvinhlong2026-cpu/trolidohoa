/**
 * Tiện ích dùng AI (Gemini Vision) phân tích ảnh mẫu tải lên
 * để cân chỉnh tự động phong cách đồ thị, bảng biến thiên và kích thước chèn Word.
 */

import { MathFontChoice, MathStrokeChoice } from '../components/MathFontSelector';

export interface AiCalibrationResult {
  detectedKind: 'graph' | 'bbt' | 'other';
  expression?: string | null;
  fontChoice: MathFontChoice;
  strokeChoice: MathStrokeChoice;
  curveColor?: string;
  curveWidth?: number;
  axisWidth?: number;
  showGrid?: boolean;
  showExtrema?: boolean;
  showIntersections?: boolean;
  showAsymptotes?: boolean;
  showExtremaDots?: boolean;
  isBoldLabels?: boolean;
  isItalic?: boolean;
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
  recommendedWidthCm?: number;
  explanation: string;
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Không thể đọc dữ liệu ảnh mẫu.'));
      }
    };
    reader.onerror = () => reject(new Error('Lỗi đọc file ảnh mẫu.'));
    reader.readAsDataURL(file);
  });
}

function extractJsonObject(rawText: string): any {
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('AI không trả về đúng định dạng JSON cân chỉnh.');
  }
  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
}

export async function calibrateStyleFromSampleImage(params: {
  imageDataUrl: string;
  currentTab: 'graph' | 'bbt';
  detectExpression?: boolean;
  apiKey?: string;
}): Promise<AiCalibrationResult> {
  const { imageDataUrl, currentTab, detectExpression = false, apiKey } = params;

  const savedKey =
    apiKey?.trim() ||
    (typeof window !== 'undefined'
      ? localStorage.getItem('gemini_api_key') || localStorage.getItem('lvp_gemini_api_key') || ''
      : '');

  const prompt = `Bạn là chuyên gia đồ họa toán học SGK Việt Nam (GDPT 2018).
Hãy phân tích hình ảnh mẫu đính kèm để cân chỉnh thông số vẽ sao cho giống hệt phong cách của mẫu.

Ngữ cảnh hiện tại người dùng đang mở tab: "${currentTab === 'graph' ? 'Đồ thị hàm số 2D' : 'Bảng biến thiên'}".
${detectExpression ? 'Nếu nhận diện được biểu thức hàm số y = f(x) từ hình mẫu (dạng đa thức bậc 2, bậc 3, bậc 4 trùng phương, phân thức (ax+b)/(cx+d) hoặc (ax^2+bx+c)/(dx+e)), hãy ghi vào trường "expression" theo cú pháp máy tính như "x^3 - 3x + 2" hoặc "(2x-1)/(x-1)". Nếu không chắc chắn, để null.' : 'Không cần đoán biểu thức, hãy đặt "expression": null.'}

Chỉ trả về DUY NHẤT một đối tượng JSON hợp lệ (không giải thích ngoài JSON) theo schema sau:
{
  "detectedKind": "graph" | "bbt" | "other",
  "expression": string | null,
  "fontChoice": "times" | "latex",
  "strokeChoice": "thin" | "standard" | "bold",
  "curveColor": "#000000" (mã màu hex của đường cong/nét chính trong mẫu),
  "curveWidth": number (từ 1.5 đến 3.5),
  "axisWidth": number (từ 1.2 đến 2.5),
  "showGrid": boolean (có lưới ô vuông tọa độ hay không),
  "showExtrema": boolean (có đường gióng nét đứt / tọa độ cực trị hay không),
  "showIntersections": boolean (có đánh dấu số giao điểm trục Ox, Oy hay không),
  "showAsymptotes": boolean (có đường tiệm cận hay không),
  "showExtremaDots": boolean (có chấm tròn đen tại điểm cực trị hay không),
  "isBoldLabels": boolean (chữ số/nhãn có in đậm không),
  "isItalic": boolean (chữ cái x, y, O có in nghiêng không),
  "xMin": number (giới hạn trái trục Ox, ví dụ -4 hoặc -5),
  "xMax": number (giới hạn phải trục Ox, ví dụ 4 hoặc 5),
  "yMin": number (giới hạn dưới trục Oy, ví dụ -4 hoặc -5),
  "yMax": number (giới hạn trên trục Oy, ví dụ 4 hoặc 5),
  "recommendedWidthCm": 6 | 8 | 10 | 12 (kích thước chiều rộng khuyên dùng khi chèn vào Word),
  "explanation": "Mô tả ngắn gọn bằng tiếng Việt (1-2 câu) những gì đã cân chỉnh theo mẫu."
}`;

  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      imageBase64: imageDataUrl,
      temperature: 0.1,
      topP: 0.2,
      ...(savedKey ? { apiKey: savedKey } : {}),
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error || `Lỗi API (${response.status})`);
  }
  if (!data?.text) {
    throw new Error('AI không trả về dữ liệu.');
  }

  const parsed = extractJsonObject(data.text);

  const clampNum = (val: any, min: number, max: number, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  const allowedWidths = [6, 8, 10, 12];
  const rawWidth = Number(parsed.recommendedWidthCm);
  const recommendedWidthCm = allowedWidths.includes(rawWidth) ? rawWidth : 8;

  return {
    detectedKind:
      parsed.detectedKind === 'graph' || parsed.detectedKind === 'bbt'
        ? parsed.detectedKind
        : 'other',
    expression: typeof parsed.expression === 'string' && parsed.expression.trim() ? parsed.expression.trim() : null,
    fontChoice: parsed.fontChoice === 'latex' ? 'latex' : 'times',
    strokeChoice:
      parsed.strokeChoice === 'thin' || parsed.strokeChoice === 'bold'
        ? parsed.strokeChoice
        : 'standard',
    curveColor:
      typeof parsed.curveColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(parsed.curveColor)
        ? parsed.curveColor
        : '#000000',
    curveWidth: clampNum(parsed.curveWidth, 1.4, 3.8, 2.5),
    axisWidth: clampNum(parsed.axisWidth, 1.0, 2.8, 2.0),
    showGrid: typeof parsed.showGrid === 'boolean' ? parsed.showGrid : true,
    showExtrema: typeof parsed.showExtrema === 'boolean' ? parsed.showExtrema : true,
    showIntersections: typeof parsed.showIntersections === 'boolean' ? parsed.showIntersections : true,
    showAsymptotes: typeof parsed.showAsymptotes === 'boolean' ? parsed.showAsymptotes : true,
    showExtremaDots: typeof parsed.showExtremaDots === 'boolean' ? parsed.showExtremaDots : false,
    isBoldLabels: typeof parsed.isBoldLabels === 'boolean' ? parsed.isBoldLabels : true,
    isItalic: typeof parsed.isItalic === 'boolean' ? parsed.isItalic : true,
    xMin: clampNum(parsed.xMin, -12, -1, -5),
    xMax: clampNum(parsed.xMax, 1, 12, 5),
    yMin: clampNum(parsed.yMin, -12, -1, -5),
    yMax: clampNum(parsed.yMax, 1, 12, 5),
    recommendedWidthCm,
    explanation:
      typeof parsed.explanation === 'string' && parsed.explanation.trim()
        ? parsed.explanation.trim()
        : 'Đã cân chỉnh thông số đồ họa theo hình mẫu tải lên.',
  };
}
