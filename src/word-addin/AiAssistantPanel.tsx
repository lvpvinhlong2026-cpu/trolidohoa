import React, { useState } from 'react';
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
  ChevronDown,
  ChevronUp,
  ExternalLink,
} from 'lucide-react';
import { convertLatexToUnicode } from '../utils/examTools';
import { getSelectedTextFromWord, insertAiContentIntoWord } from './officeBridge';

const STORAGE_KEYS_ID = 'tro_li_do_hoa_gemini_keys';

type TaskGroup = 'exam' | 'similar' | 'solve' | 'lesson';
type QuestionTemplate = 'mc4' | 'tf7991' | 'short' | 'essay';

interface AiAssistantPanelProps {
  isWordHost: boolean;
  widthCm: number;
  renderVisualBlob: (kind: 'graph' | 'bbt', expr: string) => Promise<Blob | null>;
  onToast: (text: string, type?: 'success' | 'error' | 'info') => void;
}

const TASK_LABELS: Record<TaskGroup, string> = {
  exam: 'Soạn đề & câu hỏi Toán',
  similar: 'Tạo đề tương tự (CV 7991)',
  solve: 'Giải chi tiết & Biện luận',
  lesson: 'Soạn giáo án Toán (CV 5512)',
};

const TEMPLATE_LABELS: Record<QuestionTemplate, string> = {
  mc4: 'Trắc nghiệm 4 lựa chọn (A. B. C. D.)',
  tf7991: 'Trắc nghiệm Đúng / Sai (a, b, c, d)',
  short: 'Trả lời ngắn',
  essay: 'Tự luận',
};

