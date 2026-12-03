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
  ExternalLink,
} from 'lucide-react';
import { convertLatexToUnicode } from '../utils/examTools';
import { getSelectedTextFromWord, insertAiContentIntoWord } from './officeBridge';

const STORAGE_KEYS_ID = 'tro_li_do_hoa_gemini_keys';
const STORAGE_MODEL_ID = 'tro_li_do_hoa_working_model';

type TaskGroup = 'exam' | 'similar' | 'solve' | 'lesson';
type QuestionTemplate = 'mc4' | 'tf7991' | 'short' | 'essay';

interface AiAssistantPanelProps {
  isWordHost: boolean;
  widthCm: number;
  renderVisualBlob: (kind: 'graph' | 'bbt', expr: string) => Promise<Blob | null>;
  onToast: (text: string, type?: 'success' | 'error' | 'info') => void;
}

const TASK_LABELS: Record<TaskGroup, string> = {
  exam: 'Soạn đề & câu hỏi',
  similar: 'Đề tương tự (7991)',
  solve: 'Giải chi tiết',
  lesson: 'Giáo án (5512)',
};

const TEMPLATE_LABELS: Record<QuestionTemplate, string> = {
  mc4: 'Trắc nghiệm 4 lựa chọn',
  tf7991: 'Đúng / Sai (7991)',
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
    'Soạn 3 câu hỏi trắc nghiệm khảo sát hàm số bậc 3 (Toán 12 - Kết nối tri thức)'
  );
  const [formulaMode, setFormulaMode] = useState<'omml' | 'latex' | 'unicode'>('omml');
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
      ? `\n- Nếu có đồ thị/BBT hàm số cụ thể, thêm 1 dòng dưới đề câu: [VẼ_ĐỒ_THỊ: f(x)] hoặc [VẼ_BBT: f(x)] (vd: [VẼ_ĐỒ_THỊ: x^3 - 3x + 2]).`
      : '';

    const answerMarkerInstruction = underlineCorrect
      ? `\n- Đánh dấu đáp án đúng bằng dấu * trước chữ cái (vd: *A. ...), mỗi phương án 1 dòng.`
      : `\n- Ghi đáp án đúng ở cuối mỗi câu.`;

    return [
      `Bạn là Trợ lý AI Toán học. Nhiệm vụ: ${TASK_LABELS[taskGroup]}. Định dạng: ${TEMPLATE_LABELS[template]}.`,
      '- Trình bày ngắn gọn, chuẩn sư phạm, đánh số "Câu 1.", "Câu 2.", ... Công thức đặt trong $...$.',
      answerMarkerInstruction,
      drawInstruction,
      refText ? `\nTài liệu tham khảo:\n${refText}` : '',
      `\nYêu cầu:\n${prompt.trim()}`,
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
    if (refImageDataUrl) {
      const match = refImageDataUrl.match(/^data:([^;]+);base64,/);
      const mimeType = match ? match[1] : 'image/jpeg';
      const data = refImageDataUrl.includes(',') ? refImageDataUrl.split(',')[1] : refImageDataUrl;
      parts.push({ inlineData: { mimeType, data } });
    }

    let cachedModel = '';
    try {
      cachedModel = localStorage.getItem(STORAGE_MODEL_ID) || '';
    } catch {
      // ignore
    }

    const models = Array.from(
      new Set([cachedModel, 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash'].filter(Boolean))
    );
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
              generationConfig: { temperature: 0.4, maxOutputTokens: 4096 },
            }),
          });
          const json = await r.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (r.ok && text) {
            try {
              localStorage.setItem(STORAGE_MODEL_ID, model);
            } catch {
              // ignore
            }
            return text;
          }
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
      const msg = 'Vui lòng nhập yêu cầu hoặc đính kèm tài liệu.';
      setErrorMsg(msg);
      onToast(msg, 'error');
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);
    const fullPrompt = buildSystemPrompt();

    // Nếu đã nhập API key riêng, gọi trực tiếp Gemini API để phản hồi nhanh nhất (không qua trung gian)
    if (parsedKeysCount > 0) {
      try {
        const directText = await callGeminiDirectFallback(fullPrompt);
        setResultText(directText);
        onToast('AI đã soạn xong!', 'success');
        setIsGenerating(false);
        return;
      } catch {
        // Thử tiếp qua /api/gemini nếu gọi trực tiếp bị chặn
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const res = await fetch('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: fullPrompt,
          model: 'gemini-3.5-flash-lite',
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
        onToast('AI đã soạn xong!', 'success');
        return;
      }

      if (!data || res.status === 404 || res.status === 504) {
        const directText = await callGeminiDirectFallback(fullPrompt);
        setResultText(directText);
        onToast('AI đã soạn xong!', 'success');
        return;
      }

      throw new Error(data?.error || `Lỗi máy chủ (${res.status}).`);
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? 'Quá thời gian chờ (30s). Hãy thử lại hoặc giảm số câu hỏi.'
          : err?.message || 'Không thể kết nối tới AI.';
      setErrorMsg(msg);
      onToast(msg, 'error');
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
    onToast('Đã sao chép kết quả!', 'success');
  };

  return (
    <div className="space-y-2">
      {/* Khung cấu hình gọn */}
      <div className="bg-white rounded-lg border border-slate-200 p-2.5 shadow-xs space-y-2">
        {/* Hàng nút tiện ích trên cùng: API Key + Tệp mẫu */}
        <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-slate-100">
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

          <div className="flex items-center gap-1">
            <label className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 cursor-pointer flex items-center gap-1">
              <Upload className="w-3 h-3" />
              <span className="max-w-[95px] truncate">{refFileName || 'Đính kèm mẫu'}</span>
              <input type="file" accept="image/*,.txt,.md" onChange={handleUploadReference} className="hidden" />
            </label>
            {refFileName && (
              <button
                type="button"
                onClick={() => {
                  setRefFileName('');
                  setRefImageDataUrl(null);
                  setRefText('');
                }}
                className="p-1 rounded border border-slate-200 text-slate-400 hover:text-rose-600"
                title="Xóa tệp"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Ô nhập API Key (thu gọn mặc định) */}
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

        {/* 2 cột: Nhóm việc & Mẫu */}
        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={taskGroup}
            onChange={(e) => setTaskGroup(e.target.value as TaskGroup)}
            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
          >
            {Object.entries(TASK_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>

          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value as QuestionTemplate)}
            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium"
          >
            {Object.entries(TEMPLATE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {/* Ô nhập yêu cầu */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] font-semibold text-slate-500">Yêu cầu (Ctrl+Enter)</span>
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
            placeholder="Nhập yêu cầu soạn đề, giải bài..."
          />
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

          <select
            value={formulaMode}
            onChange={(e) => setFormulaMode(e.target.value as 'omml' | 'latex' | 'unicode')}
            className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-[10px] font-medium"
            title="Định dạng công thức"
          >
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
              setErrorMsg(null);
            }}
            className="px-2.5 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-600 flex items-center justify-center"
            title="Xóa kết quả"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] leading-snug">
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
              <span>Kết quả</span>
            </span>
            <span className="text-[10px] text-slate-400">
              {formulaMode === 'omml'
                ? 'Equation Word (OMML)'
                : formulaMode === 'latex'
                ? 'MathType: Alt+\\'
                : 'Unicode'}
            </span>
          </div>

          <textarea
            value={resultText}
            onChange={(e) => setResultText(e.target.value)}
            rows={8}
            className="w-full px-2 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-sans leading-relaxed focus:outline-none focus:border-[#0d7377]"
          />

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
              onClick={handleCopyResult}
              className="px-3 py-2 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] flex items-center gap-1"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
