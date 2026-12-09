import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ClipboardList,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  KeyRound,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import MathJaxRenderer from '../components/MathJaxRenderer';
import {
  compressImageForAi,
  extractLessonFromFile,
  ExtractedLessonImage,
  resolveAiAutoCrops,
} from '../utils/lessonFileExtractor';
import { convertLatexToUnicode } from '../utils/examTools';
import {
  renderAiVisualAsset,
  stripRedundantMarkdownBbt,
} from '../utils/aiVisualRenderer';
import {
  DEFAULT_GEMINI_MODELS,
  discoverDirectModels,
  formatFriendlyGeminiError,
  INVALID_LEGACY_MODELS,
  isFreeTierUnavailableError,
  isQuotaError,
  readStoredApiKeys,
  STORAGE_KEYS_ID,
  STORAGE_MODEL_ID,
} from '../utils/geminiClientHelpers';
import { insertAiContentIntoWord } from './officeBridge';
import { exportExamToDocxBlob } from '../utils/docxExporter';
import { WordFormulaMode } from '../utils/latexToOoxml';

const DOTTED_LINE =
  '................................................................................';

function expandDottedLines(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const m = line.match(/^\s*\[(?:DÒNG_KẺ|DONG_KE)\s*:\s*(\d+)\]\s*$/i);
      if (!m) return line;
      const count = Math.max(1, Math.min(15, Number(m[1]) || 4));
      return Array.from({ length: count }, () => DOTTED_LINE).join('\n');
    })
    .join('\n');
}

function extractGeminiCandidateText(payload: any): string {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
    .map((p: any) => p.text)
    .join('');
}

const SUBJECT_OPTIONS = [
  'Toán',
  'Vật lí',
  'Hóa học',
  'Sinh học',
  'Tin học',
  'Ngữ văn',
  'Lịch sử',
  'Địa lí',
  'Tiếng Anh',
  'GDKT & PL',
  'Công nghệ',
] as const;

const GRADE_OPTIONS = ['10', '11', '12'] as const;

interface WorksheetBuilderPanelProps {
  isWordHost: boolean;
  widthCm: number;
  hidePasteButton?: boolean;
  hideSubjectGrade?: boolean;
  renderVisualBlob?: (kind: 'graph' | 'bbt', expr: string) => Promise<Blob | null>;
  onToast: (text: string, type?: 'success' | 'error' | 'info') => void;
}