export default function AiAssistantPanel({
  isWordHost,
  widthCm,
  renderVisualBlob,
  onToast,
}: AiAssistantPanelProps) {
  const [taskGroup, setTaskGroup] = useState<TaskGroup>('exam');
  const [template, setTemplate] = useState<QuestionTemplate>('mc4');
  const [prompt, setPrompt] = useState<string>(
    'Soạn 3 câu hỏi trắc nghiệm khảo sát hàm số bậc 3 và nhận diện đồ thị (Toán 12 - Kết nối tri thức)'
  );
  const [formulaMode, setFormulaMode] = useState<'latex' | 'unicode'>('latex');
  const [underlineCorrect, setUnderlineCorrect] = useState<boolean>(true);
  const [autoDrawGraphs, setAutoDrawGraphs] = useState<boolean>(true);

  const [refImageDataUrl, setRefImageDataUrl] = useState<string | null>(null);
  const [refText, setRefText] = useState<string>('');
  const [refFileName, setRefFileName] = useState<string>('');

  const [showApiKeys, setShowApiKeys] = useState<boolean>(false);
  const [apiKeysText, setApiKeysText] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS_ID) || '';
    } catch {
      return '';
    }
  });

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isInserting, setIsInserting] = useState<boolean>(false);
  const [resultText, setResultText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const handleReadSelection = async () => {
    try {
      const selected = await getSelectedTextFromWord();
      if (!selected) {
        onToast('Hãy bôi đen đoạn đề hoặc hàm số trong Word trước.', 'info');
        return;
      }
      setPrompt((prev) => (prev.trim() ? `${prev.trim()}\n\nNội dung từ Word:\n${selected}` : selected));
      onToast('Đã lấy nội dung đang chọn từ Word!', 'success');
    } catch {
      onToast('Không thể đọc vùng chọn từ Word.', 'error');
    }
  };

  const handleUploadReference = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRefFileName(file.name);

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        setRefImageDataUrl(typeof reader.result === 'string' ? reader.result : null);
        setRefText('');
      };
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        setRefText(typeof reader.result === 'string' ? reader.result.slice(0, 8000) : '');
        setRefImageDataUrl(null);
      };
      reader.readAsText(file);
    }
  };

  const buildSystemPrompt = (): string => {
    const drawInstruction = autoDrawGraphs
      ? `\n- Nếu câu hỏi có đề cập đến đồ thị hàm số hoặc bảng biến thiên của một hàm số cụ thể (bậc 2, bậc 3, bậc 4 trùng phương, phân thức bậc 1/1 hoặc 2/1), hãy thêm 1 dòng riêng ngay dưới đề câu hỏi với cú pháp chính xác: [VẼ_ĐỒ_THỊ: biểu_thức_f(x)] hoặc [VẼ_BBT: biểu_thức_f(x)] (ví dụ: [VẼ_ĐỒ_THỊ: x^3 - 3x + 2]).`
      : '';

    const answerMarkerInstruction = underlineCorrect
      ? `\n- Với câu trắc nghiệm 4 lựa chọn, đánh dấu đáp án đúng bằng dấu * ngay trước chữ cái đáp án (ví dụ: *A. ...), các đáp án còn lại viết bình thường B. ..., C. ..., D. .... Mỗi phương án xuống 1 dòng riêng.`
      : `\n- Ghi rõ đáp án đúng ở cuối mỗi câu hoặc phần Lời giải.`;

    return [
      'Bạn là Trợ lý AI chuyên môn Toán THPT/THCS tại Việt Nam.',
      `Nhiệm vụ hiện tại: ${TASK_LABELS[taskGroup]}.`,
      `Định dạng mẫu: ${TEMPLATE_LABELS[template]}.`,
      'Quy tắc trình bày:',
      '- Viết bằng tiếng Việt chuẩn sư phạm, đánh số câu theo dạng "Câu 1.", "Câu 2.", ...',
      '- Mọi công thức toán học đặt trong cặp $...$ (LaTeX chuẩn, ví dụ $\\frac{x^2-1}{x-1}$, $y = x^3 - 3x + 2$).',
      answerMarkerInstruction,
      drawInstruction,
      refText ? `\nTài liệu tham khảo đính kèm:\n${refText}` : '',
      `\nYêu cầu của giáo viên:\n${prompt.trim()}`,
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
      throw new Error(
        'Chưa có Gemini API Key. Hãy mở mục "Cài đặt API Key Gemini" ở trên và dán key của bạn vào.'
      );
    }

    const parts: any[] = [{ text: fullPrompt }];
    if (refImageDataUrl) {
      const match = refImageDataUrl.match(/^data:([^;]+);base64,/);
      const mimeType = match ? match[1] : 'image/jpeg';
      const data = refImageDataUrl.includes(',') ? refImageDataUrl.split(',')[1] : refImageDataUrl;
      parts.push({ inlineData: { mimeType, data } });
    }

    const models = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'];
    let lastErr = '';

    for (const key of keys) {
      for (const model of models) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
          const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: { temperature: 0.4, maxOutputTokens: 8192 },
            }),
          });
          const json = await r.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (r.ok && text) return text;
          lastErr = json?.error?.message || `HTTP ${r.status}`;
        } catch (e: any) {
          lastErr = e?.message || String(e);
        }
      }
    }

    throw new Error(`Không gọi được Gemini AI: ${lastErr}`);
  };

  const handleGenerate = async () => {
    if (!prompt.trim() && !refImageDataUrl) {
      const msg = 'Vui lòng nhập yêu cầu hoặc đính kèm tài liệu tham khảo.';
      setErrorMsg(msg);
      onToast(msg, 'error');
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);
    const fullPrompt = buildSystemPrompt();

    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: fullPrompt,
          apiKey: apiKeysText.trim() || undefined,
          imageBase64: refImageDataUrl || undefined,
          temperature: 0.4,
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
        setResultText(data.text);
        onToast('AI đã soạn xong nội dung!', 'success');
        return;
      }

      // Nếu server trả HTML (chưa có serverless /api/gemini) hoặc lỗi, thử gọi trực tiếp bằng key người dùng
      if (!data || res.status === 404) {
        const directText = await callGeminiDirectFallback(fullPrompt);
        setResultText(directText);
        onToast('AI đã soạn xong nội dung!', 'success');
        return;
      }

      throw new Error(data?.error || `Lỗi máy chủ (${res.status}).`);
    } catch (err: any) {
      const msg = err?.message || 'Không thể kết nối tới AI.';
      setErrorMsg(msg);
      onToast(msg, 'error');
    } finally {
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
        renderVisualBlob,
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
    onToast('Đã sao chép kết quả vào Clipboard!', 'success');
  };

  return (
    <div className="space-y-2.5">
      {/* Cài đặt nhiều API Key */}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => setShowApiKeys((v) => !v)}
          className="w-full px-2.5 py-2 flex items-center justify-between bg-slate-50 hover:bg-slate-100 transition-colors text-left"
        >
          <span className="flex items-center gap-1.5 font-semibold text-slate-700 text-[11px]">
            <KeyRound className="w-3.5 h-3.5 text-[#0d7377]" />
            <span>Cài đặt API Key Gemini</span>
            <span className="text-[10px] font-normal text-slate-500">
              ({parsedKeysCount > 0 ? `${parsedKeysCount} key đã lưu` : 'Dùng key mặc định server'})
            </span>
          </span>
          {showApiKeys ? <ChevronUp className="w-3.5 h-3.5 text-slate-500" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-500" />}
        </button>

        {showApiKeys && (
          <div className="p-2.5 border-t border-slate-100 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Nhập 1 hoặc nhiều Gemini API Key (mỗi dòng 1 key, tối đa ~30 key) để hệ thống tự xoay vòng khi hết lượt.
              </p>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-teal-50 hover:bg-teal-100 text-[#0d7377] border border-teal-200 text-[10px] font-semibold transition-colors shrink-0"
              >
                <span>Lấy API Key (Google AI Studio)</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <textarea
              value={apiKeysText}
              onChange={(e) => handleSaveApiKeys(e.target.value)}
              rows={3}
              placeholder="AIzaSy...&#10;AIzaSy..."
              className="w-full px-2 py-1.5 rounded border border-slate-300 text-[11px] font-mono focus:outline-none focus:border-[#0d7377]"
            />
          </div>
        )}
      </div>

      {/* Form cấu hình soạn đề */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
        <div className="grid grid-cols-1 gap-2">
          <div>
            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Nhóm việc</label>
            <select
              value={taskGroup}
              onChange={(e) => setTaskGroup(e.target.value as TaskGroup)}
              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-slate-50 text-[11px] font-medium"
            >
              {Object.entries(TASK_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">Mẫu câu hỏi</label>
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value as QuestionTemplate)}
              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-slate-50 text-[11px] font-medium"
            >
              {Object.entries(TEMPLATE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Yêu cầu */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-semibold text-slate-700">
              Yêu cầu của thầy/cô <span className="font-normal text-slate-400">(Ctrl+Enter)</span>
            </label>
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
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === 'Enter') {
                e.preventDefault();
                handleGenerate();
              }
            }}
            rows={3}
            className="w-full px-2 py-1.5 rounded border border-slate-300 text-[11px] focus:outline-none focus:border-[#0d7377]"
            placeholder="Ví dụ: Soạn 5 câu hỏi trắc nghiệm tính khoảng cách trong không gian Toán 11..."
          />
        </div>

        {/* Tài liệu tham khảo */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <span className="text-[11px] text-slate-600 truncate">
            {refFileName ? `Đã đính kèm: ${refFileName}` : 'Tài liệu tham khảo (Ảnh / TXT)'}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <label className="px-2 py-1 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 cursor-pointer flex items-center gap-1">
              <Upload className="w-3 h-3" />
              <span>Thêm tệp</span>
              <input
                type="file"
                accept="image/*,.txt,.md"
                onChange={handleUploadReference}
                className="hidden"
              />
            </label>
            {refFileName && (
              <button
                type="button"
                onClick={() => {
                  setRefFileName('');
                  setRefImageDataUrl(null);
                  setRefText('');
                }}
                className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                title="Xóa tài liệu tham khảo"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Tùy chọn chèn Word */}
        <div className="space-y-1.5 pt-1 border-t border-slate-100">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={underlineCorrect}
              onChange={(e) => setUnderlineCorrect(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Gạch chân đáp án đúng khi chèn Word</span>
          </label>

          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoDrawGraphs}
              onChange={(e) => setAutoDrawGraphs(e.target.checked)}
              className="accent-[#0d7377]"
            />
            <span>Tự động vẽ & chèn đồ thị / BBT minh họa (300 DPI)</span>
          </label>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] font-medium text-slate-600">Công thức:</span>
            <select
              value={formulaMode}
              onChange={(e) => setFormulaMode(e.target.value as 'latex' | 'unicode')}
              className="px-2 py-1 rounded border border-slate-200 bg-slate-50 text-[11px]"
            >
              <option value="latex">LaTeX ($...$ cho MathType Alt+\)</option>
              <option value="unicode">Chữ toán học (Unicode)</option>
            </select>
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="flex-1 py-2 px-3 rounded-md bg-[#0d7377] hover:bg-[#0a5c5f] disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
          >
            {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{isGenerating ? 'AI đang soạn...' : 'Gửi cho AI'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setResultText('');
              setErrorMsg(null);
            }}
            className="px-2.5 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-600 font-semibold text-[11px] flex items-center gap-1"
            title="Xóa kết quả"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[11px] leading-snug">
            <b>Lỗi:</b> {errorMsg}
          </div>
        )}
      </div>

      {/* Kết quả */}
      {resultText && (
        <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 font-bold text-[11px] text-[#0d7377]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Kết quả AI</span>
            </span>
            <span className="text-[10px] text-slate-400">
              {formulaMode === 'latex' ? 'Nhấn Alt+\\ trong Word để đổi sang MathType' : 'Chế độ Unicode'}
            </span>
          </div>

          <textarea
            value={resultText}
            onChange={(e) => setResultText(e.target.value)}
            rows={8}
            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-sans leading-relaxed focus:outline-none focus:border-[#0d7377]"
          />

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleInsertToWord}
              disabled={isInserting}
              className="flex-1 py-2 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
            >
              {isInserting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileCheck2 className="w-3.5 h-3.5" />}
              <span>{isWordHost ? 'Chèn vào tài liệu' : 'Sao chép chuẩn'}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyResult}
              className="px-3 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] flex items-center gap-1"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Sao chép</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
