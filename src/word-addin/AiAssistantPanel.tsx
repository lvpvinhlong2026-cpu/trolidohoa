import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  KeyRound,
  Send,
  RotateCcw,
  FileCheck2,
  Copy,
  Upload,
  X,
  ScanText,
  Loader2,
  ExternalLink,
  ClipboardPaste,
  Download,
  Image as ImageIcon,
  Eye,
  Code2,
  AlertTriangle,
} from 'lucide-react';
import { convertLatexToUnicode } from '../utils/examTools';
import {
  normalizeInlineVisualTags,
  renderAiVisualAsset,
  stripRedundantMarkdownBbt,
} from '../utils/aiVisualRenderer';
import {
  extractLessonFromFile,
  ExtractedLessonImage,
  ExtractedLessonPage,
  extractRequestedChapters,
  resolveAiAutoCrops,
  selectRelevantLessonText,
} from '../utils/lessonFileExtractor';
import MathRenderer from '../components/MathRenderer';
import {
  AI_EXAM_RESPONSE_JSON_SCHEMA,
  AI_EXAM_STRICT_VERIFICATION_PROMPT,
  AiExamQuestionItem,
  parseAndVerifyAiExamResponse,
} from '../utils/aiExamSchema';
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
import { getSelectedTextFromWord, insertAiContentIntoWord } from './officeBridge';
import { exportExamToDocxBlob } from '../utils/docxExporter';
import { WordFormulaMode } from '../utils/latexToOoxml';

type TaskGroup = 'exam' | 'similar' | 'full_exam' | 'worksheet';
type QuestionTemplate = 'mc4' | 'tf7991' | 'short' | 'essay';
type SimilarLevel = 'same_form' | 'equivalent' | 'harder';

interface RenderedFigure {
  id: string;
  kind: 'graph' | 'bbt';
  expr: string;
  dataUrl: string;
  blob: Blob;
}

interface AiAssistantPanelProps {
  isWordHost: boolean;
  widthCm: number;
  lockedTaskGroup?: TaskGroup;
  hideAttachmentButtons?: boolean;
  hideSubjectGrade?: boolean;
  renderVisualBlob?: (kind: 'graph' | 'bbt', expr: string) => Promise<Blob | null>;
  onToast: (text: string, type?: 'success' | 'error' | 'info') => void;
}

const TASK_LABELS: Record<TaskGroup, string> = {
  exam: 'Soạn đề & câu hỏi',
  similar: 'Tạo câu hỏi tương tự (Ảnh / Copy)',
  full_exam: 'Tạo cả đề (3 phần - CV mới Bộ GD&ĐT)',
  worksheet: 'Tạo Phiếu học tập (Ảnh / PDF / Word)',
};

const TEMPLATE_LABELS: Record<QuestionTemplate, string> = {
  mc4: 'Trắc nghiệm 4 lựa chọn',
  tf7991: 'Đúng / Sai (7991)',
  short: 'Trả lời ngắn',
  essay: 'Tự luận',
};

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

const LEVEL_LABELS: Record<SimilarLevel, string> = {
  same_form: 'Giữ nguyên dạng (đổi số)',
  equivalent: 'Tương đương mức độ',
  harder: 'Nâng cao hơn',
};