export default function WorksheetBuilderPanel({
  isWordHost,
  widthCm,
  hidePasteButton = false,
  hideSubjectGrade = true,
  renderVisualBlob,
  onToast,
}: WorksheetBuilderPanelProps) {
  const [subject, setSubject] = useState<string>('Toán');
  const [grade, setGrade] = useState<string>('12');

  const [includeTheory, setIncludeTheory] = useState<boolean>(true);
  const [includeFillBlanks, setIncludeFillBlanks] = useState<boolean>(true);
  const [includeHomework, setIncludeHomework] = useState<boolean>(true);
  const [levels, setLevels] = useState<{
    biet: boolean;
    hieu: boolean;
    vandung: boolean;
  }>({ biet: true, hieu: true, vandung: true });

  const [extraNote, setExtraNote] = useState<string>('');
  const [lessonFileName, setLessonFileName] = useState<string>('');
  const [lessonText, setLessonText] = useState<string>('');
  const [lessonImages, setLessonImages] = useState<ExtractedLessonImage[]>([]);
  const [worksheetImages, setWorksheetImages] = useState<ExtractedLessonImage[]>([]);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);

  const [showApiKeys, setShowApiKeys] = useState<boolean>(false);
  const [apiKeysText, setApiKeysText] = useState<string>(() => readStoredApiKeys());

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [streamedChars, setStreamedChars] = useState<number>(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const [formulaMode, setFormulaMode] = useState<WordFormulaMode>('mathtype');
  const [showMathTypeHelp, setShowMathTypeHelp] = useState<boolean>(false);
  const [isInserting, setIsInserting] = useState<boolean>(false);
  const [isExportingDocx, setIsExportingDocx] = useState<boolean>(false);
  const [resultText, setResultText] = useState<string>('');
  const [renderedFigures, setRenderedFigures] = useState<
    { id: string; kind: 'graph' | 'bbt'; expr: string; dataUrl: string }[]
  >([]);
  const [viewMode, setViewMode] = useState<'preview' | 'raw'>('preview');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorIsQuota, setErrorIsQuota] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!resultText.trim()) {
      setRenderedFigures([]);
      return;
    }

    let cancelled = false;
    const lines = resultText.replace(/\r\n/g, '\n').split('\n');
    const tags: { kind: 'graph' | 'bbt'; expr: string }[] = [];
    for (const line of lines) {
      const m = line.match(
        /^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT)\s*:\s*([^\]]+)\]\s*$/i
      );
      if (m) {
        tags.push({ kind: /BBT/i.test(line) ? 'bbt' : 'graph', expr: m[1].trim() });
      }
    }

    if (tags.length === 0) {
      setRenderedFigures([]);
      return;
    }

    (async () => {
      const figs: { id: string; kind: 'graph' | 'bbt'; expr: string; dataUrl: string }[] = [];
      for (let i = 0; i < tags.length; i++) {
        const t = tags[i];
        let dataUrl = '';
        if (renderVisualBlob) {
          const blob = await renderVisualBlob(t.kind, t.expr);
          if (blob) {
            dataUrl = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () =>
                resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.readAsDataURL(blob);
            });
          }
        } else {
          const asset = await renderAiVisualAsset(t.kind, t.expr);
          if (asset) dataUrl = asset.dataUrl;
        }
        if (dataUrl && !cancelled) {
          figs.push({
            id: `fig_${figs.length + 1}`,
            kind: t.kind,
            expr: t.expr,
            dataUrl,
          });
        }
      }
      if (!cancelled) setRenderedFigures(figs);
    })();

    return () => {
      cancelled = true;
    };
  }, [resultText]);

  const parsedKeysCount = apiKeysText
    .split(/[\n,;]+/)
    .map((k) => k.trim())
    .filter(Boolean).length;

  const handleSaveApiKeys = (value: string) => {
    setApiKeysText(value);
    try {
      localStorage.setItem(STORAGE_KEYS_ID, value);
    } catch {
      // ignore
    }
  };

  const handleUploadLesson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsExtracting(true);
    setLessonFileName(file.name);
    try {
      const extracted = await extractLessonFromFile(file);
      setLessonText(extracted.text);
      setLessonImages(extracted.images);

      const parts: string[] = [];
      if (extracted.text) parts.push(`${extracted.text.length} ký tự`);
      if (extracted.images.length > 0) parts.push(`${extracted.images.length} hình ảnh`);
      if (extracted.notice) {
        onToast(extracted.notice, 'info');
      } else if (parts.length > 0) {
        onToast(`Đã nạp ${file.name} (${parts.join(', ')}).`, 'success');
      } else {
        onToast(`Đã nạp tệp ${file.name}.`, 'info');
      }
    } catch (err: any) {
      onToast(
        err?.message || `Không thể đọc tệp ${file.name}. Hãy thử .docx, .pdf hoặc ảnh.`,
        'error'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const handlePasteImage = async () => {
    try {
      if (navigator.clipboard && 'read' in navigator.clipboard) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const reader = new FileReader();
            reader.onload = () => {
              const dataUrl = typeof reader.result === 'string' ? reader.result : '';
              if (!dataUrl) return;
              const nextIdx = lessonImages.length + 1;
              const newImg: ExtractedLessonImage = {
                id: `image_${nextIdx}`,
                tag: `[HÌNH_${nextIdx}]`,
                dataUrl,
                label: `Ảnh dán ${nextIdx}`,
              };
              setLessonImages((prev) => [...prev, newImg]);
              if (!lessonFileName) setLessonFileName('Ảnh bài học dán từ Clipboard');
              onToast(`Đã thêm ${newImg.tag} từ Clipboard!`, 'success');
            };
            reader.readAsDataURL(blob);
            return;
          }
        }
      }
      onToast('Clipboard không có hình ảnh. Hãy chụp màn hình rồi bấm Ctrl+V hoặc chọn tệp.', 'info');
    } catch {
      onToast('Không thể đọc Clipboard. Hãy dùng nút Tải tệp bài học.', 'info');
    }
  };

  const buildWorksheetPrompt = (): string => {
    const selectedLevels = [
      levels.biet ? 'Biết' : '',
      levels.hieu ? 'Hiểu' : '',
      levels.vandung ? 'Vận dụng' : '',
    ].filter(Boolean);
    const levelText =
      selectedLevels.length > 0 ? selectedLevels.join(' -> ') : 'Biết -> Hiểu -> Vận dụng';

    const imageList =
      lessonImages.length > 0
        ? lessonImages.map((img) => `${img.tag} (${img.label})`).join(', ')
        : '';

    const roleLine = hideSubjectGrade
      ? 'Bạn là Chuyên gia Giáo dục tùy theo bộ môn và khối lớp trong tài liệu đính kèm, Chuyên gia giảng dạy theo phương pháp mới (dạy học tích cực, phát triển phẩm chất và năng lực học sinh), am hiểu sâu sắc Chương trình GDPT 2018 và Chuyên gia Thiết kế Phiếu học tập.'
      : `Bạn là Chuyên gia Giáo dục tùy theo từng bộ môn (hiện tại: ${subject} THPT), Chuyên gia giảng dạy theo phương pháp mới (dạy học tích cực, phát triển phẩm chất và năng lực học sinh), am hiểu sâu sắc Chương trình GDPT 2018 (bộ sách Kết nối tri thức với cuộc sống - Lớp ${grade}) và Chuyên gia Thiết kế Phiếu học tập.`;

    const hasUploadedLesson = Boolean(
      lessonText.trim() || lessonImages.length > 0
    );
    const wsGroundingRule = hasUploadedLesson
      ? '- NGUYÊN TẮC NGUỒN KIẾN THỨC BẮT BUỘC (CÓ TỆP TẢI LÊN): Tuyệt đối dựa hoàn toàn vào kiến thức, định nghĩa, công thức và ví dụ trong tệp bài học đã tải lên; TUYỆT ĐỐI KHÔNG tự ý sáng tác kiến thức ngoài tệp.'
      : '- NGUYÊN TẮC NGUỒN KIẾN THỨC BẮT BUỘC (KHÔNG CÓ TỆP TẢI LÊN): Tuyệt đối bám sát nội dung, thuật ngữ và chuẩn kiến thức của bộ sách giáo khoa "Kết nối tri thức với cuộc sống" (Chương trình GDPT 2018).';

    return [
      roleLine,
      'Nhiệm vụ: Dựa vào nội dung bài học / sách giáo khoa đính kèm bên dưới, hãy thiết kế một PHIẾU HỌC TẬP hoàn chỉnh, khoa học và dễ hiểu dành cho HỌC SINH TỪ TRUNG BÌNH YẾU TRỞ LÊN đều có thể tự đọc, làm theo và hoàn thành được.',
      'Yêu cầu thiết kế BẮT BUỘC:',
      wsGroundingRule,
      '- Ngôn ngữ gần gũi, trình bày mạch lạc, chia nhỏ các bước tư duy để học sinh trung bình yếu không bị ngợp.',
      includeFillBlanks
        ? '- Có xen kẽ các chỗ trống điền khuyết (`...`) ở những ý chốt hoặc bước tính toán đơn giản để học sinh tự tay điền vào phiếu.'
        : '',
      includeTheory
        ? '- **PHẦN I. KIẾN THỨC TRỌNG TÂM (Tóm tắt lí thuyết)**: Tóm tắt thật ngắn gọn, cô đọng, trực quan các định nghĩa, công thức, dấu hiệu nhận biết cốt lõi của bài học.'
        : '- Không cần tóm tắt lí thuyết dài dòng; nhắc lại ngắn gọn công thức ngay trước khi làm ví dụ.',
      `- **PHẦN II. CÁC VÍ DỤ & BÀI TẬP MINH HỌA** (Phân tầng rõ theo tiến trình: **${levelText}**):`,
      '  + Ghi rõ nhãn mức độ cho từng ví dụ (vd: `[Mức độ: Biết]`, `[Mức độ: Hiểu]`, `[Mức độ: Vận dụng]`), độ khó tăng dần vừa sức.',
      '  + Mỗi ví dụ gồm: Đề bài rõ ràng + **Hướng dẫn giải từng bước** (tường minh, không nhảy bước).',
      includeHomework
        ? '- **PHẦN III. BÀI TẬP VỀ NHÀ (Học sinh tự luyện)**:\n' +
          `  + Thiết kế sẵn bộ bài tập về nhà phù hợp với tiến trình mức độ (**${levelText}**), đề bài rõ ràng, KHÔNG ghi lời giải sẵn.\n` +
          '  + Ngay dưới mỗi bài tập (hoặc từng ý a, b, c...), BẮT BUỘC chừa sẵn phần trống để học sinh tự viết lời giải bằng thẻ `[DÒNG_KẺ: N]` đặt trên 1 dòng riêng (KHÔNG cần tự gõ nhiều dòng dấu chấm để tiết kiệm dung lượng).\n' +
          '  + AI tự ước lượng số dòng N hợp lý theo độ dài lời giải của từng câu (ví dụ: câu ngắn/Biết dùng `[DÒNG_KẺ: 3]` hoặc `[DÒNG_KẺ: 4]`, câu Hiểu dùng `[DÒNG_KẺ: 6]`, câu Vận dụng dùng `[DÒNG_KẺ: 9]`).'
        : '',
      '- Mọi công thức toán học đặt trong cặp `$...$` hoặc `$$...$$` theo chuẩn LaTeX (không để khoảng trắng thừa sát dấu `$`).',
      '- TỰ ĐỘNG VẼ BẢNG BIẾN THIÊN, ĐỒ THỊ HÀM SỐ & HÌNH HỌC (QUAN TRỌNG):',
      '  + TUYỆT ĐỐI SỬ DỤNG SỐ NGUYÊN: Mọi số liệu xuất hiện trên đồ thị, bảng biến thiên và hình vẽ (hệ số hàm số, nghiệm, điểm cực trị, giá trị cực trị, tiệm cận, tọa độ các điểm, độ dài cạnh, số đo góc, nhãn số trên trục tọa độ...) PHẢI TUYỆT ĐỐI LÀ SỐ NGUYÊN (không dùng số thập phân hay phân số lẻ).',
      '  + TUYỆT ĐỐI KHÔNG dùng bảng Markdown (`| x | y\' | y |`) để vẽ bảng biến thiên.',
      '  + Khi cần Bảng biến thiên hoặc Đồ thị của một hàm số cụ thể (bậc 2, bậc 3, trùng phương, phân thức 1/1 hoặc 2/1), BẮT BUỘC đặt 1 dòng riêng với cú pháp đại số thuần túy (KHÔNG dùng `\\frac`): `[VẼ_BBT: biểu_thức_f(x)]` hoặc `[VẼ_ĐỒ_THỊ: biểu_thức_f(x)]` (ví dụ: `[VẼ_BBT: x^3 - 3x^2 + 2]`, `[VẼ_ĐỒ_THỊ: (x^2-2x+2)/(x-1)]`).',
      '  + Nếu bài toán thực tế về cổng / vòm parabol (cổng chào, giàn giáo, khung cửa, xe tải đi qua hầm...), TUYỆT ĐỐI KHÔNG tự viết `<svg>` bằng tay mà BẮT BUỘC đặt 1 dòng riêng: `[VẼ_CỔNG_PARABOL: width=8 | height=? | innerWidth=4 | innerHeight=3 | labels=A,B,C,D | unit=m]` (hoặc `pointDist=1 | pointHeight=3 | labels=A,B,M | unit=m`) để hệ thống tự giải phương trình và vẽ chính xác 100%. Khi `CD > 0`, viết "chạm vào thành cổng parabol" (không viết "chạm đỉnh parabol").',
      '  + Khi cần hình vẽ Hình học khác (tam giác, đường tròn, hình chóp, lăng trụ, hình hộp...) mà không cắt từ ảnh SGK, hãy tự vẽ bằng khối SVG đen trắng chuẩn trên nền trắng đặt trong thẻ:\n    [VẼ_HÌNH:\n    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">...</svg>\n    ]\n    (nét chính `#111827` `stroke-width="1.8"`, nét khuất `stroke-dasharray="5,4"`, không tô màu đỏ/xanh lòe loẹt, tên đỉnh `<text>` cỡ 14px đặt lệch ra ngoài ít nhất 10px không đè nét vẽ. Với đường cong `M x1 y1 Q x0 yc x2 y2` thì `yc = 2*y_đỉnh - y1`. TUYỆT ĐỐI KHÔNG vẽ rơi vào trường hợp đặc biệt/suy biến như để 3 điểm S, A, B thẳng hàng hay tam giác thường thành cân/vuông/đều; phải chọn phối cảnh 3D tách biệt các cạnh, vd đáy A(95,120), D(275,120), B(45,190), C(225,190), S(135,28), và tính toán chính xác tọa độ toán học cho trung điểm, trọng tâm, giao điểm trước khi xuất SVG).',
      imageList
        ? `- TỰ ĐỘNG CẮT HÌNH ẢNH CẦN THIẾT TỪ TÀI LIỆU ĐÃ TẢI LÊN (Hiện có: ${imageList}):\n` +
          '  + Nếu ảnh đính kèm là cả trang sách giáo khoa / trang PDF hoặc chứa nhiều hình lẫn chữ, TUYỆT ĐỐI KHÔNG chèn nguyên cả trang (không viết [HÌNH_1]).\n' +
          '  + Thay vào đó, bạn hãy TỰ CẮT đúng khung hình vẽ/đồ thị/bảng biểu cần dùng bằng 1 dòng riêng với cú pháp chính xác:\n' +
          '    [CẮT_HÌNH: số_ảnh | ymin, xmin, ymax, xmax | mô_tả_ngắn]\n' +
          '    (trong đó số_ảnh là 1, 2, 3... theo thứ tự ảnh đính kèm; ymin, xmin, ymax, xmax là tọa độ khung hình chuẩn hóa từ 0 đến 1000, ôm SÁT mép hình vẽ và nhãn tên hình nếu cần, KHÔNG lấy dư khoảng trắng bên dưới và KHÔNG dính chữ văn bản xung quanh, ví dụ: [CẮT_HÌNH: 1 | 35, 730, 195, 910 | Hình 1.2: Đồ thị y = x^2]).\n' +
          '  + Chỉ dùng trực tiếp [HÌNH_1] nếu ảnh đó đã là một hình vẽ đơn lẻ sẵn (không phải cả trang sách).'
        : '',
      lessonText ? `\nNội dung bài học / SGK tải lên:\n${lessonText}` : '',
      extraNote.trim() ? `\nGhi chú thêm của giáo viên:\n${extraNote.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };

  const callGeminiDirect = async (
    fullPrompt: string,
    compressedImages: string[],
    outerSignal: AbortSignal,
    onChunk: (charCount: number) => void
  ): Promise<string> => {
    const keys = apiKeysText
      .split(/[\n,;]+/)
      .map((k) => k.trim())
      .filter(Boolean);
    if (keys.length === 0) {
      throw new Error('Chưa có Gemini API Key. Bấm nút "API Key" ở góc trên để dán key vào.');
    }

    const parts: any[] = [{ text: fullPrompt }];
    for (const dataUrl of compressedImages) {
      const match = dataUrl.match(/^data:([^;]+);base64,/);
      const mimeType = match ? match[1] : 'image/jpeg';
      const data = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      parts.push({ inlineData: { mimeType, data } });
    }

    let cachedModel = '';
    try {
      const stored = localStorage.getItem(STORAGE_MODEL_ID) || '';
      cachedModel = INVALID_LEGACY_MODELS.has(stored) ? '' : stored;
      if (!cachedModel && stored) {
        localStorage.removeItem(STORAGE_MODEL_ID);
      }
    } catch {
      // ignore
    }

    const models = Array.from(
      new Set([cachedModel, ...DEFAULT_GEMINI_MODELS].filter(Boolean))
    );
    const deadModels = new Set<string>();
    const deadKeys = new Set<string>();
    let lastErr = '';

    const tryModelsForKey = async (
      key: string,
      modelList: string[]
    ): Promise<string | null> => {
      for (const model of modelList) {
        if (deadModels.has(model) || deadKeys.has(key) || outerSignal.aborted) continue;
        const supportsThinking = /(?:2\.5|3\.)/i.test(model);
        const attemptConfigs: Record<string, any>[] = supportsThinking
          ? [
              { temperature: 0.35, maxOutputTokens: 8192, thinkingConfig: { thinkingBudget: 0 } },
              { temperature: 0.35, maxOutputTokens: 8192 },
            ]
          : [{ temperature: 0.35, maxOutputTokens: 8192 }];

        for (const genConfig of attemptConfigs) {
          if (outerSignal.aborted) {
            throw new Error('USER_CANCELLED');
          }

          const reqController = new AbortController();
          let abortReason: 'idle' | 'overall' | 'user' | null = null;
          let idleTimer: ReturnType<typeof setTimeout> | null = null;
          const resetIdleTimer = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
              abortReason = 'idle';
              reqController.abort();
            }, 45000);
          };
          const overallTimer = setTimeout(() => {
            abortReason = 'overall';
            reqController.abort();
          }, 150000);
          const onOuterAbort = () => {
            abortReason = 'user';
            reqController.abort();
          };
          outerSignal.addEventListener('abort', onOuterAbort, { once: true });
          resetIdleTimer();

          try {
            const sseUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
            const r = await fetch(sseUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: reqController.signal,
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: genConfig,
              }),
            });

            if (!r.ok) {
              const rawErr = await r.text();
              let errJson: any = null;
              try {
                errJson = JSON.parse(rawErr);
              } catch {
                errJson = null;
              }
              const errMsg = errJson?.error?.message || `HTTP ${r.status}`;
              lastErr = errMsg;
              if (/thinking/i.test(errMsg) && genConfig.thinkingConfig) {
                continue;
              }
              if (r.status === 404 || /not found|not supported|unknown model/i.test(errMsg)) {
                deadModels.add(model);
                if (cachedModel === model) {
                  try {
                    localStorage.removeItem(STORAGE_MODEL_ID);
                  } catch {
                    // ignore
                  }
                }
              } else if (
                r.status === 401 ||
                r.status === 403 ||
                /API_KEY_INVALID|key not valid|permission_denied/i.test(errMsg) ||
                isFreeTierUnavailableError(errMsg)
              ) {
                deadKeys.add(key);
              } else if (r.status === 429 || isQuotaError(errMsg)) {
                if (cachedModel === model) {
                  try {
                    localStorage.removeItem(STORAGE_MODEL_ID);
                  } catch {
                    // ignore
                  }
                }
              }
              break;
            }

            if (r.body && typeof r.body.getReader === 'function') {
              const reader = r.body.getReader();
              const decoder = new TextDecoder('utf-8');
              let sseBuffer = '';
              let fullText = '';

              const processSseLine = (rawLine: string) => {
                const line = rawLine.trim();
                if (!line.startsWith('data:')) return;
                const payloadStr = line.slice(5).trim();
                if (!payloadStr || payloadStr === '[DONE]') return;
                try {
                  const parsed = JSON.parse(payloadStr);
                  const chunkText = extractGeminiCandidateText(parsed);
                  if (chunkText) {
                    fullText += chunkText;
                    onChunk(fullText.length);
                  }
                } catch {
                  // Bỏ qua mảnh JSON chưa hoàn chỉnh
                }
              };

              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                resetIdleTimer();
                sseBuffer += decoder.decode(value, { stream: true });
                const lines = sseBuffer.split(/\r?\n/);
                sseBuffer = lines.pop() ?? '';
                for (const ln of lines) {
                  processSseLine(ln);
                }
              }
              sseBuffer += decoder.decode();
              if (sseBuffer.trim()) {
                for (const ln of sseBuffer.split(/\r?\n/)) {
                  processSseLine(ln);
                }
              }

              if (fullText.trim()) {
                try {
                  localStorage.setItem(STORAGE_MODEL_ID, model);
                } catch {
                  // ignore
                }
                return fullText;
              }
              lastErr = `Model ${model} không trả về nội dung.`;
              break;
            }

            // Fallback non-streaming nếu môi trường không hỗ trợ ReadableStream
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
              abortReason = 'idle';
              reqController.abort();
            }, 90000);
            const fallbackUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
            const rFallback = await fetch(fallbackUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: reqController.signal,
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: genConfig,
              }),
            });
            const json = await rFallback.json();
            const text = extractGeminiCandidateText(json);
            if (rFallback.ok && text) {
              onChunk(text.length);
              try {
                localStorage.setItem(STORAGE_MODEL_ID, model);
              } catch {
                // ignore
              }
              return text;
            }
            const errMsg = json?.error?.message || `HTTP ${rFallback.status}`;
            lastErr = errMsg;
            if (/thinking/i.test(errMsg) && genConfig.thinkingConfig) {
              continue;
            }
            if (rFallback.status === 404 || /not found|not supported|unknown model/i.test(errMsg)) {
              deadModels.add(model);
              if (cachedModel === model) {
                try {
                  localStorage.removeItem(STORAGE_MODEL_ID);
                } catch {
                  // ignore
                }
              }
            } else if (
              rFallback.status === 401 ||
              rFallback.status === 403 ||
              /API_KEY_INVALID|key not valid|permission_denied/i.test(errMsg) ||
              isFreeTierUnavailableError(errMsg)
            ) {
              deadKeys.add(key);
            } else if (rFallback.status === 429 || isQuotaError(errMsg)) {
              if (cachedModel === model) {
                try {
                  localStorage.removeItem(STORAGE_MODEL_ID);
                } catch {
                  // ignore
                }
              }
            }
            break;
          } catch (e: any) {
            if (abortReason === 'user' || outerSignal.aborted) {
              throw new Error('USER_CANCELLED');
            }
            lastErr =
              e?.name === 'AbortError'
                ? `Quá thời gian chờ (${model})`
                : e?.message || String(e);
            break;
          } finally {
            if (idleTimer) clearTimeout(idleTimer);
            clearTimeout(overallTimer);
            outerSignal.removeEventListener('abort', onOuterAbort);
          }
        }
      }
      return null;
    };

    for (const key of keys) {
      if (deadKeys.has(key) || outerSignal.aborted) continue;
      const directResult = await tryModelsForKey(key, models);
      if (directResult) return directResult;

      if (!deadKeys.has(key) && !outerSignal.aborted) {
        const discovered = await discoverDirectModels(key, new Set(models), 6);
        if (outerSignal.aborted) {
          throw new Error('USER_CANCELLED');
        }
        if (discovered.length > 0) {
          const discoveredResult = await tryModelsForKey(key, discovered);
          if (discoveredResult) return discoveredResult;
        }
      }
    }

    if (outerSignal.aborted) {
      throw new Error('USER_CANCELLED');
    }
    throw new Error(`Không gọi được Gemini AI: ${lastErr}`);
  };

  const handleStopGenerate = () => {
    activeAbortRef.current?.abort();
  };

  const handleGenerateWorksheet = async () => {
    if (!lessonText.trim() && lessonImages.length === 0 && !extraNote.trim()) {
      const msg = 'Vui lòng tải tệp bài học (.doc, .docx, .pdf, Ảnh) hoặc dán ảnh trước.';
      setErrorMsg(msg);
      setErrorIsQuota(false);
      onToast(msg, 'error');
      return;
    }

    activeAbortRef.current?.abort();
    const outerController = new AbortController();
    activeAbortRef.current = outerController;

    setErrorMsg(null);
    setErrorIsQuota(false);
    setElapsedSec(0);
    setStreamedChars(0);
    setIsGenerating(true);

    const secTimer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    const finalizeResult = async (rawAiText: string) => {
      const normalized = stripRedundantMarkdownBbt(expandDottedLines(rawAiText));
      const resolved = await resolveAiAutoCrops(normalized, lessonImages);
      setResultText(resolved.processedText);
      setWorksheetImages(resolved.finalImages);
      setViewMode('preview');
      onToast('Đã thiết kế xong Phiếu học tập!', 'success');
    };

    const fullPrompt = buildWorksheetPrompt();
    const compressedImages = await Promise.all(
      lessonImages.slice(0, 4).map((img) => compressImageForAi(img.dataUrl, 1280, 0.78))
    );

    if (outerController.signal.aborted) {
      clearInterval(secTimer);
      setIsGenerating(false);
      onToast('Đã dừng tạo Phiếu học tập.', 'info');
      return;
    }

    let directAttempted = false;
    let directFailedWithNetwork = false;
    let directQuotaErr = '';

    if (parsedKeysCount > 0) {
      directAttempted = true;
      try {
        const directText = await callGeminiDirect(
          fullPrompt,
          compressedImages,
          outerController.signal,
          (chars) => setStreamedChars(chars)
        );
        await finalizeResult(directText);
        clearInterval(secTimer);
        if (activeAbortRef.current === outerController) activeAbortRef.current = null;
        setIsGenerating(false);
        return;
      } catch (directErr: any) {
        const errText = directErr?.message || String(directErr);
        if (outerController.signal.aborted || errText === 'USER_CANCELLED') {
          clearInterval(secTimer);
          if (activeAbortRef.current === outerController) activeAbortRef.current = null;
          setIsGenerating(false);
          onToast('Đã dừng tạo Phiếu học tập.', 'info');
          return;
        }
        if (/failed to fetch|network|cors/i.test(errText)) {
          directFailedWithNetwork = true;
        } else if (isQuotaError(errText)) {
          directQuotaErr = errText;
        } else {
          const formatted = formatFriendlyGeminiError(errText);
          setErrorMsg(formatted.message);
          setErrorIsQuota(formatted.isQuota);
          onToast(formatted.message, 'error');
          clearInterval(secTimer);
          if (activeAbortRef.current === outerController) activeAbortRef.current = null;
          setIsGenerating(false);
          return;
        }
      }
    }

    const reqController = new AbortController();
    let reqAbortReason: 'timeout' | 'user' | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetServerIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        reqAbortReason = 'timeout';
        reqController.abort();
      }, 120000);
    };
    const onOuterAbort = () => {
      reqAbortReason = 'user';
      reqController.abort();
    };
    outerController.signal.addEventListener('abort', onOuterAbort, { once: true });
    resetServerIdleTimer();

    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: reqController.signal,
        body: JSON.stringify({
          prompt: fullPrompt,
          model: 'gemini-2.5-flash',
          apiKey: !directQuotaErr && apiKeysText.trim() ? apiKeysText.trim() : undefined,
          imageBase64: compressedImages[0] || undefined,
          imagesBase64: compressedImages.length > 0 ? compressedImages : undefined,
          temperature: 0.35,
          maxOutputTokens: 8192,
          stream: true,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let sseBuffer = '';
        let accumulated = '';
        let streamErr = '';

        const handleSseLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) return;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') return;
          try {
            const payload = JSON.parse(jsonStr);
            if (typeof payload?.chunk === 'string' && payload.chunk) {
              accumulated += payload.chunk;
              setStreamedChars(accumulated.length);
            }
            if (typeof payload?.error === 'string' && payload.error) {
              streamErr = payload.error;
            }
          } catch {
            // Bỏ qua dòng chưa hoàn chỉnh
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          resetServerIdleTimer();
          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split(/\r?\n/);
          sseBuffer = lines.pop() ?? '';
          for (const ln of lines) {
            handleSseLine(ln);
          }
        }
        sseBuffer += decoder.decode();
        if (sseBuffer.trim()) {
          for (const ln of sseBuffer.split(/\r?\n/)) {
            handleSseLine(ln);
          }
        }

        if (streamErr && !accumulated.trim()) {
          throw new Error(streamErr);
        }
        if (accumulated.trim()) {
          await finalizeResult(accumulated);
          return;
        }
        throw new Error(streamErr || 'Máy chủ không trả về nội dung.');
      }

      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }

      if (res.ok && data?.text) {
        await finalizeResult(data.text);
        return;
      }

      if (
        (!data || res.status === 404 || res.status === 504) &&
        parsedKeysCount > 0 &&
        (!directAttempted || directFailedWithNetwork)
      ) {
        const directText = await callGeminiDirect(
          fullPrompt,
          compressedImages,
          outerController.signal,
          (chars) => setStreamedChars(chars)
        );
        await finalizeResult(directText);
        return;
      }

      throw new Error(directQuotaErr || data?.error || `Lỗi máy chủ (${res.status}).`);
    } catch (err: any) {
      if (reqAbortReason === 'user' || outerController.signal.aborted || err?.message === 'USER_CANCELLED') {
        onToast('Đã dừng tạo Phiếu học tập.', 'info');
        return;
      }
      const rawMsg =
        err?.name === 'AbortError' || reqAbortReason === 'timeout'
          ? 'Quá thời gian chờ (120s). Vui lòng thử lại với phần nội dung ngắn hơn.'
          : directQuotaErr || err?.message || 'Không thể kết nối tới AI.';
      const formatted = formatFriendlyGeminiError(rawMsg);
      setErrorMsg(formatted.message);
      setErrorIsQuota(formatted.isQuota);
      onToast(formatted.message, 'error');
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
      clearInterval(secTimer);
      outerController.signal.removeEventListener('abort', onOuterAbort);
      if (activeAbortRef.current === outerController) {
        activeAbortRef.current = null;
      }
      setIsGenerating(false);
    }
  };

  const handleInsertToWord = async () => {
    if (!resultText.trim()) return;
    setIsInserting(true);
    try {
      const res = await insertAiContentIntoWord(resultText, {
        formulaMode,
        underlineCorrect: false,
        autoDrawGraphs: true,
        widthCm: widthCm || 7,
        transformText: formulaMode === 'unicode' ? convertLatexToUnicode : undefined,
        renderVisualBlob:
          renderVisualBlob ??
          (async (kind, expr) => {
            const asset = await renderAiVisualAsset(kind, expr);
            return asset?.blob ?? null;
          }),
        uploadedImages: (worksheetImages.length > 0 ? worksheetImages : lessonImages).map(
          (img) => ({
            id: img.id,
            dataUrl: img.dataUrl,
          })
        ),
      });
      onToast(res.message, res.mode === 'word' ? 'success' : 'info');
    } catch (err: any) {
      onToast(err?.message || 'Lỗi khi chèn Phiếu học tập vào Word.', 'error');
    } finally {
      setIsInserting(false);
    }
  };

  const handleCopyText = async () => {
    if (!resultText.trim()) return;
    const text = formulaMode === 'unicode' ? convertLatexToUnicode(resultText) : resultText;
    await navigator.clipboard.writeText(text);
    onToast('Đã sao chép nội dung Phiếu học tập!', 'success');
  };

  const handleDownloadDocx = async () => {
    if (!resultText.trim()) return;
    setIsExportingDocx(true);
    try {
      const docxFormulaMode: WordFormulaMode =
        formulaMode === 'latex' ? 'mathtype' : formulaMode;
      const blob = await exportExamToDocxBlob(resultText, {
        formulaMode: docxFormulaMode,
        underlineCorrect: false,
        autoDrawGraphs: true,
        widthCm: widthCm || 7,
        renderVisualBlob:
          renderVisualBlob ??
          (async (kind, expr) => {
            const asset = await renderAiVisualAsset(kind, expr);
            return asset?.blob ?? null;
          }),
        uploadedImages: (worksheetImages.length > 0 ? worksheetImages : lessonImages).map(
          (img) => ({
            id: img.id,
            dataUrl: img.dataUrl,
          })
        ),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `PhieuHocTap_${formulaMode === 'mathtype' ? 'MathType' : formulaMode}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onToast(
        formulaMode === 'mathtype'
          ? 'Đã tải Phiếu học tập (.docx) chứa công thức MathType!'
          : 'Đã tải Phiếu học tập (.docx) thành công!',
        'success'
      );
    } catch (err: any) {
      onToast(err?.message || 'Lỗi khi xuất file Word (.docx).', 'error');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const previewImageMap: Record<string, string> = {};
  (worksheetImages.length > 0 ? worksheetImages : lessonImages).forEach((img) => {
    previewImageMap[img.id] = img.dataUrl;
  });

  return (
    <div className="space-y-2.5">
      {/* 1. Thanh tiêu đề & API Key */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0d7377]">
            <ClipboardList className="w-4 h-4" />
            <span>Thiết kế Phiếu học tập (GDPT 2018)</span>
          </div>
          <button
            type="button"
            onClick={() => setShowApiKeys((v) => !v)}
            className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 border transition-colors ${
              parsedKeysCount > 0
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}
          >
            <KeyRound className="w-3 h-3" />
            <span>{parsedKeysCount > 0 ? `API Key (${parsedKeysCount})` : 'Nhập API Key'}</span>
          </button>
        </div>

        {showApiKeys && (
          <div className="p-2 rounded bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-semibold text-slate-600">
                Dán Gemini API Key (mỗi dòng 1 key):
              </span>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#0d7377] hover:underline"
              >
                <span>Lấy Key</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
            <textarea
              value={apiKeysText}
              onChange={(e) => handleSaveApiKeys(e.target.value)}
              rows={2}
              placeholder="AIzaSy..."
              className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[10px] font-mono focus:outline-none focus:border-[#0d7377]"
            />
          </div>
        )}

        {/* 2. Nguồn nạp bài học / SGK */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-bold text-slate-700 flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5 text-[#0d7377]" />
              <span>1. Nguồn bài học / Sách giáo khoa</span>
            </span>
            {!hidePasteButton && (
              <button
                type="button"
                onClick={handlePasteImage}
                className="px-2 py-0.5 rounded border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[10px] font-semibold text-[#0d7377] flex items-center gap-1"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>Dán ảnh</span>
              </button>
            )}
          </div>

          <label className="w-full border border-dashed border-[#0d7377]/50 hover:border-[#0d7377] bg-teal-50/40 hover:bg-teal-50/70 rounded-lg p-2.5 flex items-center justify-center gap-2 cursor-pointer transition-colors">
            {isExtracting ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#0d7377]" />
            ) : (
              <Upload className="w-4 h-4 text-[#0d7377]" />
            )}
            <div className="text-center">
              <div className="text-[11px] font-bold text-[#0d7377]">
                {isExtracting
                  ? 'Đang đọc nội dung & hình ảnh...'
                  : 'Tải tệp bài học / SGK (.doc, .docx, .pdf, Ảnh)'}
              </div>
              <div className="text-[9.5px] text-slate-500">
                Hỗ trợ trích xuất chữ và cắt hình ảnh trực tiếp từ tài liệu
              </div>
            </div>
            <input
              type="file"
              accept=".doc,.docx,.pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/*,.txt,.md"
              onChange={handleUploadLesson}
              className="hidden"
            />
          </label>

          {/* Thông tin tài liệu đã nạp (AI sẽ tự động đọc và cắt hình cần thiết) */}
          {(lessonFileName || lessonImages.length > 0) && (
            <div className="px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="min-w-0 text-[10.5px] text-slate-700 truncate flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#0d7377] shrink-0" />
                <b className="truncate">{lessonFileName || 'Tài liệu đã nạp'}</b>
                {lessonText ? <span>• {lessonText.length} ký tự</span> : null}
                {lessonImages.length > 0 ? (
                  <span className="text-slate-500">
                    • {lessonImages.length} trang/ảnh (AI tự cắt hình cần dùng)
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  setLessonFileName('');
                  setLessonText('');
                  setLessonImages([]);
                  setWorksheetImages([]);
                }}
                className="p-1 rounded border border-slate-200 bg-white text-slate-400 hover:text-rose-600 shrink-0"
                title="Xóa tài liệu"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* 3. Môn, Lớp & Tùy chọn Phiếu học tập */}
        <div className="space-y-2 pt-1 border-t border-slate-100">
          <div className="text-[10.5px] font-bold text-slate-700">
            2. Tùy chọn thiết kế Phiếu học tập
          </div>

          {!hideSubjectGrade && (
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
              >
                {SUBJECT_OPTIONS.map((subj) => (
                  <option key={subj} value={subj}>
                    Môn: {subj}
                  </option>
                ))}
              </select>

              <select
                value={grade}
                onChange={(e) => setGrade(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
              >
                {GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    Lớp {g} (KNTT)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="p-2 rounded bg-slate-50 border border-slate-200/80 space-y-1.5 text-[10.5px]">
            <div className="flex flex-wrap items-center gap-3 text-slate-700 font-medium">
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTheory}
                  onChange={(e) => setIncludeTheory(e.target.checked)}
                  className="accent-[#0d7377]"
                />
                <span>Tóm tắt lí thuyết</span>
              </label>

              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeFillBlanks}
                  onChange={(e) => setIncludeFillBlanks(e.target.checked)}
                  className="accent-[#0d7377]"
                />
                <span>Ô điền khuyết (...)</span>
              </label>

              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeHomework}
                  onChange={(e) => setIncludeHomework(e.target.checked)}
                  className="accent-[#0d7377]"
                />
                <span>Bài tập về nhà</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-slate-200/80">
              <span className="text-[10px] font-semibold text-slate-600">
                Phân tầng mức độ:
              </span>
              {(
                [
                  ['biet', 'Biết'],
                  ['hieu', 'Hiểu'],
                  ['vandung', 'Vận dụng'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-1 cursor-pointer text-slate-700 font-medium"
                >
                  <input
                    type="checkbox"
                    checked={levels[key]}
                    onChange={(e) =>
                      setLevels((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="accent-[#0d7377]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <textarea
            value={extraNote}
            onChange={(e) => setExtraNote(e.target.value)}
            rows={2}
            className="w-full px-2 py-1.5 rounded border border-slate-300 text-[11px] focus:outline-none focus:border-[#0d7377]"
            placeholder="Ghi chú thêm nếu cần (không bắt buộc, VD: tập trung phần tìm tiệm cận, thêm 2 ví dụ minh họa)..."
          />
        </div>

        {/* Định dạng công thức xuất ra Word */}
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600">
          <span className="font-medium">Định dạng công thức:</span>
          <select
            value={formulaMode}
            onChange={(e) => setFormulaMode(e.target.value as WordFormulaMode)}
            className="px-1.5 py-1 rounded border border-slate-200 bg-slate-50 text-[10px] font-medium text-slate-700"
            title="Định dạng công thức khi chèn vào Word hoặc tải .docx"
          >
            <option value="mathtype">MathType (Trực tiếp)</option>
            <option value="omml">Equation Word (Tự động)</option>
            <option value="latex">LaTeX (MathType Alt+\)</option>
            <option value="unicode">Unicode</option>
          </select>
        </div>

        {/* Nút tạo phiếu */}
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={handleGenerateWorksheet}
            disabled={isGenerating}
            className="flex-1 py-2 px-3 rounded-md bg-[#0d7377] hover:bg-[#0a5c5f] disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
          >
            {isGenerating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>
              {isGenerating
                ? streamedChars > 0
                  ? `Đang viết phiếu (${elapsedSec}s • ${streamedChars.toLocaleString('vi-VN')} ký tự)...`
                  : `Đang thiết kế phiếu (${elapsedSec}s)...`
                : 'Tạo Phiếu học tập'}
            </span>
          </button>
          {isGenerating ? (
            <button
              type="button"
              onClick={handleStopGenerate}
              className="px-2.5 py-2 rounded-md border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold text-[11px] flex items-center justify-center gap-1"
              title="Dừng tạo phiếu"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Dừng</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setResultText('');
                setErrorMsg(null);
                setErrorIsQuota(false);
              }}
              className="px-2.5 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-600 flex items-center justify-center"
              title="Xóa kết quả"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] leading-snug break-words [overflow-wrap:anywhere] space-y-1.5">
            <div>
              <b>Lỗi:</b> {errorMsg}
            </div>
            {errorIsQuota && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowApiKeys(true)}
                  className="px-2 py-1 rounded bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 font-semibold flex items-center gap-1 transition-colors"
                >
                  <KeyRound className="w-3 h-3" />
                  <span>Mở ô nhập thêm API Key dự phòng</span>
                </button>
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-white border border-slate-200 hover:bg-slate-50 text-[#0d7377] font-semibold"
                >
                  <span>Lấy API Key miễn phí</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. Kết quả Phiếu học tập */}
      {resultText && (
        <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="flex items-center gap-1 font-bold text-[11px] text-[#0d7377]">
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Phiếu học tập đã tạo</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 border transition-colors ${
                  viewMode === 'preview'
                    ? 'bg-[#0d7377] text-white border-[#0d7377]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Xem phiếu</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 border transition-colors ${
                  viewMode === 'raw'
                    ? 'bg-[#0d7377] text-white border-[#0d7377]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Code2 className="w-3 h-3" />
                <span>Sửa văn bản</span>
              </button>
            </div>
          </div>

          {viewMode === 'preview' ? (
            (() => {
              const combinedImageMap: Record<string, string> = { ...previewImageMap };
              let figIdx = 0;
              const previewMarkdown = resultText
                .replace(/\r\n/g, '\n')
                .replace(/\$\s+([^$\n]+?)\s+\$/g, '$$$1$$')
                .split('\n')
                .map((line) => {
                  if (
                    /^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT)\s*:\s*([^\]]+)\]\s*$/i.test(
                      line
                    )
                  ) {
                    const fig = renderedFigures[figIdx];
                    figIdx += 1;
                    if (fig) {
                      combinedImageMap[fig.id] = fig.dataUrl;
                      return `\n\n![${fig.expr}](${fig.id})\n\n`;
                    }
                  }
                  return line;
                })
                .join('\n');

              return (
                <div className="max-h-96 overflow-y-auto rounded border border-slate-200 bg-slate-50/70 p-2.5 text-[12px] text-slate-800">
                  <MathJaxRenderer
                    content={previewMarkdown}
                    inline={false}
                    className="!my-0 !p-0 !bg-transparent !border-0 text-[12px]"
                    imageMap={combinedImageMap}
                  />
                </div>
              );
            })()
          ) : (
            <textarea
              value={resultText}
              onChange={(e) => setResultText(e.target.value)}
              rows={10}
              className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-sans leading-relaxed focus:outline-none focus:border-[#0d7377]"
            />
          )}

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleInsertToWord}
              disabled={isInserting}
              className="flex-1 py-2 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
            >
              {isInserting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5" />
              )}
              <span>{isWordHost ? 'Chèn Phiếu vào Word' : 'Sao chép chuẩn'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={isExportingDocx}
              title="Tải file Word (.docx) chứa trực tiếp công thức đã chọn"
              className="px-2.5 py-2 rounded-md bg-[#0d7377] hover:bg-[#0a5c5f] disabled:opacity-60 text-white font-bold text-[11px] flex items-center gap-1 transition-colors"
            >
              {isExportingDocx ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Tải .docx</span>
            </button>
            <button
              type="button"
              onClick={handleCopyText}
              className="px-2.5 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] flex items-center gap-1"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </button>
          </div>

          {(formulaMode === 'mathtype' || formulaMode === 'latex') && (
            <div className="rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[10px] text-amber-900">
              <button
                type="button"
                onClick={() => setShowMathTypeHelp((v) => !v)}
                className="w-full flex items-center justify-between gap-1 font-semibold text-left hover:text-amber-700"
              >
                <span className="flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" />
                  <span>Lỗi Word báo &quot;Equation is not responding&quot; khi mở MathType?</span>
                </span>
                <span className="shrink-0 text-[9px] underline">
                  {showMathTypeHelp ? 'Thu gọn' : 'Xem cách sửa'}
                </span>
              </button>

              {showMathTypeHelp && (
                <div className="mt-1.5 pt-1.5 border-t border-amber-200/80 space-y-1 text-[10px] leading-relaxed text-slate-700">
                  <p className="font-semibold text-amber-900">
                    Cách tắt MathType bị treo chạy ngầm trên Windows:
                  </p>
                  <ol className="list-decimal list-inside space-y-0.5">
                    <li>
                      Nhấn <code className="px-1 py-0.5 rounded bg-white border border-amber-200 font-mono text-[9px]">Ctrl + Shift + Esc</code> mở <strong>Task Manager</strong> → chuyển sang tab <strong>Details</strong>.
                    </li>
                    <li>
                      Gõ phím <strong>M</strong> để tìm <code className="px-1 py-0.5 rounded bg-white border border-amber-200 font-mono text-[9px]">MathType.exe</code> và <code className="px-1 py-0.5 rounded bg-white border border-amber-200 font-mono text-[9px]">MathTypeLib.exe</code>.
                    </li>
                    <li>
                      Chuột phải vào từng tiến trình → chọn <strong>End task</strong>, sau đó quay lại Word nhấp đúp mở lại công thức.
                    </li>
                  </ol>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[9px] text-slate-500">
                      Hoặc dùng lệnh nhanh trong <code className="font-mono">Win + R</code>:
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText('taskkill /F /IM MathType.exe /IM MathTypeLib.exe');
                        onToast('Đã copy lệnh tắt MathType! Nhấn Win + R, dán rồi Enter.', 'info');
                      }}
                      className="px-1.5 py-0.5 rounded border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold text-[9px] shrink-0"
                    >
                      Copy lệnh taskkill
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