export default function AiAssistantPanel({
  isWordHost,
  widthCm,
  lockedTaskGroup,
  hideAttachmentButtons = false,
  hideSubjectGrade = true,
  renderVisualBlob,
  onToast,
}: AiAssistantPanelProps) {
  const [taskGroup, setTaskGroup] = useState<TaskGroup>(lockedTaskGroup ?? 'exam');
  const [template, setTemplate] = useState<QuestionTemplate>('mc4');
  const [subject, setSubject] = useState<string>('Toán');
  const [grade, setGrade] = useState<string>('12');
  const [similarCount, setSimilarCount] = useState<number>(3);
  const [similarLevel, setSimilarLevel] = useState<SimilarLevel>('same_form');
  const [includeSolution, setIncludeSolution] = useState<boolean>(false);
  const [briefSolution, setBriefSolution] = useState<boolean>(false);

  const [prompt, setPrompt] = useState<string>('');
  const [formulaMode, setFormulaMode] = useState<WordFormulaMode>('mathtype');
  const [showMathTypeHelp, setShowMathTypeHelp] = useState<boolean>(false);
  const [isExportingDocx, setIsExportingDocx] = useState<boolean>(false);
  const [underlineCorrect, setUnderlineCorrect] = useState<boolean>(true);
  const [autoDrawGraphs, setAutoDrawGraphs] = useState<boolean>(true);

  const [refImageDataUrl, setRefImageDataUrl] = useState<string | null>(null);
  const [refText, setRefText] = useState<string>('');
  const [refPages, setRefPages] = useState<ExtractedLessonPage[] | undefined>(undefined);
  const [refFileName, setRefFileName] = useState<string>('');
  const [extractedImages, setExtractedImages] = useState<ExtractedLessonImage[]>([]);
  const [isExtractingFile, setIsExtractingFile] = useState<boolean>(false);
  const [resultViewMode, setResultViewMode] = useState<'preview' | 'raw'>('preview');
  const [wsIncludeTheory, setWsIncludeTheory] = useState<boolean>(true);
  const [wsIncludeCasio, setWsIncludeCasio] = useState<boolean>(true);
  const [wsLevels, setWsLevels] = useState<{
    biet: boolean;
    hieu: boolean;
    vandung: boolean;
  }>({ biet: true, hieu: true, vandung: true });

  const [showApiKeys, setShowApiKeys] = useState<boolean>(false);
  const [apiKeysText, setApiKeysText] = useState<string>(() => readStoredApiKeys());

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isInserting, setIsInserting] = useState<boolean>(false);
  const [resultText, setResultText] = useState<string>('');
  const [uncertainItems, setUncertainItems] = useState<AiExamQuestionItem[]>([]);
  const [showUncertainQueue, setShowUncertainQueue] = useState<boolean>(false);
  const [renderedFigures, setRenderedFigures] = useState<RenderedFigure[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorIsQuota, setErrorIsQuota] = useState<boolean>(false);

  const handleSaveApiKeys = (value: string) => {
    setApiKeysText(value);
    try {
      localStorage.setItem(STORAGE_KEYS_ID, value);
    } catch {
      // ignore storage errors
    }
  };

  const parsedKeysCount = apiKeysText
    .split(/[\n,;]+/)
    .map((k) => k.trim())
    .filter(Boolean).length;

  // Tự động vẽ hình minh họa mỗi khi resultText có thẻ [VẼ_ĐỒ_THỊ: ...] hoặc [VẼ_BBT: ...]
  useEffect(() => {
    if (!resultText.trim() || !autoDrawGraphs) {
      setRenderedFigures([]);
      return;
    }

    let cancelled = false;
    const lines = normalizeInlineVisualTags(resultText).split('\n');
    const tags: { kind: 'graph' | 'bbt'; expr: string }[] = [];

    for (const line of lines) {
      const m = line.match(
        /^\s*\[(?:VẼ_ĐỒ_THỊ|VE_DO_THI|GRAPH|VẼ_BBT|VE_BBT|BBT)\s*:\s*([^\]]+)\]\s*$/i
      );
      if (m) {
        const isBbt = /BBT/i.test(line);
        tags.push({ kind: isBbt ? 'bbt' : 'graph', expr: m[1].trim() });
      }
    }

    if (tags.length === 0) {
      setRenderedFigures([]);
      return;
    }

    (async () => {
      const figs: RenderedFigure[] = [];
      for (let i = 0; i < tags.length; i++) {
        const t = tags[i];
        let asset: { blob: Blob; dataUrl: string } | null = null;
        if (renderVisualBlob) {
          const blob = await renderVisualBlob(t.kind, t.expr);
          if (blob) {
            const dataUrl = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.readAsDataURL(blob);
            });
            if (dataUrl) asset = { blob, dataUrl };
          }
        } else {
          asset = await renderAiVisualAsset(t.kind, t.expr);
        }
        if (asset && !cancelled) {
          figs.push({
            id: `${t.kind}-${i}-${t.expr}`,
            kind: t.kind,
            expr: t.expr,
            dataUrl: asset.dataUrl,
            blob: asset.blob,
          });
        }
      }
      if (!cancelled) {
        setRenderedFigures(figs);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resultText, autoDrawGraphs]);

  const handleReadSelection = async () => {
    try {
      const selected = await getSelectedTextFromWord();
      if (!selected) {
        onToast('Hãy bôi đen câu hỏi hoặc hàm số trong Word trước.', 'info');
        return;
      }
      setPrompt(selected);
      onToast('Đã lấy câu hỏi từ Word!', 'success');
    } catch {
      onToast('Không thể đọc vùng chọn từ Word.', 'error');
    }
  };

  const loadImageFile = (file: File, label?: string) => {
    const displayName = label || file.name || 'Ảnh câu hỏi';
    setRefFileName(displayName);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      setRefImageDataUrl(dataUrl);
      setRefText('');
      setRefPages(undefined);
      setExtractedImages(
        dataUrl
          ? [{ id: 'image_1', tag: '[HÌNH_1]', dataUrl, label: displayName }]
          : []
      );
    };
    reader.readAsDataURL(file);
  };

  const handleUploadReference = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsExtractingFile(true);
    setRefFileName(file.name);
    try {
      const extracted = await extractLessonFromFile(file);
      setRefText(extracted.text);
      setRefPages(extracted.pages);
      setExtractedImages(extracted.images);
      setRefImageDataUrl(extracted.images[0]?.dataUrl ?? null);

      const summaryParts: string[] = [];
      if (extracted.text) summaryParts.push(`${extracted.text.length} ký tự`);
      if (extracted.images.length > 0) {
        summaryParts.push(`${extracted.images.length} hình ảnh`);
      }
      if (extracted.notice) {
        onToast(extracted.notice, 'info');
      } else if (summaryParts.length > 0) {
        onToast(`Đã đọc ${file.name} (${summaryParts.join(', ')}).`, 'success');
      } else {
        onToast(`Đã tải tệp ${file.name}.`, 'info');
      }
    } catch (err: any) {
      onToast(
        err?.message || `Không thể đọc tệp ${file.name}. Hãy thử PDF, .docx hoặc ảnh.`,
        'error'
      );
    } finally {
      setIsExtractingFile(false);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      if (navigator.clipboard && 'read' in navigator.clipboard) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            loadImageFile(new File([blob], 'anh-dan-clipboard.png', { type: imgType }), 'Ảnh từ Clipboard');
            onToast('Đã dán ảnh câu hỏi từ Clipboard!', 'success');
            return;
          }
          if (item.types.includes('text/plain')) {
            const textBlob = await item.getType('text/plain');
            const text = await textBlob.text();
            if (text.trim()) {
              setPrompt(text.trim());
              onToast('Đã dán văn bản câu hỏi từ Clipboard!', 'success');
              return;
            }
          }
        }
      }
      const fallbackText = await navigator.clipboard.readText();
      if (fallbackText.trim()) {
        setPrompt(fallbackText.trim());
        onToast('Đã dán văn bản câu hỏi!', 'success');
      } else {
        onToast('Clipboard không có ảnh hoặc văn bản.', 'info');
      }
    } catch {
      onToast('Hãy bấm Ctrl+V trực tiếp vào ô nội dung bên dưới.', 'info');
    }
  };

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) {
          loadImageFile(file, 'Ảnh dán (Ctrl+V)');
          onToast('Đã nhận ảnh câu hỏi vừa dán!', 'success');
        }
        return;
      }
    }
  };

  const buildSystemPrompt = (): string => {
    const drawInstruction = autoDrawGraphs
      ? `\n- TỰ ĐỘNG VẼ HÌNH MINH HỌA (QUAN TRỌNG):` +
        `\n  + Nếu câu hỏi có đồ thị hàm số hoặc bảng biến thiên của một hàm số, BẮT BUỘC xuống dòng viết 1 dòng riêng ngay dưới phần dẫn của câu với cú pháp chính xác: [VẼ_ĐỒ_THỊ: biểu_thức_f(x)] hoặc [VẼ_BBT: biểu_thức_f(x)] (phải là 1 dòng độc lập, KHÔNG viết dính trên cùng dòng với lời dẫn hay câu hỏi, và TUYỆT ĐỐI KHÔNG xuống dòng bên trong cặp ngoặc [...]).` +
        `\n  + QUY TẮC TOÁN HỌC BẮT BUỘC CHO [VẼ_BBT: ...]: LUÔN ưu tiên đặt biểu thức hàm số cụ thể vào thẻ (vd: [VẼ_BBT: x^3 - 3x + 2], [VẼ_BBT: x^4 - 2x^2 + 3], [VẼ_BBT: (x-1)/(x+1)], [VẼ_BBT: (x^2-2x+2)/(x-1)]) để phần mềm tự tính đạo hàm, nghiệm, cực trị và vẽ bảng biến thiên chính xác tuyệt đối 100%. CHỈ khi câu hỏi dùng hàm ẩn y = f(x) không có công thức mới viết dạng 1 dòng: [VẼ_BBT: x | -inf, x1, x2, +inf | y' | ... | y | ...], và BẮT BUỘC kiểm tra toán học nghiêm ngặt: dấu '-' phải đi từ giá trị lớn xuống giá trị nhỏ (+inf ↘ y_CT), dấu '+' phải đi từ giá trị nhỏ lên giá trị lớn (-inf ↗ y_CĐ), tuyệt đối không để y_CĐ < y_CT hay sai dấu ±inf.` +
        `\n  + KHI ĐÃ DÙNG THẺ [VẼ_BBT: ...] thì TUYỆT ĐỐI KHÔNG tự vẽ thêm bảng biến thiên bằng bảng Markdown (\`| x | y' | y |\`), ký tự mũi tên (\`↗\`, \`↘\`, \`\\nearrow\`, \`\\searrow\`) hay mảng LaTeX (\`\\begin{array}\`) — hệ thống sẽ tự vẽ ảnh bảng biến thiên 300 DPI thay thế ngay tại dòng thẻ [VẼ_BBT: ...].` +
        `\n  + NẾU CÂU HỎI LÀ BÀI TOÁN THỰC TẾ CỔNG / VÒM PARABOL (cổng chào, giàn giáo, khung cửa, xe tải đi qua hầm, cầu parabol...): TUYỆT ĐỐI KHÔNG tự viết \`<svg>\` bằng tay! BẮT BUỘC dùng 1 dòng thẻ riêng ngay dưới đề bài để hệ thống tự tính tọa độ toán học chính xác 100% và vẽ ảnh 300 DPI:\n` +
        `    - Dạng hình chữ nhật nội tiếp (biết bề rộng cổng $AB$ và kích thước giàn giáo/khung cửa $CD, h$, hỏi chiều cao cổng hoặc chiều cao khung): \`[VẼ_CỔNG_PARABOL: width=8 | height=? | innerWidth=4 | innerHeight=3 | labels=A,B,C,D | unit=m]\` (hoặc nếu cho chiều cao cổng $H=4.5$ và bề rộng $CD=3$, hỏi chiều cao khung thì ghi \`height=4.5 | innerWidth=3 | innerHeight=?\`).\n` +
        `    - Dạng cho điểm đo trên vòm cách chân cổng 1 đoạn $d$ và cao $h_M$: \`[VẼ_CỔNG_PARABOL: width=8 | height=? | pointDist=1 | pointHeight=3 | labels=A,B,M | unit=m]\`.\n` +
        `    - CHÚ Ý DIỄN ĐẠT TOÁN HỌC CHUẨN: Nếu giàn giáo/khung cửa có bề rộng $CD > 0$, hai góc trên của giàn giáo tiếp xúc với hai bên nhánh parabol thì PHẢI viết "hai đỉnh/góc trên của giàn giáo vừa chạm vào thành cổng parabol" (TUYỆT ĐỐI KHÔNG viết "vừa vặn chạm đỉnh của parabol" vì đỉnh parabol là điểm cao nhất duy nhất ở chính giữa $x=0$).` +
        `\n  + Nếu câu hỏi là Hình học phẳng hoặc không gian khác (hình chóp S.ABCD, lăng trụ, hình hộp, tam giác, đường tròn, v.v.), BẮT BUỘC tự vẽ hình minh họa chuẩn mực bằng khối SVG trên nền trắng đặt trong thẻ riêng ngay dưới phần dẫn đề bài:\n    [VẼ_HÌNH:\n    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">...</svg>\n    ]\n    (Yêu cầu SVG BẮT BUỘC:\n     - CHỈ dùng màu đen trắng chuẩn đề thi (\`#111827\` / \`#000000\`, nền trắng, KHÔNG tô chấm đỏ/xanh lòe loẹt). Nét liền chính \`stroke="#111827" stroke-width="1.8" fill="none"\`, nét khuất \`stroke-dasharray="5,4"\`, tên đỉnh \`<text>\` cỡ 14px màu \`#111827\` đặt lệch ra ngoài ít nhất 10px, không đè lên nét vẽ hay đè lên nhau.\n     - LƯU Ý ĐƯỜNG CONG BÉZIER BẬC 2 (\`M x1 y1 Q x0 yc x2 y2\`): Đỉnh thực của đường cong ở tại \`y_đỉnh = (y1 + yc) / 2\`, KHÔNG PHẢI \`yc\`; muốn đỉnh nằm tại \`y_I\` thì PHẢI đặt \`yc = 2*y_I - y1\` để đường cong đi qua đúng điểm đỉnh đã chấm.\n     - TUYỆT ĐỐI KHÔNG vẽ rơi vào trường hợp đặc biệt/suy biến: không bao giờ để 3 điểm không thẳng hàng bị vẽ gần thẳng hàng trên hình chiếu 2D (vd: trong hình chóp S.ABCD tuyệt đối không để S, A, B hay S, C, D thẳng hàng khiến SA trùng SB hoặc trung điểm M của SB đè lên A). Phải chọn góc nhìn phối cảnh 3D chuẩn tách biệt mọi cạnh bên, ví dụ đáy hình bình hành A(95,120), D(275,120), B(45,190), C(225,190) và đỉnh S(135,28). Với tam giác thường không vẽ thành tam giác cân/vuông/đều nếu đề không cho.\n     - TÍNH TOÁN CHÍNH XÁC TỌA ĐỘ TOÁN HỌC cho trung điểm M=(S+B)/2, trọng tâm, giao điểm, đường song song/vuông góc trước khi xuất tọa độ SVG, không ước lượng bừa.)`
      : '';

    let formatInstruction = '';
    if (taskGroup === 'full_exam') {
      const mc4CorrectRule = underlineCorrect
        ? 'Đánh dấu đáp án đúng bằng dấu * ngay trước chữ cái (vd: *A. ...).'
        : 'Ghi đáp án đúng ở cuối mỗi câu.';
      const tfCorrectRule = underlineCorrect
        ? 'Đánh dấu các ý Đúng bằng dấu * ở đầu dòng (vd: *a) ... (Đúng)) và các ý Sai ghi rõ (Sai) ở cuối dòng.'
        : 'Ghi rõ (Đúng) hoặc (Sai) ở cuối mỗi ý.';

      formatInstruction = [
        '\n- BẮT BUỘC tạo ĐẦY ĐỦ CẢ ĐỀ gồm đúng 3 phần theo cấu trúc công văn mới nhất của Bộ GD&ĐT (CV 7991 / định dạng đề thi mới GDPT 2018):',
        `  + PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn. (ĐÚNG 12 câu: Câu 1. đến Câu 12. Mỗi câu gồm 4 phương án A., B., C., D. trên từng dòng. ${mc4CorrectRule})`,
        `  + PHẦN II. Câu trắc nghiệm đúng sai. (ĐÚNG 4 câu: Câu 1., Câu 2., Câu 3., Câu 4. KHÔNG dùng A/B/C/D. Mỗi câu gồm phần dẫn chung và đúng 4 ý a), b), c), d) mỗi ý 1 dòng. ${tfCorrectRule})`,
        '  + PHẦN III. Câu trắc nghiệm trả lời ngắn. (ĐÚNG 6 câu: Câu 1. đến Câu 6. KHÔNG tạo các phương án A/B/C/D hay a/b/c/d. Chỉ nêu đề bài và ghi rõ dòng "Đáp số: <giá trị số>" ở cuối mỗi câu.)',
      ].join('\n');
    } else {
      if (template === 'mc4') {
        formatInstruction = underlineCorrect
          ? '\n- BẮT BUỘC xuất dạng Trắc nghiệm 4 lựa chọn A., B., C., D. (mỗi phương án 1 dòng). Đánh dấu đáp án đúng bằng dấu * ngay trước chữ cái (vd: *A. ...).'
          : '\n- BẮT BUỘC xuất dạng Trắc nghiệm 4 lựa chọn A., B., C., D. (mỗi phương án 1 dòng) và ghi đáp án đúng ở cuối mỗi câu.';
      } else if (template === 'tf7991') {
        formatInstruction = underlineCorrect
          ? '\n- BẮT BUỘC xuất theo chuẩn Trắc nghiệm ĐÚNG / SAI (CV 7991): KHÔNG dùng A/B/C/D. Mỗi câu gồm phần dẫn chung và đúng 4 mệnh đề a), b), c), d) (mỗi ý 1 dòng). Đánh dấu các ý Đúng bằng dấu * ở đầu dòng (vd: *a) ... (Đúng)) và các ý Sai ghi rõ (Sai) ở cuối dòng.'
          : '\n- BẮT BUỘC xuất theo chuẩn Trắc nghiệm ĐÚNG / SAI (CV 7991): KHÔNG dùng A/B/C/D. Mỗi câu gồm phần dẫn chung và đúng 4 mệnh đề a), b), c), d) (mỗi ý 1 dòng), ghi rõ (Đúng) hoặc (Sai) ở cuối mỗi ý.';
      } else if (template === 'short') {
        formatInstruction =
          '\n- BẮT BUỘC xuất dạng TRẢ LỜI NGẮN (CV 7991): KHÔNG tạo các phương án A/B/C/D hay a/b/c/d. Chỉ nêu đề bài và ghi rõ dòng "Đáp số: <giá trị số>" ở cuối mỗi câu.';
      } else if (template === 'essay') {
        formatInstruction =
          '\n- BẮT BUỘC xuất dạng TỰ LUẬN: KHÔNG tạo các phương án trắc nghiệm A/B/C/D. Trình bày đề bài tự luận rõ ràng kèm phần "Hướng dẫn giải:" ngắn gọn, chuẩn mực.';
      }
    }

    if (taskGroup === 'worksheet') {
      const uploadedImageTags =
        extractedImages.length > 0
          ? extractedImages.map((img) => `${img.tag} (${img.label})`).join(', ')
          : '';
      const selectedLevels = [
        wsLevels.biet ? 'Biết' : '',
        wsLevels.hieu ? 'Hiểu' : '',
        wsLevels.vandung ? 'Vận dụng' : '',
      ].filter(Boolean);
      const levelListText =
        selectedLevels.length > 0
          ? selectedLevels.join(' -> ')
          : 'Biết -> Hiểu -> Vận dụng';

      formatInstruction = [
        '\n- BẮT BUỘC thiết kế PHIẾU HỌC TẬP theo phương pháp dạy học tích cực mới nhất, chuẩn Chương trình GDPT 2018, dành cho HỌC SINH TỪ TRUNG BÌNH YẾU TRỞ LÊN đều có thể tự đọc, làm theo và hoàn thành được:',
        '  + Ngôn ngữ thân thiện, chia nhỏ các bước tư duy, có chỗ trống `...` để học sinh điền trực tiếp khi cần.',
        wsIncludeTheory
          ? '  + **PHẦN I. KIẾN THỨC TRỌNG TÂM (Tóm tắt lí thuyết)**: Tóm tắt ngắn gọn, cô đọng, trực quan các định nghĩa, công thức, tính chất cốt lõi của bài học (có thể kết hợp điền khuyết `...` hoặc bảng tóm tắt ngắn để học sinh trung bình yếu dễ nắm bắt).'
          : '  + Không cần tóm tắt lí thuyết dài dòng, đi thẳng vào hệ thống ví dụ minh họa có nhắc công thức ngắn gọn khi áp dụng.',
        `  + **PHẦN II. CÁC VÍ DỤ MINH HỌA** (Phân tầng theo đúng tiến trình: **${levelListText}**):`,
        '    * Thiết kế các ví dụ rõ mức độ (ghi nhãn [Mức độ: Biết], [Mức độ: Hiểu], [Mức độ: Vận dụng] cho từng ví dụ), tăng dần vừa sức.',
        '    * Mỗi ví dụ trình bày đề bài rõ ràng kèm phần **Hướng dẫn tự luận từng bước:** (đơn giản, tường minh, có chỗ trống `...` để học sinh trung bình yếu tự hoàn thành được).',
        wsIncludeCasio
          ? '    * **Hướng dẫn giải nhanh bằng máy tính CASIO (fx-570VN / fx-580VNX / fx-880BTG):** BẮT BUỘC bổ sung hướng dẫn bấm máy CASIO từng phím bấm cụ thể (vd: `MENU 9`, `SHIFT`, `CALC`, `MODE 7` / `TABLE`...) cho các dạng bài phù hợp để học sinh trung bình yếu có thể kiểm tra và tìm nhanh kết quả.'
          : '',
        uploadedImageTags
          ? `  + SỬ DỤNG HÌNH ẢNH TỪ TÀI LIỆU TẢI LÊN: Hiện có các hình: ${uploadedImageTags}. Hãy chèn đúng thẻ ${extractedImages.map((img) => img.tag).join(' hoặc ')} trên một dòng riêng ngay tại vị trí minh họa phù hợp trong phiếu.`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    }

    const solutionInstruction = briefSolution
      ? `\n- BẮT BUỘC kèm theo phần "Lời giải:" NGẮN GỌN, rõ ràng từng bước cơ bản, dùng ngôn ngữ và công thức dễ hiểu để học sinh trung bình đọc là hiểu ngay (không viết dài dòng, không nhảy bước khó).`
      : includeSolution && (taskGroup === 'full_exam' || template !== 'essay') && taskGroup !== 'worksheet'
      ? `\n- Kèm theo phần "Lời giải:" ngắn gọn, chính xác sau mỗi câu.`
      : '';

    const taskInstruction =
      taskGroup === 'similar'
        ? [
            `Nhiệm vụ: Đọc hiểu kỹ câu hỏi gốc (từ ảnh hoặc văn bản, kể cả mọi công thức toán học, ký hiệu, hình vẽ nếu có) và tạo ra ${similarCount} câu hỏi TƯƠNG TỰ.`,
            `Mức độ biến đổi: ${LEVEL_LABELS[similarLevel]}.`,
            `Định dạng đầu ra BẮT BUỘC: ${TEMPLATE_LABELS[template]}.`,
          ].join(' ')
        : taskGroup === 'full_exam'
        ? `Nhiệm vụ: Tạo một ĐỀ HOÀN CHỈNH gồm 3 phần (Phần I: 12 câu trắc nghiệm 4 lựa chọn; Phần II: 4 câu Đúng/Sai; Phần III: 6 câu Trả lời ngắn) theo cấu trúc công văn mới nhất của Bộ GD&ĐT.`
        : taskGroup === 'worksheet'
        ? `Nhiệm vụ: Từ nội dung bài học đính kèm (văn bản/hình ảnh), hãy thiết kế một PHIẾU HỌC TẬP hoàn chỉnh gồm 2 phần (Phần I: Kiến thức trọng tâm; Phần II: Các ví dụ minh họa) cho học sinh từ trung bình yếu trở lên theo chương trình GDPT 2018.`
        : `Nhiệm vụ: ${TASK_LABELS[taskGroup]}. Định dạng đầu ra BẮT BUỘC: ${TEMPLATE_LABELS[template]}.`;

    const roleHeader = hideSubjectGrade
      ? taskGroup === 'worksheet'
        ? 'Bạn là Chuyên gia Giáo dục tùy theo bộ môn và khối lớp trong tài liệu đính kèm, Chuyên gia giảng dạy theo phương pháp mới (phát triển phẩm chất và năng lực học sinh), am hiểu sâu sắc Chương trình GDPT 2018 và thiết kế phiếu học tập.'
        : 'Bạn là Chuyên gia Giáo dục tùy theo bộ môn và khối lớp trong yêu cầu, Chuyên gia giảng dạy theo phương pháp mới, am hiểu sâu sắc Chương trình GDPT 2018 và cấu trúc đề thi mới của Bộ GD&ĐT; đồng thời đọc hiểu chính xác mọi công thức, đồ thị, hình vẽ từ ảnh chụp hoặc văn bản.'
      : taskGroup === 'worksheet'
        ? `Bạn là Chuyên gia Giáo dục tùy theo từng bộ môn (hiện tại: ${subject} THPT), Chuyên gia giảng dạy theo phương pháp mới (phát triển phẩm chất và năng lực học sinh), am hiểu sâu sắc Chương trình GDPT 2018 (bộ sách Kết nối tri thức với cuộc sống - Lớp ${grade}) và thiết kế phiếu học tập.`
        : `Bạn là Chuyên gia Giáo dục bộ môn ${subject} THPT, Chuyên gia giảng dạy theo phương pháp mới, am hiểu sâu sắc Chương trình GDPT 2018 (bộ sách Kết nối tri thức với cuộc sống - Lớp ${grade}) và cấu trúc đề thi mới của Bộ GD&ĐT; đồng thời đọc hiểu chính xác mọi công thức, đồ thị, hình vẽ từ ảnh chụp hoặc văn bản.`;

    const requestedChapters = extractRequestedChapters(prompt);
    const chapterDistributionRule =
      taskGroup === 'full_exam' && requestedChapters.length >= 2
        ? (() => {
            const chCount = requestedChapters.length;
            const p1Per = Math.floor(12 / chCount);
            const p2Per = Math.floor(4 / chCount);
            const p3Per = Math.floor(6 / chCount);
            const p1Ranges = requestedChapters.map((ch, idx) => {
              const start = idx * p1Per + 1;
              const end = idx === chCount - 1 ? 12 : (idx + 1) * p1Per;
              return `Câu ${start}–${end}: Chương ${ch}`;
            });
            const p2Ranges = requestedChapters.map((ch, idx) => {
              const start = idx * p2Per + 1;
              const end = idx === chCount - 1 ? 4 : (idx + 1) * p2Per;
              return `Câu ${start}–${end}: Chương ${ch}`;
            });
            const p3Ranges = requestedChapters.map((ch, idx) => {
              const start = idx * p3Per + 1;
              const end = idx === chCount - 1 ? 6 : (idx + 1) * p3Per;
              return `Câu ${start}–${end}: Chương ${ch}`;
            });
            return (
              `\n- PHÂN BỔ CÂU HỎI BẮT BUỘC THEO ĐÚNG TỪNG CHƯƠNG (VI PHẠM LÀ SAI):\n` +
              `  + PHẦN I (12 câu): ${p1Ranges.join('; ')}.\n` +
              `  + PHẦN II (4 câu): ${p2Ranges.join('; ')}.\n` +
              `  + PHẦN III (6 câu): ${p3Ranges.join('; ')}.`
            );
          })()
        : '';

    const hasUploadedReference = Boolean(
      refText.trim() || refImageDataUrl || extractedImages.length > 0
    );
    const groundingRule = hasUploadedReference
      ? '- NGUYÊN TẮC NGUỒN KIẾN THỨC BẮT BUỘC (CÓ TỆP TẢI LÊN): AI PHẢI TUYỆT ĐỐI DỰA HOÀN TOÀN VÀO KIẾN THỨC, ĐỊNH NGHĨA, CÔNG THỨC, KÝ HIỆU VÀ BÀI TẬP TRONG TỆP TÀI LIỆU ĐÃ TẢI LÊN. TUYỆT ĐỐI KHÔNG TỰ Ý SÁNG TÁC NỘI DUNG NGOÀI PHẠM VI TÀI LIỆU TẢI LÊN (chỉ được phép biến đổi số liệu/tình huống tương đương đúng chuẩn dạng bài trong tệp nếu tạo câu hỏi tương tự/đề thi). Nếu yêu cầu vượt ra ngoài nội dung có trong tệp tải lên hoặc thiếu dữ liệu, đánh dấu câu đó verification_status: "uncertain".'
      : hideSubjectGrade
      ? '- NGUYÊN TẮC NGUỒN KIẾN THỨC BẮT BUỘC (KHÔNG CÓ TỆP TẢI LÊN): Khi không có tệp tải lên, AI tự tạo nội dung nhưng PHẢI TUYỆT ĐỐI BÁM SÁT CHÍNH XÁC nội dung, thuật ngữ, ký hiệu, cấu trúc và chuẩn kiến thức của bộ sách giáo khoa "Kết nối tri thức với cuộc sống" (Chương trình GDPT 2018), không đưa kiến thức ngoài chương trình.'
      : `- NGUYÊN TẮC NGUỒN KIẾN THỨC BẮT BUỘC (KHÔNG CÓ TỆP TẢI LÊN): Khi không có tệp tải lên, AI tự tạo nội dung nhưng PHẢI TUYỆT ĐỐI BÁM SÁT CHÍNH XÁC nội dung, thuật ngữ, ký hiệu và chuẩn kiến thức của sách giáo khoa ${subject} ${grade} - bộ sách "Kết nối tri thức với cuộc sống" (Chương trình GDPT 2018), không đưa kiến thức ngoài chương trình.`;

    return [
      roleHeader,
      taskInstruction,
      'Quy tắc trình bày:',
      '- KHÔNG viết lời chào hay câu mở đầu thừa (như "Tuyệt vời!", "Dưới đây là..."), xuất thẳng nội dung đề thi bắt đầu từ tiêu đề / PHẦN I.',
      groundingRule,
      '- Đánh số câu rõ ràng: "Câu 1.", "Câu 2.", ...',
      '- Mọi công thức toán học đặt trong cặp $...$ theo chuẩn LaTeX (ví dụ $\\frac{x^2-1}{x-1}$, $\\sqrt{x+1}$, $\\int_0^1 f(x)\\,dx$).',
      '- TUÂN THỦ TUYỆT ĐỐI 100% mọi chi tiết trong yêu cầu của giáo viên (số lượng câu, phân bổ ĐẦY ĐỦ tất cả các chương/chủ đề được yêu cầu như Chương I và Chương II, loại hàm số, nội dung cần hỏi, mức độ Biết / Hiểu / Vận dụng), không được bỏ sót chương/chủ đề nào:',
      '  + Mức độ Biết: nhận biết công thức, đọc trực tiếp từ đồ thị/bảng biến thiên, áp dụng công thức cơ bản 1 bước.',
      '  + Mức độ Hiểu: thông hiểu tính chất, biến đổi trung bình 2-3 bước, liên hệ giữa đồ thị/BBT và tham số đơn giản.',
      '  + Mức độ Vận dụng: bài toán tổng hợp, chứa tham số hoặc gắn thực tế, cần phân tích và kết hợp nhiều kiến thức.',
      '  + Nếu yêu cầu "hai chia bậc nhất" / "bậc hai chia bậc nhất" / "bậc 2/1" / "hàm 2/1": BẮT BUỘC dùng hàm phân thức bậc 2 trên bậc 1 dạng $y = \\frac{ax^2+bx+c}{dx+e}$ (với $a \\neq 0, d \\neq 0$, tử không chia hết cho mẫu, vd: $\\frac{x^2-2x+2}{x-1}$ hoặc $\\frac{x^2+2x}{x+1}$). TUYỆT ĐỐI KHÔNG dùng hàm bậc 1 trên bậc 1 $\\frac{ax+b}{cx+d}$.',
      '  + Nếu yêu cầu "hỏi phương trình hàm số" / "tìm hàm số" / "nhận dạng đồ thị": Đề bài PHẢI hỏi xác định công thức hàm số từ đồ thị (ví dụ: "Đường cong trong hình bên là đồ thị của hàm số nào dưới đây?"), KHÔNG ghi sẵn công thức tổng quát kiểu $y = \\frac{ax+b}{cx+d}$ rồi hỏi "Mệnh đề nào dưới đây đúng?". Các phương án A, B, C, D phải là 4 phương trình hàm số cụ thể cùng dạng, trong đó đúng 1 đáp án trùng khớp chính xác với biểu thức trong thẻ [VẼ_ĐỒ_THỊ: ...].',
      '- Đảm bảo đáp số chính xác 100%.',
      formatInstruction,
      chapterDistributionRule,
      solutionInstruction,
      drawInstruction,
      AI_EXAM_STRICT_VERIFICATION_PROMPT,
      (() => {
        const effectiveRef = selectRelevantLessonText(refPages, refText, prompt);
        return effectiveRef ? `\nNội dung tệp tham khảo:\n${effectiveRef}` : '';
      })(),
      prompt.trim()
        ? `\nCâu hỏi gốc / Yêu cầu BẮT BUỘC của giáo viên (PHẢI TUÂN THỦ TUYỆT ĐỐI 100%, phân bổ đều câu hỏi qua TẤT CẢ các chương/chủ đề đã nêu, không được bỏ sót chương nào và phải hoàn thành đầy đủ đến câu cuối cùng):\n${prompt.trim()}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  };

  const callGeminiDirectFallback = async (fullPrompt: string): Promise<string> => {
    const keys = apiKeysText
      .split(/[\n,;]+/)
      .map((k) => k.trim())
      .filter(Boolean);
    if (keys.length === 0) {
      throw new Error('Chưa có Gemini API Key. Bấm nút "API Key" ở góc trên để dán key vào.');
    }

    const parts: any[] = [{ text: fullPrompt }];
    const skipPdfCoverImages = taskGroup === 'full_exam' && refText.trim().length > 500;
    const imagesForAi = skipPdfCoverImages
      ? []
      : extractedImages.length > 0
      ? extractedImages.slice(0, 3).map((img) => img.dataUrl)
      : refImageDataUrl
      ? [refImageDataUrl]
      : [];
    for (const imgUrl of imagesForAi) {
      const match = imgUrl.match(/^data:([^;]+);base64,/);
      const mimeType = match ? match[1] : 'image/jpeg';
      const data = imgUrl.includes(',') ? imgUrl.split(',')[1] : imgUrl;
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
    const isHeavyTask = taskGroup === 'full_exam' || taskGroup === 'worksheet';
    const maxOutputTokens = isHeavyTask ? 16384 : 4096;
    const perReqTimeoutMs = isHeavyTask ? 150000 : 45000;
    const deadModels = new Set<string>();
    const deadKeys = new Set<string>();
    let lastErr = '';

    const tryModelsForKey = async (key: string, modelList: string[]): Promise<string | null> => {
      for (const model of modelList) {
        if (deadModels.has(model) || deadKeys.has(key)) continue;
        const supportsThinking = /(?:2\.5|3\.)/i.test(model);
        const attemptConfigs: Record<string, any>[] = supportsThinking
          ? [
              {
                temperature: 0.3,
                maxOutputTokens,
                responseMimeType: 'application/json',
                responseSchema: AI_EXAM_RESPONSE_JSON_SCHEMA,
                thinkingConfig: { thinkingBudget: 0 },
              },
              {
                temperature: 0.3,
                maxOutputTokens,
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingBudget: 0 },
              },
              { temperature: 0.3, maxOutputTokens, responseMimeType: 'application/json' },
              { temperature: 0.3, maxOutputTokens },
            ]
          : [
              { temperature: 0.3, maxOutputTokens, responseMimeType: 'application/json' },
              { temperature: 0.3, maxOutputTokens },
            ];

        for (const genConfig of attemptConfigs) {
          const reqController = new AbortController();
          const reqTimer = setTimeout(() => reqController.abort(), perReqTimeoutMs);
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
            const r = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: reqController.signal,
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: genConfig,
              }),
            });
            const json = await r.json();
            const resParts = json?.candidates?.[0]?.content?.parts;
            const text = Array.isArray(resParts)
              ? resParts
                  .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
                  .map((p: any) => p.text)
                  .join('')
              : '';
            if (r.ok && text) {
              try {
                localStorage.setItem(STORAGE_MODEL_ID, model);
              } catch {
                // ignore
              }
              return text;
            }
            const errMsg = json?.error?.message || `HTTP ${r.status}`;
            lastErr = errMsg;
            if (/thinking/i.test(errMsg) && genConfig.thinkingConfig) {
              continue; // Thử lại ngay cùng model nhưng bỏ thinkingConfig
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
          } catch (e: any) {
            lastErr = e?.name === 'AbortError' ? `Quá thời gian chờ (${model})` : e?.message || String(e);
            break;
          } finally {
            clearTimeout(reqTimer);
          }
        }
      }
      return null;
    };

    for (const key of keys) {
      if (deadKeys.has(key)) continue;
      const directResult = await tryModelsForKey(key, models);
      if (directResult) return directResult;

      if (!deadKeys.has(key)) {
        const discovered = await discoverDirectModels(key, new Set(models), 6);
        if (discovered.length > 0) {
          const discoveredResult = await tryModelsForKey(key, discovered);
          if (discoveredResult) return discoveredResult;
        }
      }
    }

    throw new Error(`Không gọi được Gemini AI: ${lastErr}`);
  };

  const handleGenerate = async () => {
    if (!prompt.trim() && !refImageDataUrl && !refText.trim()) {
      const msg = 'Vui lòng dán câu hỏi gốc, chọn ảnh hoặc nhập yêu cầu.';
      setErrorMsg(msg);
      setErrorIsQuota(false);
      onToast(msg, 'error');
      return;
    }

    setErrorMsg(null);
    setErrorIsQuota(false);
    setIsGenerating(true);
    const fullPrompt = buildSystemPrompt();

    const applyAiResult = async (rawAiText: string) => {
      const verified = parseAndVerifyAiExamResponse(rawAiText);
      setUncertainItems(verified.uncertainItems);
      setShowUncertainQueue(verified.uncertainItems.length > 0 && verified.verifiedCount === 0);

      if (!verified.verifiedMarkdown) {
        setResultText('');
        onToast(
          `Không có câu nào đạt kiểm định (${verified.uncertainItems.length} câu đưa vào hàng chờ kiểm tra thủ công).`,
          'info'
        );
        return;
      }

      const normalizedTags = normalizeInlineVisualTags(verified.verifiedMarkdown);
      const cleanedText = autoDrawGraphs ? stripRedundantMarkdownBbt(normalizedTags) : normalizedTags;
      const resolved = await resolveAiAutoCrops(cleanedText, extractedImages);
      setResultText(resolved.processedText);
      setExtractedImages(resolved.finalImages);
      if (verified.uncertainItems.length > 0) {
        onToast(
          `Đã tạo ${verified.verifiedCount} câu đạt kiểm định; ẩn ${verified.uncertainItems.length} câu nghi ngờ vào hàng chờ.`,
          'info'
        );
      } else {
        onToast(`AI đã tạo và kiểm định xong (${verified.verifiedCount} câu)!`, 'success');
      }
    };

    let directAttempted = false;
    let directFailedWithNetwork = false;
    let directQuotaErr = '';

    if (parsedKeysCount > 0) {
      directAttempted = true;
      try {
        const directText = await callGeminiDirectFallback(fullPrompt);
        await applyAiResult(directText);
        setIsGenerating(false);
        return;
      } catch (directErr: any) {
        const errText = directErr?.message || String(directErr);
        if (/failed to fetch|network|cors/i.test(errText)) {
          directFailedWithNetwork = true;
        } else if (isQuotaError(errText)) {
          // Key người dùng đã hết hạn mức: thử dự phòng qua máy chủ /api/gemini (GEMINI_API_KEY của hệ thống)
          directQuotaErr = errText;
        } else {
          const formatted = formatFriendlyGeminiError(errText);
          setErrorMsg(formatted.message);
          setErrorIsQuota(formatted.isQuota);
          onToast(formatted.message, 'error');
          setIsGenerating(false);
          return;
        }
      }
    }

    const isHeavyTask = taskGroup === 'full_exam' || taskGroup === 'worksheet';
    const timeoutMs = isHeavyTask ? 180000 : 60000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const skipPdfCoverImages = taskGroup === 'full_exam' && refText.trim().length > 500;
    const imagesForServer = skipPdfCoverImages
      ? []
      : extractedImages.length > 0
      ? extractedImages.slice(0, 3).map((img) => img.dataUrl)
      : refImageDataUrl
      ? [refImageDataUrl]
      : [];

    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: fullPrompt,
          model: 'gemini-2.5-flash',
          apiKey: !directQuotaErr && apiKeysText.trim() ? apiKeysText.trim() : undefined,
          imageBase64: imagesForServer[0] || undefined,
          imagesBase64: imagesForServer.length > 0 ? imagesForServer : undefined,
          temperature: 0.3,
          maxOutputTokens: isHeavyTask ? 16384 : 4096,
          responseMimeType: 'application/json',
          responseSchema: AI_EXAM_RESPONSE_JSON_SCHEMA,
        }),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }

      if (res.ok && data?.text) {
        await applyAiResult(data.text);
        return;
      }

      if (
        (!data || res.status === 404 || res.status === 504) &&
        parsedKeysCount > 0 &&
        (!directAttempted || directFailedWithNetwork)
      ) {
        const directText = await callGeminiDirectFallback(fullPrompt);
        await applyAiResult(directText);
        return;
      }

      throw new Error(directQuotaErr || data?.error || `Lỗi máy chủ (${res.status}).`);
    } catch (err: any) {
      const rawMsg =
        err?.name === 'AbortError'
          ? `Quá thời gian chờ (${Math.round(timeoutMs / 1000)}s). Hãy thử lại hoặc giảm số câu.`
          : directQuotaErr || err?.message || 'Không thể kết nối tới AI.';
      const formatted = formatFriendlyGeminiError(rawMsg);
      setErrorMsg(formatted.message);
      setErrorIsQuota(formatted.isQuota);
      onToast(formatted.message, 'error');
    } finally {
      clearTimeout(timer);
      setIsGenerating(false);
    }
  };

  const handleInsertToWord = async () => {
    if (!resultText.trim()) return;
    setIsInserting(true);
    try {
      const res = await insertAiContentIntoWord(resultText, {
        formulaMode,
        underlineCorrect,
        autoDrawGraphs,
        widthCm: widthCm || 7,
        transformText: formulaMode === 'unicode' ? convertLatexToUnicode : undefined,
        renderVisualBlob:
          renderVisualBlob ??
          (async (kind, expr) => {
            const asset = await renderAiVisualAsset(kind, expr);
            return asset?.blob ?? null;
          }),
        uploadedImages: extractedImages.map((img) => ({
          id: img.id,
          dataUrl: img.dataUrl,
        })),
      });
      onToast(res.message, res.mode === 'word' ? 'success' : 'info');
    } catch (err: any) {
      onToast(err?.message || 'Lỗi khi chèn vào Word.', 'error');
    } finally {
      setIsInserting(false);
    }
  };

  const handleCopyResult = async () => {
    if (!resultText.trim()) return;
    const text = formulaMode === 'unicode' ? convertLatexToUnicode(resultText) : resultText;
    await navigator.clipboard.writeText(text);
    onToast('Đã sao chép văn bản kết quả!', 'success');
  };

  const handleDownloadDocx = async () => {
    if (!resultText.trim()) return;
    setIsExportingDocx(true);
    try {
      // Quy tắc xuất .docx: luôn xuất công thức chuẩn MathType/OMML, không xuất text thô dính ký hiệu $
      const docxFormulaMode: WordFormulaMode =
        formulaMode === 'latex' ? 'mathtype' : formulaMode;
      const blob = await exportExamToDocxBlob(resultText, {
        formulaMode: docxFormulaMode,
        underlineCorrect,
        autoDrawGraphs,
        widthCm: widthCm || 7,
        renderVisualBlob:
          renderVisualBlob ??
          (async (kind, expr) => {
            const asset = await renderAiVisualAsset(kind, expr);
            return asset?.blob ?? null;
          }),
        uploadedImages: extractedImages.map((img) => ({
          id: img.id,
          dataUrl: img.dataUrl,
        })),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `DeThi_AI_${formulaMode === 'mathtype' ? 'MathType' : formulaMode}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onToast(
        formulaMode === 'mathtype'
          ? 'Đã tải file Word (.docx) chứa công thức MathType!'
          : 'Đã tải file Word (.docx) thành công!',
        'success'
      );
    } catch (err: any) {
      onToast(err?.message || 'Lỗi khi xuất file Word (.docx).', 'error');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleCopyFigure = async (fig: RenderedFigure) => {
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': fig.blob })]);
        onToast(`Đã sao chép hình ${fig.expr} (300 DPI)!`, 'success');
      }
    } catch {
      onToast('Không thể sao chép ảnh vào Clipboard.', 'error');
    }
  };

  const handleDownloadFigure = (fig: RenderedFigure) => {
    const a = document.createElement('a');
    a.href = fig.dataUrl;
    a.download = `HinhMinhHoa_${fig.kind}.png`;
    a.click();
  };

  return (
    <div className="space-y-2">
      {/* Khung cấu hình */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
        {/* Hàng nút tiện ích trên cùng */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-slate-100">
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

          {!hideAttachmentButtons && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handlePasteClipboard}
                className="px-2 py-1 rounded border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[10px] font-semibold text-[#0d7377] flex items-center gap-1"
                title="Dán ảnh chụp câu hỏi hoặc văn bản từ Clipboard"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>Dán ảnh / Đề</span>
              </button>

              <label
                className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 cursor-pointer flex items-center gap-1"
                title="Tải tệp bài học (.doc, .docx, .pdf hoặc ảnh)"
              >
                {isExtractingFile ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Upload className="w-3 h-3" />
                )}
                <span>{isExtractingFile ? 'Đang đọc...' : 'Tải bài học'}</span>
                <input
                  type="file"
                  accept=".doc,.docx,.pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/*,.txt,.md"
                  onChange={handleUploadReference}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>

        {/* Ô nhập API Key */}
        {showApiKeys && (
          <div className="p-2 rounded bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-semibold text-slate-600">Dán Gemini API Key (mỗi dòng 1 key):</span>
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

        {lockedTaskGroup === 'worksheet' && (
          <div className="px-2 py-1.5 rounded bg-teal-50/70 border border-teal-200/80 text-[10.5px] text-[#0d7377] leading-snug">
            <b>Tạo Phiếu học tập (GDPT 2018):</b> Bấm <b>Tải bài học</b> (.doc, .docx, .pdf hoặc Ảnh) ở trên để AI tạo phiếu gồm <b>Kiến thức trọng tâm</b> &amp; <b>Ví dụ minh họa</b> cho HS từ trung bình yếu trở lên.
          </div>
        )}

        {/* Nhóm việc, Mẫu, Môn & Lớp (KNTT THPT) */}
        {(!lockedTaskGroup || !hideSubjectGrade) && (
          <div
            className={`grid gap-1.5 ${
              lockedTaskGroup === 'worksheet' || hideSubjectGrade
                ? 'grid-cols-2'
                : 'grid-cols-2 sm:grid-cols-4'
            }`}
          >
            {!lockedTaskGroup && (
              <select
                value={taskGroup}
                onChange={(e) => setTaskGroup(e.target.value as TaskGroup)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
              >
                {Object.entries(TASK_LABELS)
                  .filter(([k]) => k !== 'worksheet')
                  .map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
              </select>
            )}

            {!lockedTaskGroup && (
              <select
                value={template}
                disabled={taskGroup === 'full_exam' || taskGroup === 'worksheet'}
                onChange={(e) => setTemplate(e.target.value as QuestionTemplate)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium disabled:opacity-50"
              >
                {Object.entries(TEMPLATE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            )}

            {!hideSubjectGrade && (
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
                title="Môn học (Kết nối tri thức với cuộc sống)"
              >
                {SUBJECT_OPTIONS.map((subj) => (
                  <option key={subj} value={subj}>
                    Môn: {subj}
                  </option>
                ))}
              </select>
            )}

            {!hideSubjectGrade && (
              <select
                value={grade}
                onChange={(e) => setGrade(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
                title="Lớp THPT (Kết nối tri thức với cuộc sống)"
              >
                {GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    Lớp {g} (KNTT)
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Tùy chọn riêng cho Phiếu học tập */}
        {taskGroup === 'worksheet' && (
          <div className="p-2 rounded bg-teal-50/60 border border-teal-100 space-y-1.5 text-[10.5px]">
            <div className="flex flex-wrap items-center gap-3 text-slate-700 font-medium">
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wsIncludeTheory}
                  onChange={(e) => setWsIncludeTheory(e.target.checked)}
                  className="accent-[#0d7377]"
                />
                <span>Tóm tắt lí thuyết</span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wsIncludeCasio}
                  onChange={(e) => setWsIncludeCasio(e.target.checked)}
                  className="accent-[#0d7377]"
                />
                <span>Hướng dẫn CASIO</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-teal-100/80">
              <span className="text-[10px] font-semibold text-slate-600">Mức độ thiết kế:</span>
              {(
                [
                  ['biet', 'Biết'],
                  ['hieu', 'Hiểu'],
                  ['vandung', 'Vận dụng'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={wsLevels[key]}
                    onChange={(e) =>
                      setWsLevels((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="accent-[#0d7377]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Tùy chọn riêng cho Tạo câu hỏi tương tự */}
        {taskGroup === 'similar' && (
          <div className="grid grid-cols-3 gap-1.5 p-1.5 rounded bg-teal-50/60 border border-teal-100 text-[10px]">
            <div>
              <span className="block text-slate-500 mb-0.5">Số câu tạo</span>
              <select
                value={similarCount}
                onChange={(e) => setSimilarCount(Number(e.target.value))}
                className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white font-semibold"
              >
                {[1, 2, 3, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} câu
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="block text-slate-500 mb-0.5">Mức độ</span>
              <select
                value={similarLevel}
                onChange={(e) => setSimilarLevel(e.target.value as SimilarLevel)}
                className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white font-medium"
              >
                {Object.entries(LEVEL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-end pb-1 gap-1 cursor-pointer text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={includeSolution}
                onChange={(e) => setIncludeSolution(e.target.checked)}
                className="accent-[#0d7377]"
              />
              <span>Kèm lời giải</span>
            </label>
          </div>
        )}

        {/* Xem trước tệp / hình ảnh bài học đã tải lên */}
        {(refImageDataUrl || refFileName || extractedImages.length > 0) && (
          <div className="p-1.5 rounded border border-slate-200 bg-slate-50 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 text-[10.5px] text-slate-700 truncate">
                <b className="text-[#0d7377]">{refFileName || 'Tệp đính kèm'}</b>
                {refText ? ` • ${refText.length} ký tự` : ''}
                {extractedImages.length > 0 ? ` • ${extractedImages.length} hình` : ''}
              </div>
              <button
                type="button"
                onClick={() => {
                  setRefFileName('');
                  setRefImageDataUrl(null);
                  setRefText('');
                  setRefPages(undefined);
                  setExtractedImages([]);
                }}
                className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-rose-600 shrink-0"
                title="Xóa tệp/ảnh mẫu"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Ô nhập câu hỏi gốc / yêu cầu (hỗ trợ Ctrl+V ảnh trực tiếp) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] font-semibold text-slate-500">
              Câu hỏi gốc / Yêu cầu (Ctrl+V ảnh hoặc Ctrl+Enter gửi)
            </span>
            {isWordHost && (
              <button
                type="button"
                onClick={handleReadSelection}
                className="flex items-center gap-1 text-[10px] font-semibold text-[#0d7377] hover:underline"
              >
                <ScanText className="w-3 h-3" />
                <span>Lấy từ Word</span>
              </button>
            )}
          </div>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onPaste={handleTextareaPaste}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === 'Enter') {
                e.preventDefault();
                handleGenerate();
              }
            }}
            rows={4}
            className="w-full px-2 py-1.5 rounded border border-slate-300 text-[11px] focus:outline-none focus:border-[#0d7377]"
            placeholder={
              lockedTaskGroup === 'worksheet'
                ? 'Nhập thêm yêu cầu cho phiếu học tập (VD: thêm 3 ví dụ cơ bản, có chỗ trống cho học sinh điền)...'
                : 'Ví dụ: Soạn 3 câu | Chủ đề: Hàm số bậc 2 chia bậc 1 | Hỏi về: Phương trình hàm số từ đồ thị | Mức độ: Hiểu (Ctrl+V ảnh hoặc Ctrl+Enter gửi)'
            }
          />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 rounded bg-slate-50 border border-slate-200/80 px-2 py-1 text-[10px] text-slate-600">
            <span className="leading-snug">
              <b className="text-slate-700">Gợi ý:</b> Số câu • Nội dung/Chủ đề • Hỏi về gì • Mức độ
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(['Biết', 'Hiểu', 'Vận dụng'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    if (/\[Biết \/ Hiểu \/ Vận dụng\]/i.test(prompt)) {
                      setPrompt(prompt.replace(/\[Biết \/ Hiểu \/ Vận dụng\]/i, lvl));
                    } else if (/Mức độ\s*:/i.test(prompt)) {
                      setPrompt(prompt.replace(/(Mức độ\s*:\s*)([^\n]*)/i, `$1${lvl}`));
                    } else {
                      setPrompt((prev) =>
                        prev.trim() ? `${prev.trim()}\n- Mức độ: ${lvl}` : `- Mức độ: ${lvl}`
                      );
                    }
                  }}
                  className="px-1.5 py-0.5 rounded border border-teal-200 bg-teal-50 hover:bg-teal-100 text-[#0d7377] font-semibold transition-colors"
                  title={`Chèn mức độ ${lvl} vào yêu cầu`}
                >
                  {lvl}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (taskGroup === 'full_exam') {
                    setPrompt(
                      `- Nội dung / Chủ đề: [VD: Chương I - Khảo sát hàm số]\n- Hỏi về: [VD: Nhận dạng đồ thị, cực trị, tiệm cận, bài toán thực tế]\n- Mức độ: [Biết / Hiểu / Vận dụng]`
                    );
                  } else {
                    setPrompt(
                      `- Số câu: [3]\n- Nội dung / Chủ đề: [VD: Hàm số bậc hai chia bậc nhất]\n- Hỏi về: [VD: Phương trình hàm số từ đồ thị]\n- Mức độ: [Biết / Hiểu / Vận dụng]`
                    );
                  }
                }}
                className="px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold transition-colors"
                title="Điền nhanh khung mẫu 4 ý vào ô nhập"
              >
                Điền mẫu
              </button>
            </div>
          </div>
        </div>

        {/* Tùy chọn chèn gọn trên 1 hàng */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-slate-700 pt-0.5">
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={underlineCorrect}
              onChange={(e) => setUnderlineCorrect(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Gạch chân ĐA</span>
          </label>

          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={autoDrawGraphs}
              onChange={(e) => setAutoDrawGraphs(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Tự vẽ hình</span>
          </label>

          <label
            className="flex items-center gap-1 cursor-pointer"
            title="AI sinh lời giải ngắn gọn, từng bước cơ bản cho học sinh trung bình dễ hiểu"
          >
            <input
              type="checkbox"
              checked={briefSolution}
              onChange={(e) => setBriefSolution(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Giải ngắn gọn</span>
          </label>

          <select
            value={formulaMode}
            onChange={(e) => setFormulaMode(e.target.value as WordFormulaMode)}
            className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-[10px] font-medium"
            title="Định dạng công thức"
          >
            <option value="mathtype">MathType (Trực tiếp)</option>
            <option value="omml">Equation Word (Tự động)</option>
            <option value="latex">LaTeX (MathType Alt+\)</option>
            <option value="unicode">Unicode</option>
          </select>
        </div>

        {/* Nút gửi */}
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="flex-1 py-2 px-3 rounded-md bg-[#0d7377] hover:bg-[#0a5c5f] disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
          >
            {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{isGenerating ? 'Đang xử lý...' : 'Gửi cho AI'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setResultText('');
              setUncertainItems([]);
              setShowUncertainQueue(false);
              setRenderedFigures([]);
              setErrorMsg(null);
              setErrorIsQuota(false);
            }}
            className="px-2.5 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-600 flex items-center justify-center"
            title="Xóa kết quả"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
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

      {/* Hàng chờ kiểm tra thủ công cho nội dung chưa đạt verification_status = "verified" */}
      {uncertainItems.length > 0 && (
        <div className="bg-amber-50/90 rounded-lg border border-amber-200 p-2.5 space-y-1.5 text-[11px] text-amber-900">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-bold text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                Hàng chờ kiểm tra thủ công ({uncertainItems.length} câu chưa chắc chắn đã bị loại khỏi đề)
              </span>
            </span>
            <button
              type="button"
              onClick={() => setShowUncertainQueue((v) => !v)}
              className="px-2 py-0.5 rounded border border-amber-300 bg-white hover:bg-amber-100 text-[10px] font-semibold text-amber-800"
            >
              {showUncertainQueue ? 'Thu gọn' : 'Xem chi tiết'}
            </button>
          </div>
          {showUncertainQueue && (
            <div className="space-y-1.5 pt-1 border-t border-amber-200/80">
              {uncertainItems.map((item, idx) => (
                <div
                  key={`uncertain-${idx}`}
                  className="p-2 rounded bg-white border border-amber-200 space-y-1 overflow-x-auto"
                >
                  <div className="font-semibold text-amber-900">
                    Câu {item.number} — <span className="text-rose-700">{item.uncertainty_reason || 'Chưa đạt kiểm định'}</span>
                  </div>
                  <div className="text-[11px] text-slate-700">
                    <MathRenderer content={item.question_text || ''} inline={false} className="!my-0 !p-1.5" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Kết quả văn bản + xem trước công thức toán học & hình ảnh */}
      {resultText && (
        <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="flex items-center gap-1 font-bold text-[11px] text-[#0d7377]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Kết quả AI</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setResultViewMode('preview')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 border transition-colors ${
                  resultViewMode === 'preview'
                    ? 'bg-[#0d7377] text-white border-[#0d7377]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Xem công thức</span>
              </button>
              <button
                type="button"
                onClick={() => setResultViewMode('raw')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 border transition-colors ${
                  resultViewMode === 'raw'
                    ? 'bg-[#0d7377] text-white border-[#0d7377]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Code2 className="w-3 h-3" />
                <span>Sửa văn bản</span>
              </button>
            </div>
          </div>

          {resultViewMode === 'preview' ? (
            (() => {
              const previewImageMap: Record<string, string> = {};
              extractedImages.forEach((img) => {
                previewImageMap[img.id] = img.dataUrl;
              });
              let figIdx = 0;
              const previewText = normalizeInlineVisualTags(resultText)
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
                      const key = `fig_${figIdx}`;
                      previewImageMap[key] = fig.dataUrl;
                      return `\n\n![Hình minh họa](${key})\n\n`;
                    }
                  }
                  return line;
                })
                .join('\n');

              return (
                <div className="overflow-x-auto rounded border border-slate-200 bg-slate-50/70 p-2.5 text-[12px] text-slate-800">
                  <MathRenderer
                    content={previewText}
                    inline={false}
                    className="!my-0 !p-0 !bg-transparent !border-0 text-[12px]"
                    imageMap={previewImageMap}
                  />
                </div>
              );
            })()
          ) : (
            <textarea
              value={resultText}
              onChange={(e) => setResultText(e.target.value)}
              rows={8}
              className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-sans leading-relaxed focus:outline-none focus:border-[#0d7377]"
            />
          )}

          {/* Hiển thị các hình vẽ 300 DPI được AI tự động tạo */}
          {renderedFigures.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-slate-100">
              <div className="flex items-center gap-1 text-[10.5px] font-bold text-slate-700">
                <ImageIcon className="w-3.5 h-3.5 text-[#0d7377]" />
                <span>Hình minh họa tự động ({renderedFigures.length} hình - 300 DPI):</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {renderedFigures.map((fig) => (
                  <div
                    key={fig.id}
                    className="p-1.5 rounded border border-slate-200 bg-slate-50 flex flex-col items-center gap-1.5"
                  >
                    <img
                      src={fig.dataUrl}
                      alt={fig.expr}
                      className="max-h-36 object-contain rounded bg-white border border-slate-100"
                    />
                    <div className="w-full flex items-center justify-between gap-1 text-[10px]">
                      <span className="truncate font-mono text-slate-600">{fig.expr}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyFigure(fig)}
                          className="px-1.5 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold"
                        >
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadFigure(fig)}
                          className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                          title="Tải PNG 300 DPI"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleInsertToWord}
              disabled={isInserting}
              className="flex-1 py-2 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
            >
              {isInserting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileCheck2 className="w-3.5 h-3.5" />}
              <span>{isWordHost ? 'Chèn vào Word' : 'Sao chép chuẩn'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={isExportingDocx}
              title="Tải file Word (.docx) chứa trực tiếp công thức đã chọn"
              className="px-2.5 py-2 rounded-md bg-[#0d7377] hover:bg-[#0a5c5f] disabled:opacity-60 text-white font-bold text-[11px] flex items-center gap-1 transition-colors"
            >
              {isExportingDocx ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Tải .docx</span>
            </button>
            <button
              type="button"
              onClick={handleCopyResult}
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
